import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLive } from '../lib/runtime/live.mjs';

// At exit: Node on Windows never ends when a watched folder is deleted before.
function folder(name) {
  const dir = mkdtempSync(join(tmpdir(), name));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setup({ on = () => true, roots = {} } = {}) {
  const hq = folder('hq-live-');
  const looks = [], told = [], forgot = [], rescans = [];
  const live = createLive({ hq, roots: { claude: join(hq, 'no-transcripts'), ...roots }, on, look: options => looks.push(options), plansChanged: () => forgot.push(1), sessionsChanged: () => rescans.push(1) });
  live.listeners.add({ write: packet => told.push(packet) });
  const kinds = () => told.splice(0).map(packet => JSON.parse(/^data: (.*)\n\n$/.exec(packet)[1]).kind);
  return { hq, live, looks, kinds, forgot, rescans };
}

test('a steady stream of changes is told once per interval, and a change without delay at once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { live, kinds } = setup();
  for (let i = 0; i < 12; i++) { live.changed('sessions', 5000); t.mock.timers.tick(1000); }
  assert.deepEqual(kinds(), ['sessions', 'sessions'], 'later changes do not put it off');
  live.changed('sessions', 0);
  t.mock.timers.tick(0);
  assert.deepEqual(kinds(), ['sessions'], 'the waiting one is replaced');
  t.mock.timers.tick(10_000);
  assert.deepEqual(kinds(), []);
  live.changed('plans', 500);
  live.changed('git', 500);
  t.mock.timers.tick(500);
  assert.deepEqual(kinds(), ['plans', 'git'], 'kinds do not wait for each other');
});

test('a change in a session drops the kept transcript scan at once, before the pages are told', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { live, kinds, rescans } = setup();
  live.changed('plans', 500);
  assert.equal(rescans.length, 0);
  live.changed('sessions', 5000);
  live.changed('sessions', 5000);
  assert.equal(rescans.length, 2, 'also while an event waits');
  assert.deepEqual(kinds(), []);
});

test('the observer looks at the remotes only after a change there, and not at all without the sprint workspace', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let on = true;
  const { live, looks, kinds } = setup({ on: () => on });
  for (const kind of ['git', 'remote', 'sessions', 'plans', 'reviews']) { live.changed(kind, 0); t.mock.timers.tick(0); }
  assert.deepEqual(looks.splice(0), [{ remote: true }, { remote: true }, undefined, undefined]);
  assert.equal(kinds().length, 5);
  on = false;
  live.changed('git', 0);
  t.mock.timers.tick(0);
  assert.deepEqual([looks, kinds()], [[], []]);
});

test('task output skips a page that cannot keep up; other messages do not', () => {
  const { live, kinds } = setup();
  const slow = [];
  live.listeners.add({ writableNeedDrain: true, write: packet => slow.push(packet) });
  live.send({ kind: 'task' }, { skipBusy: true });
  assert.equal(slow.length, 0);
  live.send({ kind: 'event' });
  assert.equal(slow.length, 1);
  assert.deepEqual(kinds(), ['task', 'event']);
  assert.equal(live.status().pages, 2);
});

test('plan files, transcripts and reviews are watched, other files are not', async () => {
  const root = folder('hq-live-codex-');
  const { hq, live, kinds, forgot } = setup({ roots: { codex: root } });
  for (const dir of ['sprint-1', 'reviews', 'runs']) mkdirSync(join(hq, dir));
  const seen = [], until = async done => { for (let i = 0; i < 700 && !done(); i++) { await new Promise(r => setTimeout(r, 10)); seen.push(...kinds()); } };
  assert.equal(live.plansWatched(), false);
  live.start();
  assert.equal(live.plansWatched(), true);
  await new Promise(r => setTimeout(r, 200));
  kinds();
  forgot.length = 0;
  writeFileSync(join(hq, 'runs', 'a.json'), '{}');
  writeFileSync(join(hq, 'notes.md'), 'x');
  writeFileSync(join(root, 'other.txt'), 'x');
  await new Promise(r => setTimeout(r, 700));
  assert.deepEqual([kinds(), forgot], [[], []]);
  writeFileSync(join(hq, 'sprint-1', 'README.md'), '# One');
  writeFileSync(join(hq, 'reviews', 'a.json'), '{}');
  writeFileSync(join(root, 'a.jsonl'), '{}');
  await until(() => ['plans', 'reviews', 'sessions'].every(kind => seen.includes(kind)));
  assert.deepEqual([...new Set(seen)].sort(), ['plans', 'reviews', 'sessions']);
  assert.ok(forgot.length, 'the parsed plans are dropped at once');
});

test('a folder that is not there is reported, and the wizard can turn plans on later', t => {
  t.mock.method(console, 'warn', () => {});
  const { hq, live } = setup();
  rmSync(hq, { recursive: true });
  live.start();
  const { watchers } = live.status();
  assert.equal(watchers.plans, undefined);
  assert.equal(watchers.sessions[0].active, false);
  assert.match(watchers.sessions[0].error, /ENOENT/);
  mkdirSync(hq);
  live.watchPlans();
  const first = live.status().watchers.plans;
  assert.equal(first.active, true);
  live.watchPlans();
  assert.equal(live.status().watchers.plans, first, 'not watched twice');
});

test('each transcript folder has its own status: one that fails is not hidden by one that works', t => {
  const claude = folder('hq-live-claude-'), codex = folder('hq-live-codex-'), watching = {};
  t.mock.method(fs, 'watch', dir => (watching[dir] = Object.assign(new EventEmitter(), { unref() {} })));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const { live } = setup({ roots: { claude, codex } });
  live.start();
  const active = () => live.status().watchers.sessions.map(w => [w.dir, w.active, w.error]);
  assert.deepEqual(active(), [[claude, true, null], [codex, true, null]]);
  watching[claude].emit('error', new Error('gone'));
  assert.deepEqual(active(), [[claude, false, 'gone'], [codex, true, null]]);
});
