// Several projects: real servers, the second one started by the first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjects } from '../lib/services/projects.mjs';
import { freePort } from './fixtures/free-port.mjs';

const APP = fileURLToPath(new URL('../', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'hq-projects-')), first = join(root, 'first'), second = join(root, 'second'), PORT = await freePort(5300, 300);
const BASE = `http://127.0.0.1:${PORT}/`;
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const get = async (path, base = BASE) => (await fetch(base + path)).json();
const post = async (path, body, base = BASE) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) });
  return { status: r.status, ...await r.json() };
};
const down = async base => { for (let i = 0; i < 100; i++) { try { await fetch(base); } catch { return true; } await wait(100); } return false; };
let server;

async function start() {
  server = spawn(process.execPath, [join(APP, 'server.mjs')], { stdio: 'ignore', env: { ...process.env, HQ_WORKSPACE: first, HQ_SETTINGS: join(first, '.config', 'settings.json'), PORT: String(PORT), HQ_LEGACY_ENV: 'off', HQ_FETCH_MINUTES: '0',
    HQ_CLAUDE: 'hq-test-no-such-claude-cli', HQ_CODEX: 'hq-test-no-such-codex-cli', CLAUDE_PROJECTS: join(root, 'none') } });
  for (let i = 0; i < 150; i++) { try { return await get('api/settings'); } catch { await wait(100); } }
  throw new Error('server did not start');
}
after(async () => { server?.kill(); await wait(1000); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test('a project whose summary was too slow is named, not shown as having nothing waiting', async t => {
  const slow = { ok: false, error: 'no answer within 2000 ms' }, done = { ok: true, waiting: [], counts: {} };
  let day;
  const other = createServer((req, res) => res.end(JSON.stringify(day))).listen(0, '127.0.0.1');
  t.after(() => { other.closeAllConnections(); other.close(); });
  await once(other, 'listening');
  const dir = join(root, 'list');
  mkdirSync(join(dir, '.config'), { recursive: true });
  writeFileSync(join(dir, '.config', 'projects.json'), JSON.stringify({ projects: [{ dir: join(root, 'slow'), port: other.address().port }] }));
  const projects = createProjects({ hq: dir, app: APP, port: 1, httpError: Error, main: { dir, port: 1 } });
  const seen = async (workspaces, waiting = []) => {
    day = { workspaces, waiting, hidden: [] };
    return (await projects.today({ workspaces: { sprint: slow }, waiting: [], hidden: [] })).projects.map(p => p.waiting);
  };
  assert.deepEqual(await seen({ sprint: slow, notes: done }), [0, null]);
  assert.deepEqual(await seen({ product: slow, notes: done }), [0, null]);
  assert.deepEqual(await seen({ sprint: slow, notes: done }, [{ id: 'x', title: 'x' }]), [0, null], 'a listed note does not hide that the sprint is missing');
  assert.deepEqual(await seen({ sprint: done, notes: slow }), [0, 0], 'a project without a notes folder is answering');
});

test('Today shows what waits in every project, and each project keeps its own data', async () => {
  for (const [dir, projectKey] of [[first, 'ACME'], [second, 'DEMO']]) {
    mkdirSync(join(dir, '.config'), { recursive: true });
    writeFileSync(join(dir, '.config', 'settings.json'), JSON.stringify({ instance: { projectKey, onboarded: true, reposRoot: root } }));
  }
  cpSync(join(APP, 'test', 'fixtures', 'hq', 'sprint-57'), join(second, 'sprint-57'), { recursive: true });
  await start();

  assert.equal((await get('api/today')).projects, undefined, 'one project: Today is as before');
  for (const [dir, says] of [['acme-hq', /absolute/], [first, /outside/], [join(first, 'inner'), /outside/], [root, /outside/], [join(APP, 'x'), /outside/]]) {
    const r = await post('api/projects', { dir });
    assert.equal(r.status, 400);
    assert.match(r.error, says);
  }

  const added = await post('api/projects', { dir: second });
  assert.deepEqual([added.status, added.name, added.dir], [200, 'DEMO', second]);
  assert.equal((await post('api/projects', { dir: second })).status, 400, 'not twice');
  assert.deepEqual(await get('api/sprints', added.url), [57], 'the second server has its own workspace, not HQ_SETTINGS and folders of the first');

  // The first summary of a new server can take longer than Today waits for it on a busy computer.
  for (let i = 0; i < 100 && !(await get('api/today?own=1', added.url)).workspaces.sprint.ok; i++) await wait(100);
  const today = await get('api/today');
  assert.deepEqual(today.projects.map(p => [p.name, p.current, p.waiting]), [['ACME', true, 0], ['DEMO', false, today.waiting.length]]);
  const item = today.waiting.find(w => w.kind === 'question');
  assert.deepEqual([item.project, item.port, item.link], ['DEMO', added.port, `${added.url}#/sprint/questions`]);
  const there = await get('api/today', added.url);
  assert.deepEqual(there.waiting.map(w => w.id), today.waiting.map(w => w.id), 'the same list from either project');
  assert.equal(there.projects[0].waiting, 0, 'an empty project has nothing waiting');
  assert.equal(there.waiting.find(w => w.id === item.id).link, '#/sprint/questions');

  assert.equal((await post('api/today/waiting', { id: item.id, title: item.title, done: true, port: item.port })).status, 200);
  assert.ok(existsSync(join(second, '.config', 'today-inbox.json')) && !existsSync(join(first, '.config', 'today-inbox.json')), 'kept in the project of the item');
  const next = await get('api/today');
  assert.ok(!next.waiting.some(w => w.id === item.id) && next.hidden.some(w => w.id === item.id && w.project === 'DEMO'));
  assert.equal((await post('api/today/waiting', { id: 'x', done: true, port: 1 })).status, 404);
  assert.equal((await post('api/projects', { dir: join(root, 'third') }, added.url)).status, 409, 'the list belongs to the first project');

  server.kill('SIGKILL');
  assert.ok(await down(added.url), 'no server is left behind when the first one is killed');
  await start();
  for (let i = 0; i < 100 && (await get('api/today')).projects[1].waiting !== next.waiting.length; i++) await wait(100);
  assert.equal((await get('api/today')).projects[1].waiting, next.waiting.length, 'started again with the first');

  assert.equal((await post('api/projects/remove', { port: added.port })).status, 200);
  assert.ok(await down(added.url));
  assert.ok(existsSync(join(second, 'sprint-57')), 'the folder stays');
  assert.deepEqual(JSON.parse(readFileSync(join(first, '.config', 'projects.json'), 'utf8')), { projects: [] });

  writeFileSync(join(first, '.config', 'projects.json'), JSON.stringify({ projects: [{ dir: second, port: added.port }] }));
  assert.equal((await get('api/today')).projects[1].waiting, null, 'a project that does not answer is named');
  assert.match((await post('api/today/waiting', { id: 'x', done: true, port: added.port })).error, /DEMO is not answering/);

  const third = join(root, 'third');
  mkdirSync(join(third, '.config'), { recursive: true });
  writeFileSync(join(third, '.config', 'settings.json'), '{');
  writeFileSync(join(first, '.config', 'projects.json'), JSON.stringify({ projects: [{ dir: third, port: added.port }] }));
  assert.equal((await get('api/today')).projects[1].name, 'third', 'damaged settings of one project do not break Today in another');
});
