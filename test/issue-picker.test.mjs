import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { freePort } from './fixtures/free-port.mjs';

test('GitHub picker imports page two once and preserves the source across restarts and profile changes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-issues-'));
  const port = await freePort(5300, 100);
  const base = 'http://127.0.0.1:' + port;
  const get = path => fetch(base + '/api/' + path).then(r => r.json());
  const post = (path, body) => fetch(base + '/api/' + path, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) });
  let server;
  async function start() {
    server = spawn(process.execPath, ['--import', './test/fixtures/github-api.mjs', 'server.mjs'], {
      stdio: 'ignore', env: { ...process.env, PORT: String(port), HQ_WORKSPACE: root, HQ_DIR: root, HQ_LEGACY_ENV: 'off',
        HQ_CLAUDE: 'hq-test-no-cli', CLAUDE_PROJECTS: join(root, 'projects'), HQ_REPOS_ROOT: root, HQ_FETCH_MINUTES: '0',
        HQ_SETTINGS: join(root, '.config', 'settings.json'), HQ_SECRETS: join(root, '.config', 'secrets.bin') } });
    for (let i = 0; i < 80; i++) {
      if (await get('sprints').catch(() => null)) return;
      await delay(100);
    }
    throw new Error('Server did not start');
  }
  async function stop() {
    if (server?.exitCode == null && server?.kill()) await once(server, 'exit');
  }
  t.after(async () => { await stop(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  await start();
  const tracker = { type: 'github', url: 'https://github.com/acme/app', token: 'fake' };
  assert.equal((await post('settings/setup', { instance: { projectKey: 'HQ', reposRoot: root }, gitInit: false, tracker })).status, 200);
  const create = { repository: 'acme/app', type: 'issue', summary: 'New issue', description: '**Steps**\n- one' };
  assert.deepEqual((await get('newsprint')).issueTypes, []);
  assert.equal((await post('tracker/issues', create)).status, 409);
  const { repository, issues } = await get('tracker/issues');
  assert.deepEqual(issues.map(i => i.key), ['HQ-7', 'HQ-42']);
  assert.deepEqual(issues[1].assignees, []);
  assert.deepEqual(issues[1].labels, ['UI']);
  assert.deepEqual((await get('tracker/issues?mine=1')).issues.map(i => i.assignees), [['ada']]);
  const lookup = ref => get('tracker/issues?lookup=' + encodeURIComponent(ref));
  for (const ref of ['42', '#42', 'https://github.com/ACME/app/issues/42']) assert.equal((await lookup(ref)).issues[0].number, 42);
  for (const ref of ['#42 heading', '# 42', 'elsewhere/app#42', 'https://github.com/acme/other/issues/42', '9']) assert.ok((await lookup(ref)).error);
  const sprint = { num: 1, start: '2026-12-01', end: '2026-12-14', repository, issues: [42, 42] };
  assert.equal((await (await post('newsprint', sprint)).json()).added, 1);
  const local = await post('local-work', { sprint: 1, title: 'Local feature', description: 'Add shortcuts' });
  assert.deepEqual(await local.json(), { key: 'HQ-L1', n: 1 });
  await stop();
  await start();
  assert.deepEqual((await get('sprint')).tickets.map(t => t.key), ['HQ-42', 'HQ-L1']);
  assert.equal((await get('ticket?key=L1')).plan.link, null);
  assert.equal((await get('tracker/ticket?key=L1')).local, true);
  const url = 'https://github.com/acme/app/issues/42';
  const ticket = await get('ticket?key=42');
  assert.equal(ticket.title, 'Read | comments');
  const comparison = await get('tracker/drift?sprint=1&fresh=1');
  assert.deepEqual(comparison.drift.status.map(s => [s.key, s.tracker, s.hint]), [['HQ-42', 'open', null]]);
  assert.deepEqual(comparison.drift.missing, []);
  assert.equal(ticket.issueUrl, url);
  assert.equal(ticket.plan.link, url);
  assert.equal((await get('tracker/ticket?key=42')).url, url);
  assert.equal((await (await post('addticket', { sprint: 1, repository, issues: [42] })).json()).added, 0);
  const board = join(root, 'sprint-1', 'README.md');
  const text = readFileSync(board, 'utf8');
  const target = { key: '42', sprint: 1, targetUrl: url };
  const comment = { ...target, text: '**Markdown**\n- first' };
  assert.equal((await post('tracker/comment', comment)).status, 409);
  assert.equal((await post('tracker/transition', { ...target, toStatusId: 'closed' })).status, 409);
  assert.equal((await post('settings', { workspaces: { tracker: { access: 'write' } } })).status, 200);
  const detail = () => get('tracker/ticket?key=42');
  const open = await detail();
  assert.equal(open.writable, true);
  assert.equal(open.target, 'acme/app#42');
  assert.deepEqual(open.choices.map(c => c.id), ['closed']);
  assert.equal((await post('tracker/comment', { ...comment, targetUrl: url + '1' })).status, 409);
  assert.equal((await post('tracker/comment', comment)).status, 200);
  assert.deepEqual((await detail()).comments.map(c => c.text), [comment.text]);
  for (const state of ['closed', 'open']) {
    assert.equal((await post('tracker/transition', { ...target, toStatusId: state })).status, 200);
    const updated = await detail();
    assert.equal(updated.status, state);
    assert.deepEqual(updated.choices.map(c => c.id), [state === 'open' ? 'closed' : 'open']);
    assert.equal((await get('tracker/drift')).drift.status[0].tracker, state);
    assert.equal(readFileSync(board, 'utf8'), text, 'local board stays unchanged');
  }
  assert.match(text, /2026-12-01 → 2026-12-14/);
  assert.equal(text.split('| HQ-42 |').length, 2);
  writeFileSync(board, text + '| HQ-7 | Local | | | planned | [plan](HQ-7.md) |\n');
  const existing = join(root, 'sprint-1', 'HQ-7.md');
  writeFileSync(existing, '# HQ-7: My notes');
  assert.equal((await lookup('#7')).issues[0].collision, true);
  assert.equal((await post('tracker/comment', { ...comment, key: '7', targetUrl: tracker.url + '/issues/7' })).status, 409);
  const add = { sprint: 1, repository, issues: [7] };
  assert.equal((await post('addticket', add)).status, 409);
  assert.equal((await (await post('addticket', { ...add, link: [7] })).json()).linked, 1);
  assert.equal(readFileSync(existing, 'utf8'), '# HQ-7: My notes');
  assert.equal((await post('settings', { instance: { method: 'kanban' } })).status, 200);
  assert.equal((await (await post('addticket', add)).json()).added, 1);
  assert.match(readFileSync(join(root, 'board', 'README.md'), 'utf8'), /HQ-7/);
  // A local failure must leave a usable remote link. Retry only the import.
  assert.deepEqual((await get('addticket?sprint=1')).issueTypes, [{ id: 'issue', name: 'Issue', subtask: false }]);
  assert.equal((await post('tracker/issues', { ...create, repository: 'acme/other' })).status, 409);
  assert.equal((await post('tracker/issues', { ...create, summary: ' ' })).status, 400);
  await get('tracker/issues');
  const made = await (await post('tracker/issues', create)).json();
  assert.equal(made.number, 43);
  assert.equal(made.url, tracker.url + '/issues/43');
  const imported = { sprint: 1, repository, issues: [made.number] };
  assert.equal((await post('addticket', { ...imported, repository: 'acme/other' })).status, 409);
  assert.equal((await lookup(made.url)).issues[0].linked, undefined);
  assert.equal((await (await post('addticket', imported)).json()).added, 1);
  assert.equal((await (await post('addticket', imported)).json()).added, 0);
  assert.equal((await get('ticket?key=43')).issueUrl, made.url);
  assert.equal((await get('tracker/ticket?key=43')).description, create.description);
  assert.deepEqual((await get('tracker/issues')).issues.filter(i => i.title === create.summary).map(i => i.number), [43]);
  assert.equal(readFileSync(join(root, 'board', 'README.md'), 'utf8').split('| HQ-43 |').length, 2);
  const changed = await (await post('settings', { workspaces: { tracker: { url: 'https://github.com/acme/other' } } })).json();
  assert.equal(changed.workspaces.tracker.access, undefined);
  assert.match((await get('tracker/ticket?key=7')).error, /source repository/);
  const unavailable = (await get('tracker/drift')).drift;
  assert.deepEqual(unavailable.status, []);
  assert.match(unavailable.unavailable[0].error, /source repository/);
  assert.equal((await post('addticket', add)).status, 409);
});
