import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRouter } from '../lib/http/router.mjs';
import { createHttpServer } from '../lib/http/server.mjs';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const PAGE = { 'x-hq': '1', 'content-type': 'application/json' };

async function start(t, routes = []) {
  const app = mkdtempSync(join(tmpdir(), 'hq-http-'));
  mkdirSync(join(app, 'public', 'ui'), { recursive: true });
  writeFileSync(join(app, 'public', 'index.html'), '<h1>HQ</h1>');
  writeFileSync(join(app, 'public', 'favicon.ico'), Buffer.from([0, 255, 128]));
  writeFileSync(join(app, 'public', 'ui', 'kit.js'), 'export {};');
  writeFileSync(join(app, 'secret.js'), 'secret');
  const log = [], listeners = new Set();
  const ticket = { key: 'DEMO-1', planPath: 'sprint-2/DEMO-1.md' };
  const plans = { sprints: () => [3, 2], loadSprint: n => ({ n, tickets: n === 2 ? [ticket] : [] }), sprintForKey: key => (key === ticket.key ? 2 : undefined), forget: () => log.push('forget') };
  const server = createHttpServer({ app, hq: 'hq', plans, listeners, httpError, ready: Promise.resolve(), polls: () => [], featureOn: id => id !== 'playbooks', workspaceCtx: request => request,
    router: createRouter(routes.map(r => ({ ...r, handler: async ctx => { log.push('handler'); return r.handler(ctx); } }))),
    events: { append: async event => { log.push(event); }, read: async () => [] } });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(app, { recursive: true, force: true }); });
  const { port } = server.address();
  // node:http, because fetch sets Host itself and tidies up the path.
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path, method, headers }, async res => {
      const bytes = Buffer.concat(await res.toArray());
      resolve({ status: res.statusCode, type: res.headers['content-type'], bytes, text: String(bytes), json: () => JSON.parse(bytes) });
    });
    req.on('error', reject).end(body);
  });
  const post = (path, body = {}, headers = {}) => ask(path, { method: 'POST', headers: { ...PAGE, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { ask, post, port, log, listeners };
}

test('only this host is answered, and only this page may write', async t => {
  const { ask, post, port, log } = await start(t, [{ method: 'POST', path: '/api/save', handler: () => ({ ok: true }) }]);
  for (const host of ['evil.example.com', `evil.example.com:${port}`, `127.0.0.1.example.com:${port}`]) assert.equal((await ask('/', { headers: { host } })).status, 403, host);
  for (const headers of [{ 'x-hq': '' }, { 'content-type': 'text/plain' }, { origin: 'http://evil.example.com' }, { 'sec-fetch-site': 'cross-site' }])
    assert.equal((await post('/api/save', {}, headers)).status, 403, JSON.stringify(headers));
  assert.deepEqual(log, [], 'nothing ran');
  assert.equal((await post('/api/save', {}, { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await ask('/api/save', { method: 'DELETE' })).status, 405);
});

test('files are served from the page folders only', async t => {
  const { ask } = await start(t);
  assert.deepEqual([(await ask('/')).text, (await ask('/')).type], ['<h1>HQ</h1>', 'text/html; charset=utf-8']);
  assert.equal((await ask('/ui/kit.js')).type, 'text/javascript; charset=utf-8');
  assert.deepEqual([...(await ask('/favicon.ico')).bytes], [0, 255, 128]);
  for (const path of ['/secret.js', '/ui/../../secret.js', '/ui/..%2f..%2fsecret.js', '/ui/..%5c..%5csecret.js', '/ui/none.js']) assert.equal((await ask(path)).status, 404, path);
});

test('a bad body or a failing handler answers with its status, and an unknown path with 404', async t => {
  const { ask, post } = await start(t, [{ method: 'POST', path: '/api/save', handler: ({ b }) => { throw b.known ? httpError(409, 'Changed meanwhile.') : new Error('broken'); } }]);
  t.mock.method(console, 'error', () => {});
  assert.equal((await post('/api/save', '{')).status, 400);
  assert.equal((await post('/api/save', { text: 'x'.repeat(70_000) })).status, 413);
  const known = await post('/api/save', { known: true });
  assert.deepEqual([known.status, known.json()], [409, { error: 'Changed meanwhile.' }]);
  assert.equal((await post('/api/save')).status, 500);
  assert.equal((await post('/api/none')).status, 404);
  assert.equal((await ask('/api/save')).status, 404, 'there is no GET');
});

test('a route gets the sprint and ticket of its scope', async t => {
  const seen = ({ n, t: ticket, planPath }) => ({ n, key: ticket?.key, planPath });
  const { ask } = await start(t, [
    { method: 'GET', path: '/api/none', handler: seen },
    { method: 'GET', path: '/api/sprint', scope: 'sprint', handler: seen },
    { method: 'GET', path: '/api/ticket', scope: 'ticket', handler: seen },
    { method: 'GET', path: '/api/any', scope: 'ticket', anySprint: true, handler: seen },
  ]);
  const found = { n: 2, key: 'DEMO-1', planPath: join('hq', 'sprint-2/DEMO-1.md') };
  assert.deepEqual((await ask('/api/none')).json(), {});
  assert.deepEqual((await ask('/api/sprint')).json(), { n: 3 }, 'the newest');
  assert.equal((await ask('/api/ticket?key=1')).status, 400, 'not on the newest board');
  assert.deepEqual((await ask('/api/ticket?key=1&sprint=2')).json(), found);
  assert.deepEqual((await ask('/api/any?key=DEMO-1')).json(), found);
});

test('a write reads the plans fresh and is logged only when it succeeded; a route whose switch is off does not run', async t => {
  const audit = ({ b, result }) => `Saved ${b.name} as ${result.id}`;
  const { post, log } = await start(t, [
    { method: 'POST', path: '/api/note/save', audit, handler: ({ b }) => { if (!b.name) throw httpError(400, 'No name.'); return { id: 7 }; } },
    { method: 'POST', path: '/api/off', feature: 'playbooks', audit: () => 'no', handler: () => ({}) },
  ]);
  await post('/api/note/save', { name: 'x' });
  assert.deepEqual(log.splice(0), ['forget', 'handler', { kind: 'hq.note.save', key: undefined, text: 'Saved x as 7' }, 'forget']);
  assert.equal((await post('/api/note/save')).status, 400);
  assert.deepEqual(log.splice(0), ['forget', 'handler', 'forget']);
  assert.equal((await post('/api/off')).status, 409);
  assert.deepEqual(log, ['forget', 'forget']);
});

test('an open page listens for live updates until it closes', async t => {
  const { port, listeners } = await start(t);
  const req = http.get({ port, host: '127.0.0.1', path: '/api/events' });
  const [res] = await once(req, 'response');
  assert.equal(res.headers['content-type'], 'text/event-stream');
  assert.equal(listeners.size, 1);
  req.on('error', () => {});
  req.destroy();
  for (let i = 0; listeners.size && i < 100; i++) await new Promise(done => setTimeout(done, 10));
  assert.equal(listeners.size, 0);
});
