import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { folderNote, linksIn, setLinkKey, itemLinks, planBucket, dayCounts, todayStr } from '../public/ws/notes/model.js';

const dir = mkdtempSync(join(tmpdir(), 'hq-notes-'));
process.env.HQ_NOTES_DATA = join(dir, 'data');
const { handle, summary, hooks, reset, dataDir, notesFor } = await import('../lib/ws/notes/routes.mjs');
const { Store } = createRequire(import.meta.url)('../lib/ws/notes/core/store.cjs');

let clock = 0, opened = [];
hooks.now = () => (clock += 3000);
hooks.open = (target, reveal) => opened.push({ target, reveal });

const ctx = { settings: { env: 'qa', workspaces: {} }, json: (r, code, body) => r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)) };
const hq = http.createServer(async (req, res) => {
  const readBody = async () => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; };
  try {
    if (await handle(req, res, new URL(req.url, 'http://x').pathname.slice('/api/notes/'.length), { ...ctx, readBody }) === false) ctx.json(res, 404, { error: 'Not found.' });
  } catch (e) { ctx.json(res, e.status ?? 500, { error: e.message }); }
});
let base;
before(async () => {
  await new Store(process.env.HQ_NOTES_DATA).init();
  base = await new Promise(r => hq.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${hq.address().port}/api/notes`)));
});
after(() => { hq.closeAllConnections(); hq.close(); rmSync(dir, { recursive: true, force: true }); });

const call = async (channel, ...args) => {
  const r = await fetch(`${base}/${channel}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ args }) });
  return { status: r.status, ...(await r.json()) };
};
const items = id => JSON.parse(readFileSync(join(process.env.HQ_NOTES_DATA, 'collections', id, 'items.json'), 'utf8')).items;

test('tests only ever use a temp data folder', () => {
  assert.ok(dataDir({}).startsWith(dir));
});

test('handler bridge on a temp data folder: create, edit, move, delete to trash, undo', async () => {
  const state = await (await fetch(`${base}/state`)).json();
  assert.deepEqual(state.collections.map(c => c.id).slice(0, 4), ['todo', 'research', 'questions-team', 'technical']);

  const created = await call('item:create', 'todo', { title: 'Rerun Z.13.1.01 for DEMO-4118' });
  assert.equal(created.status, 200);
  const id = created.result.id;
  assert.equal(items('todo')[0].values.title, 'Rerun Z.13.1.01 for DEMO-4118');
  assert.equal(created.state.items.todo[0].id, id);

  assert.equal((await call('item:update', 'todo', id, { status: 'done' })).status, 200);
  assert.equal(items('todo')[0].values.status, 'done');
  assert.equal(items('todo')[0].activity.at(-1).to, 'done');

  const many = await call('item:createMany', 'todo', [{ title: 'one' }, { title: 'two' }]);
  assert.equal(many.result.length, 2);

  const moved = await call('item:transfer', 'todo', id, 'technical');
  assert.equal(moved.status, 200);
  assert.ok(!items('todo').some(i => i.id === id));
  assert.equal(items('technical')[0].id, id);

  const del = await call('item:delete', 'technical', id);
  assert.deepEqual(del.result, { id, index: 0 });
  assert.equal(items('technical').length, 0);
  const trash = JSON.parse(readFileSync(join(process.env.HQ_NOTES_DATA, 'collections', 'technical', 'trash.json'), 'utf8')).items;
  assert.equal(trash[0].id, id);

  assert.equal((await call('item:restore', 'technical', id)).status, 200);
  assert.equal(items('technical')[0].id, id);

  assert.ok(readdirSync(join(process.env.HQ_NOTES_DATA, '.backups')).some(n => n.startsWith(todayStr())), 'PA backup module wrote the daily backup');
  assert.equal((await call('item:update', 'nope', 'x', {})).status, 400);
  assert.equal((await call('window:return', 'hidden')).status, 404, 'desktop-only channels are not exposed');
  assert.equal((await call('data:changeFolder', 'C:\\')).status, 404);
});

test('links open through classifyLink, unsafe ones are refused', async () => {
  assert.equal((await call('link:open', 'https://example.com')).status, 200);
  assert.deepEqual(opened.at(-1), { target: 'https://example.com', reveal: undefined });
  assert.equal((await call('link:open', 'javascript:alert(1)')).status, 400);
});

test('the default data folder is notes in the workspace', () => {
  const saved = [process.env.HQ_NOTES_DATA, process.env.HQ_WORKSPACE];
  delete process.env.HQ_NOTES_DATA;
  process.env.HQ_WORKSPACE = 'D:/ws';
  try {
    assert.match(dataDir(), /^D:[\\/]ws[\\/]notes$/);
  } finally { [process.env.HQ_NOTES_DATA, process.env.HQ_WORKSPACE] = saved; if (saved[1] === undefined) delete process.env.HQ_WORKSPACE; }
});

test('attached files are served read-only by entry, never other paths', async () => {
  const src = join(dir, 'spec.txt');
  writeFileSync(src, 'hello');
  const item = (await call('item:create', 'technical', { title: 'Doc holder' })).result;
  const attached = await call('docs:attach', 'technical', item.id, 'links', [src]);
  const doc = attached.result.item.values.links[0];
  const r = await fetch(`${base}/file/technical/${item.id}/${doc.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-security-policy'), 'sandbox');
  assert.equal(await r.text(), 'hello');
  assert.equal((await fetch(`${base}/file/technical/${item.id}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/file/technical/..%2F..%2Fworkspace.json/x`)).status, 404);
  assert.equal((await fetch(`${base}/pa/util.js`)).status, 404);
});

test('summary: today, carried over, open questions, reviews due; only overdue tasks wait', async () => {
  reset();
  await call('item:create', 'todo', { title: 'Old task', planned: '2020-01-02' });
  await call('item:create', 'questions-team', { title: 'Release timing?' });
  const s = await summary(ctx);
  assert.equal(s.counts.carried, 1);
  assert.ok(s.counts.today >= 2);
  assert.equal(s.counts.questions, 1);
  assert.deepEqual(s.waiting.map(w => w.title), ['Old task']);
  assert.match(s.waiting[0].href, /^#\/notes\/list\/todo\//);
  assert.match(s.card.text, /1 carried over/);
});

test('link chips: keys of the project anywhere in an entry', () => {
  setLinkKey('DEMO');
  assert.deepEqual(linksIn('Rerun for DEMO-4118, see DEMO-4118 again; not XDEMO-1 or OTHER-2'), [
    { kind: 'ticket', key: 'DEMO-4118', href: '#/sprint/t/4118' },
  ]);
  const item = { values: { title: 'x', log: [{ text: 'answered in DEMO-4061' }], links: [{ kind: 'link', name: 'pr', url: 'https://x/DEMO-4062' }] } };
  assert.deepEqual(itemLinks(item).map(l => l.key), ['DEMO-4061', 'DEMO-4062']);
  assert.equal(planBucket('2026-12-04', '2026-12-05'), 'overdue');
  assert.equal(planBucket('2026-12-05', '2026-12-05'), 'today');
  assert.equal(planBucket('2026-12-09', '2026-12-05'), 'week');
  assert.equal(planBucket('2027-01-09', '2026-12-05'), 'later');
  const coll = { today: { mode: 'plan', field: 'planned' }, fields: [{ id: 'planned', type: 'date' }, { id: 'status', type: 'status', options: [{ id: 'todo' }, { id: 'done', closed: true }] }] };
  const c = dayCounts(coll, [{ values: { planned: '2026-12-05' } }, { values: { planned: '2026-12-05', status: 'done' } }, { values: { title: 'DEMO-1' } }], '2026-12-05');
  assert.deepEqual(c, { overdue: 0, today: 1, week: 0, later: 0, none: 1, linked: 1 });
});

test('notesFor: entries that mention a ticket, in any list; none when Notes is off', async () => {
  reset();
  await call('item:create', 'todo', { title: 'Ask about DEMO-7777 retries' });
  await call('item:create', 'research', { title: 'Unrelated, DEMO-77770' });
  const found = await notesFor('DEMO-7777', ctx.settings);
  assert.deepEqual(found.map(n => [n.title, n.list]), [['Ask about DEMO-7777 retries', 'To-Do']]);
  assert.match(found[0].href, /^#\/notes\/list\/todo\//);
  assert.deepEqual(await notesFor('DEMO-7777', { features: { notes: false } }), []);
});

test('Notes says where its files are, and names OneDrive only when they are in it', () => {
  assert.equal(folderNote(undefined, 'C:/hq/workspace'), '');
  assert.equal(folderNote('C:\\hq\\workspace\\notes', 'c:/HQ/workspace'), 'in the workspace folder');
  assert.equal(folderNote('C:/Users/ada/OneDrive - Acme/notes', 'C:/hq/workspace'), 'synced to OneDrive');
  assert.equal(folderNote('D:/notes', 'C:/hq/workspace'), 'in your own folder');
});
