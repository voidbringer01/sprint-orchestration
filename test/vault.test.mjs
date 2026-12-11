import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVault, refusal, windowsDpapi } from '../lib/ws/notes/vault.mjs';

const FAKE = 'fake-not-a-secret-0000';
const xor = buf => Buffer.from(buf.map(b => b ^ 0x5a));
const dir = mkdtempSync(join(tmpdir(), 'hq-vault-'));
const path = join(dir, 'vault.bin');
const clipped = [];
let clock = Date.parse('2026-12-05T10:00:00Z');
const opts = { path, protect: async b => xor(b), unprotect: async b => xor(b), clip: async v => { clipped.push(v); }, now: () => clock };

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const serve = vault => http.createServer(async (req, res) => {
  const readBody = async () => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; };
  if (await vault.handle(req, res, new URL(req.url, 'http://x').pathname.slice('/api/notes/vault'.length), { readBody }) === false) res.writeHead(404).end();
});
const servers = [];
async function start(vault) {
  const s = serve(vault);
  servers.push(s);
  const base = `http://127.0.0.1:${await listen(s)}/api/notes/vault`;
  const call = async (sub, body) => {
    const r = await fetch(base + sub, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const raw = await r.text();
    return { status: r.status, raw, body: raw ? JSON.parse(raw) : null };
  };
  return call;
}

let call;
before(async () => { call = await start(createVault(opts)); });
after(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } rmSync(dir, { recursive: true, force: true }); });

test('locked vault lists nothing and refuses reveal, copy and writes', async () => {
  const list = await call('');
  assert.equal(list.status, 200);
  assert.equal(list.body.locked, true);
  assert.deepEqual(list.body.entries, []);
  for (const sub of ['/reveal', '/copy', '/save', '/delete']) assert.equal((await call(sub, { id: 'x', name: 'n' })).status, 423, sub);
});

test('list never contains values; reveal and copy hand it out once and audit without it', async () => {
  assert.equal((await call('/unlock', {})).body.locked, false);
  const saved = await call('/save', { name: 'Simulator QA', user: 'sim-qa', value: FAKE, tags: 'qa, simulator' });
  assert.equal(saved.status, 200);
  assert.ok(!saved.raw.includes(FAKE));
  const id = saved.body.entry.id;
  assert.deepEqual(saved.body.entry.tags, ['qa', 'simulator']);
  assert.equal(saved.body.entry.hasValue, true);

  const list = await call('');
  assert.equal(list.body.entries.length, 1);
  assert.ok(!list.raw.includes(FAKE));
  assert.ok(!readFileSync(path).toString('latin1').includes(FAKE), 'file is encrypted');

  assert.equal((await call('/reveal', { id })).body.value, FAKE);
  assert.deepEqual(await call('/copy', { id }).then(r => r.body), { ok: true, clearsInS: 30 });
  assert.deepEqual(clipped, [FAKE]);

  const audit = readFileSync(join(dir, 'vault-audit.log'), 'utf8');
  assert.match(audit, new RegExp(`\\treveal\\t${id}\\tSimulator QA\\n`));
  assert.match(audit, new RegExp(`\\tcopy\\t${id}\\tSimulator QA\\n`));
  assert.ok(!audit.includes(FAKE));
});

test('edit without a value keeps it; delete leaves a tombstone that undo restores', async () => {
  const id = (await call('')).body.entries[0].id;
  const edited = await call('/save', { id, name: 'Simulator QA', user: 'sim-qa2', value: '' });
  assert.equal(edited.body.entry.user, 'sim-qa2');
  assert.equal((await call('/reveal', { id })).body.value, FAKE);

  const deleted = await call('/delete', { id });
  assert.ok(!deleted.raw.includes(FAKE));
  const list = await call('');
  assert.deepEqual(list.body.entries, []);
  assert.equal(list.body.deleted[0].id, id);
  assert.ok(!list.raw.includes(FAKE));

  assert.equal((await call('/undo', { id })).status, 200);
  assert.equal((await call('')).body.entries[0].id, id);
  assert.equal((await call('/undo', { id })).status, 404);
});

test('a second vault on the same file reads what the first wrote', async () => {
  const other = await start(createVault(opts));
  const unlocked = await other('/unlock', {});
  assert.equal(unlocked.body.entries[0].name, 'Simulator QA');
  assert.equal((await other('/reveal', { id: unlocked.body.entries[0].id })).body.value, FAKE);
});

test('locks after the idle time and forgets tombstones', async () => {
  const id = (await call('')).body.entries[0].id;
  await call('/reveal', { id });
  clock += 4 * 60_000;
  assert.equal((await call('/reveal', { id })).status, 200, 'still unlocked after 4 min, and that use resets the timer');
  clock += 4 * 60_000;
  assert.equal((await call('')).body.locked, false, 'listing does not count as use');
  clock += 60_000;
  assert.equal((await call('')).body.locked, true);
  assert.equal((await call('/reveal', { id })).status, 423);

  const timed = await start(createVault({ ...opts, now: Date.now, idleMs: 30 }));
  await timed('/unlock', {});
  await new Promise(r => setTimeout(r, 60));
  assert.equal((await timed('')).body.locked, true, 'timer drops the decrypted data');
});

test('locking while a save is encrypting still writes the entries, and a broken file is refused', async () => {
  const slowDir = mkdtempSync(join(tmpdir(), 'hq-vault-slow-'));
  const slowPath = join(slowDir, 'vault.bin');
  let release;
  const slow = { ...opts, path: slowPath, protect: b => new Promise(r => { release = () => r(xor(b)); }) };
  const v = await start(createVault(slow));
  await v('/unlock', {});
  const saving = v('/save', { name: 'Kept', value: FAKE });
  while (!release) await new Promise(r => setTimeout(r, 5));
  await v('/lock', {});
  release();
  assert.equal((await saving).status, 200);
  const again = await start(createVault({ ...opts, path: slowPath }));
  assert.equal((await again('/unlock', {})).body.entries[0].name, 'Kept');

  const brokenPath = join(slowDir, 'broken.bin');
  writeFileSync(brokenPath, xor(Buffer.from('null')));
  const broken = await start(createVault({ ...opts, path: brokenPath }));
  const r = await broken('/unlock', {});
  assert.equal(r.status, 500);
  assert.equal(r.body.error, 'Vault file could not be read.');
  rmSync(slowDir, { recursive: true, force: true });
});

test('vault paths inside OneDrive or a git repository are refused', async () => {
  assert.match(refusal('C:\\Users\\someone\\OneDrive - Example GmbH\\Desktop\\vault.bin'), /OneDrive/);
  if (process.env.OneDrive) assert.match(refusal(join(process.env.OneDrive, 'x', 'vault.bin')), /OneDrive/);
  assert.match(refusal(join(process.cwd(), 'vault.bin')), /git repository/);
  assert.equal(refusal(path), null);
  const refused = await start(createVault({ ...opts, path: 'C:\\Users\\someone\\OneDrive\\vault.bin' }));
  const r = await refused('/unlock', {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /OneDrive/);
});

test('input checks and unknown routes', async () => {
  await call('/unlock', {});
  assert.equal((await call('/save', { name: ' ' })).status, 400);
  assert.equal((await call('/save', { name: 'x'.repeat(201) })).status, 400);
  assert.equal((await call('/reveal', { id: 'nope' })).status, 404);
  assert.equal((await call('/reveal')).status, 404, 'reveal is POST only');
  assert.equal((await call('/nothing', {})).status, 404);
});

test('Windows DPAPI round trip', { skip: process.platform !== 'win32' }, async () => {
  const sealed = await windowsDpapi.protect(Buffer.from(FAKE));
  assert.ok(!sealed.toString('latin1').includes(FAKE));
  assert.equal((await windowsDpapi.unprotect(sealed)).toString(), FAKE);
});
