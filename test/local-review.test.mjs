import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { reviewDelta } from '../lib/services/prs.mjs';
import { renderPatch } from '../public/ws/sprint/render.js';
import { reviewOrder } from '../public/ws/sprint/review-bundle.js';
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

test('review order keeps repository indices stable and includes new consumers', () => {
  const repos = ['download', 'api', 'worker'].map(name => ({ name, state: { branch: 'feature' } }));
  const order = reviewOrder(repos, ['retired', 'api', 'download']);
  assert.deepEqual(order.map(r => r.name), ['api', 'download', 'worker']);
  assert.equal(repos[0].name, 'download');
});

test('the plan history keeps removed lines that look like a file header', () => {
  const html = renderPatch('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,1 @@\n context\n--- old', 'h', [{ file: 'a' }]);
  assert.match(html, /<span class="l ld">--- old<\/span>/);
  assert.doesNotMatch(html, /b\/a/);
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
