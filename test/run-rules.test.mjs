import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetLimits } from '../public/shell/features.js';
import { changesFiles } from '../public/ws/sprint/runs.js';
import { quotaEvent } from '../lib/agents/run-cli.mjs';
import { quotaPause, repeatedFailure, runway, writes } from '../lib/run-rules.mjs';

test('only the three write kinds may change files', () => {
  assert.deepEqual(['implement', 'fixbuild', 'rework', 'triage', 'suggest', 'review', 'describe', 'standup', 'research', undefined].filter(writes), ['implement', 'fixbuild', 'rework']);
});

test('budget defaults and file warnings follow the server write rule', () => {
  const { stepUsd } = budgetLimits({ claude: { runUsd: 3, writeRunUsd: 17 } }, 'ABC');
  for (const [kind, limit] of Object.entries(stepUsd)) {
    assert.equal(limit, kind === 'investigate' ? 1 : writes(kind) ? 17 : 3, kind);
    assert.equal(changesFiles({ kind }), writes(kind), kind);
  }
  assert.equal(changesFiles({ changed: [] }), true);
  assert.equal(changesFiles({ kind: 'legacy' }), false);
});

test('three read failures suggest a pause only on unchanged evidence', () => {
  const subject = { kind: 'triage', repo: 'api', branch: 'work', commit: 'a', url: 'build', prompt: 'same log' };
  const runs = ['1', '2', '3'].map(startedAt => ({ ...subject, startedAt, finishedAt: '4', ok: false, error: 'timeout' }));
  assert.equal(repeatedFailure(runs, subject), true);
  assert.equal(repeatedFailure(runs, { ...subject, commit: 'b' }), false);
  assert.equal(repeatedFailure(runs, { ...subject, prompt: 'new log' }), false);
  assert.equal(repeatedFailure(runs, { ...subject, kind: 'fixbuild' }), false);
  assert.equal(repeatedFailure([...runs, { ...runs[0], startedAt: '5', ok: true }], subject), false);
});

test('runway separates presets and excludes unsupported costs', async () => {
  const runs = [.2, .1, .3, .9].map((costUsd, i) => ({ agent: 'claude', ok: true, kind: i === 3 ? 'review' : 'triage', costUsd }));
  const unknown = { ...runs[0], costUnknown: true, costUsd: 5 };
  assert.deepEqual(runway([unknown], .4), []);
  const ranges = runway([unknown, { ...runs[0], interrupted: true, costUsd: 7 }, ...runs, { ...runs[0], agent: 'codex', costUsd: 2 }], .4);
  assert.deepEqual(ranges.map(x => [x.count, x.low, x.high]), [[3, .1, .3], [1, .9, .9]]);
  assert.deepEqual(ranges.map(x => [x.kind, x.fits, x.hits]), [['triage', true, 1], ['review', false, 0]]);
  assert.equal(runway(runs, .2)[0].fits, false, 'the dearest run so far must fit');
});

test('only a provider rejection pauses runs until its reset', async () => {
  assert.equal(quotaPause(quotaEvent('{"total_cost_usd":50}')), '');
  const signal = quotaEvent('{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":10}}\n{}');
  assert.match(quotaPause(signal, 1), /until/);
  assert.equal(quotaPause(signal, 10000), '');
});
