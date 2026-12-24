import { test } from 'node:test';
import assert from 'node:assert/strict';
import sessionRoutes, { sessionFacts } from '../lib/routes/sessions.mjs';

test('guided resume refuses a changed conversation or folder before opening a writer', async () => {
  const id = '11111111-1111-1111-1111-111111111111';
  const app = { num: () => 1, sessionsByKey: () => new Map([[1, [{ id, agent: 'claude', cwd: 'other' }]]]),
    httpError: (_, message) => new Error(message), ticketRepos: async () => [] };
  const resume = sessionRoutes(app).find(x => x.path === '/api/session/resume').handler;
  const b = { id, guidance: 'Keep my edits', destination: 'old' };
  await assert.rejects(resume({ t: {}, b }), /guidance/);
  await assert.rejects(resume({ t: {}, b: { ...b, destination: id } }), /Worktree/);
});

test('resume identifies a new pagination decision without repeating the branch tip', () => {
  const facts = decision => sessionFacts([{ name: 'app', state: { branch: 'fix', localSha: 'abc' } }],
    [{ repo: 'app', entries: [{ decision }] }], []);
  const before = facts('one page');
  assert.deepEqual(facts('all pages').filter(x => !before.some(y => x.hash === y.hash)).map(x => x.text), ['app · all pages']);
});

test('a pinned decision replaces only selected log text and counts against the limit', async () => {
  const { pinContext } = await import('../public/ws/sprint/session-tools.js');
  const full = 'log'.repeat(2666);
  assert.equal(pinContext(full, 0, 0, 'All pages'), null);
  assert.match(pinContext(full, 3, full.length, 'All pages'), /^log\n\nPinned context\nAll pages$/);
});

test('session target accepts only an explicit local app port', async () => {
  const { localServer } = await import('../public/ws/sprint/session-tools.js');
  for (const port of ['3000', '3001/path', '3001@remote', '08080', '99999', '22']) assert.equal(localServer(port, '3000'), null);
  assert.equal(localServer('5173', '3000'), 'http://127.0.0.1:5173');
});

test('preview accepts a selected identifier and ignores field values', async () => {
  const { selectedLocator } = await import('../public/ws/sprint/preview.js');
  assert.equal(selectedLocator({ type: 'hq-selection', locator: '#export', value: 'private' }), '#export');
  assert.equal(selectedLocator({ type: 'hq-selection', locator: '[value=private]' }), '');
});

test('only a fresh response with the exact running build and clean worktree permits saving', async () => {
  const { matchesBuild, walkthrough } = await import('../public/ws/sprint/preview.js');
  const sha = 'a'.repeat(40), target = { dirty: 0, head: sha };
  const reply = { type: 'hq-build', nonce: 'new', sha };
  assert.equal(matchesBuild(reply, 'new', target), true);
  assert.equal(matchesBuild(reply, 'old', target), false);
  assert.equal(matchesBuild(reply, 'new', { ...target, dirty: 1 }), false);
  assert.equal(matchesBuild(reply, 'new', { ...target, head: 'b'.repeat(40) }), false);
  assert.match(walkthrough(sha, '360', ['#filter', '#export'], 'ticket'), /Build matched ticket/);
});

test('reviewed walkthrough shows revision without replaying private fields', async () => {
  const { walkthrough } = await import('../public/ws/sprint/preview.js');
  const steps = ['#filter', '#private', '#export'];
  steps.splice(1, 1);
  assert.equal(walkthrough('abcdef0', '360', steps), 'Reported revision abcdef0 · 360px\n1. Select #filter\n2. Select #export');
  assert.equal(walkthrough('', '360', steps), null);
});

test('guide warning follows API changes and expires prior review after docs commit', async () => {
  const { documentation } = await import('../public/ws/sprint/documentation.js');
  assert.match(documentation([{ path: 'src/api/export.js' }], 'a', 'a'), /Check the guide/);
  assert.match(documentation([{ path: 'guide.md' }], 'a', 'b'), /stale/);
  assert.equal(documentation([], 'abc123', 'abc'), '', 'a code host may send only the start of a commit');
  assert.equal(documentation([], 'a', 'a'), '');
  assert.match(documentation([], 'a', 'b', 'b'), /stale/);
  assert.match(documentation([], 'b', 'b', 'a'), /stale/);
});

test('manual maintenance scan requires a measured gap at a clean revision', async () => {
  const { scanTimings } = await import('../public/ws/sprint/maintenance.js');
  const samples = [10, 80, 90].map(s => ({ repo: 'api', head: 'aa', dirty: false, task: 'test', started: 0, ended: s * 1000, state: 'passed' }));
  assert.deepEqual(scanTimings(samples.slice(1)), []);
  assert.match(scanTimings(samples)[0].steps, /70s per run/);
  assert.deepEqual(scanTimings(samples.map(r => ({ ...r, dirty: true }))), []);
});

test('maintenance proposals reuse findings deduplication and never save source code', async t => {
  const { measuredRoutine, repeatedBlocks } = await import('../public/ws/sprint/maintenance.js');
  const { createFindings } = await import('../lib/services/findings.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'hq-scout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inbox = createFindings({ dir, on: () => true, redact: s => s, changed: () => {} });
  const block = Array.from({ length: 9 }, (_, i) => '+privateLine' + i).join('\n');
  const [draft] = repeatedBlocks('+++ b/a.js\n' + block + '\n+++ b/b.js\n' + block, 'api');
  assert.doesNotMatch(JSON.stringify(draft), /privateLine/);
  assert.equal(inbox.report(draft, { by: 'you' }).repeat, false);
  assert.equal(inbox.report(draft, { by: 'you' }).repeat, true);
  assert.equal(inbox.list().length, 1);
  assert.deepEqual(measuredRoutine('api', 'CI stage', 'build', '10,11,12'), []);
  assert.match(measuredRoutine('api', 'Manual routine', 'setup', '10,90,100')[0].steps, /80s/);
});
