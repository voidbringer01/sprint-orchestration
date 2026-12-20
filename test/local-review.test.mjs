import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import sessions from '../lib/routes/sessions.mjs';
import { repoDiff } from '../lib/git.mjs';
import { reviewDelta } from '../lib/services/prs.mjs';
import { noteText } from '../public/ws/sprint/diff-notes.js';
import { renderPatch } from '../public/ws/sprint/render.js';
import { readingOrder, reviewOrder } from '../public/ws/sprint/review-bundle.js';
import { recommend } from '../public/ws/sprint/test-selection.js';
import { overlaps } from '../public/ws/sprint/review-decisions.js';

test('a human and an agent keep their separate reasoning on the same current line', () => {
  const findings = [{ file: 'stream', line: 7, category: 'quality', issue: 'Stream rows' }];
  const thread = { path: 'stream', line: 7, comments: [{ author: 'Ana', text: 'Check retries' }] };
  assert.deepEqual(overlaps(findings, [thread]), [['stream:7', [['quality', 'Stream rows'], ['Ana', 'Check retries']]]]);
  assert.deepEqual(overlaps(findings, [{ ...thread, outdated: true }]), []);
});

test('replay ranks mapped failures first and reports misses without changing CI', () => {
  const history = [{ cases: [{ name: 'serialization', passed: false }] }];
  const proposal = recommend(['query', 'new'], { query: ['filter', 'serialization'] }, history, ['filter', 'auth']);
  assert.deepEqual(proposal, { first: ['serialization', 'filter'], uncovered: ['new'], missed: ['auth'] });
});

test('reading order retains every original jump target including generated files', () => {
  const files = ['generated/client.ts', 'query.test.ts', 'settings.json', 'query.ts'].map(file => ({ file }));
  assert.deepEqual(readingOrder(files).map(f => f.index), [3, 1, 2, 0]);
  assert.deepEqual(readingOrder(files, 'settings.json').map(f => f.index), [2, 3, 1, 0]);
});

test('review order keeps repository indices stable and includes new consumers', () => {
  const repos = ['download', 'api', 'worker'].map(name => ({ name, state: { branch: 'feature' } }));
  const order = reviewOrder(repos, ['retired', 'api', 'download']);
  assert.deepEqual(order.map(r => r.name), ['api', 'download', 'worker']);
  assert.equal(repos[0].name, 'download');
});

test('line notes preserve coordinates, sides and range and are optional', () => {
  const patch = 'diff --git a/a b/a\n@@ -40,2 +40,2 @@\n context\n-before\n+after';
  const render = enabled => renderPatch(patch, 'w', [{ file: 'a' }], enabled);
  assert.doesNotMatch(render(false), /data-note-file/);
  assert.match(render(true), /data-side="old" data-line="41"/);
  assert.match(render(true), /data-side="new" data-line="41"/);
  const data = { noteFile: 'a', part: 'w', side: 'new', line: '41' };
  assert.match(noteText(data, 44, 'Check IDs'), /a:41–44 .*Check IDs/);
  assert.throws(() => noteText(data, 39, 'Check'));
});

test('a moved local diff prevents session dispatch', async t => {
  const path = mkdtempSync(join(tmpdir(), 'hq-notes-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: path, windowsHide: true });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a'), 'old');
  git('add', 'a');
  git('-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', 'commit', '-qm', 'first');
  const r = { scan: { path, baseRef: 'main' }, state: { ref: 'main', worktree: path } };
  writeFileSync(join(path, 'a'), 'before');
  const { anchor } = await repoDiff(r.scan, r.state);
  let starts = 0;
  const route = sessions({
    sessionFolders: () => [{ path }], sessionPresets: () => [{ id: 'implement' }], ticketRepos: () => [r],
    httpError: (status, msg) => Object.assign(new Error(msg), { status }), agents: { start: () => ++starts },
  }).find(x => x.method === 'POST' && x.path === '/api/session');
  const request = { t: { key: 'DEMO-1' }, b: { path, diffAnchor: { repo: 0, hash: anchor } } };
  await route.handler(request);
  writeFileSync(join(path, 'a'), 'after');
  await assert.rejects(route.handler(request), { status: 409 });
  assert.equal(starts, 1);
});

test('PR checkpoint includes only later files and falls back after a rewrite', async t => {
  const path = mkdtempSync(join(tmpdir(), 'hq-delta-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: path, windowsHide: true }).toString().trim();
  git('init', '-q', '-b', 'main');
  const add = name => {
    writeFileSync(join(path, name), name);
    git('add', name);
    git('-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', 'commit', '-qm', name);
    return git('rev-parse', 'HEAD');
  };
  const base = add('orders'), head = add('date-filter');
  const diff = await reviewDelta(path, base, head);
  assert.match(diff, /date-filter/);
  assert.equal(await reviewDelta(path, base.slice(0, 12), head.slice(0, 12)), diff);
  assert.doesNotMatch(diff, /orders/);
  assert.equal(await reviewDelta(path, head, head), '');
  assert.equal(await reviewDelta(path, head, base), null);
  assert.equal(await reviewDelta(path, '--bad', head), null);
});

test('historical selection uses only earlier failures and reports misses against the full suite', async () => {
  const { backtest } = await import('../public/ws/sprint/test-selection.js');
  const names = Array.from({ length: 11 }, (_, i) => 't' + i);
  const change = { changed: ['api'], coverage: { api: names }, tests: names.map(name => ({ name, passed: name !== 't10' })) };
  const result = backtest([change, change]);
  assert.equal(result.failures, 2);
  assert.equal(result.caught, 1);
  assert.match(result.results[0], /missed failures t10/);
  assert.match(result.results[1], /missed failures none/);
});
