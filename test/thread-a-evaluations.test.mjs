// Decision fixtures only. None of these models dispatches workers or talks to a provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('two export strategies agree on output but retain different numbers of rows', () => {
  function* rows() { for (let i = 0; i < 1000; i++) yield String(i); }
  const collect = Array.from(rows());
  let streamed = '';
  for (const row of rows()) streamed += row + '\n';
  assert.equal(streamed, collect.join('\n') + '\n');
  assert.equal(collect.length, 1000);
});

test('simulated lead rejects competing claims and reserves failed work against the cap', () => {
  const claims = new Set();
  let units = 2;
  function offer(path, cost, fail) {
    if (claims.has(path)) return 'conflict';
    if (cost > units) return 'budget';
    units -= cost;
    claims.add(path);
    return fail ? 'needs reconciliation' : 'active';
  }
  assert.equal(offer('api', 1), 'active');
  assert.equal(offer('api', 1), 'conflict');
  assert.equal(offer('ui', 1, true), 'needs reconciliation');
  assert.equal(offer('docs', 1), 'budget');
});

test('staging dry run refuses each missing safeguard independently', () => {
  const ready = { protectedBranch: true, freshApproval: true, checks: true, rollback: true, permission: true, firstTrigger: true, online: true };
  const decision = record => Object.keys(ready).every(k => record[k] === true) ? 'human review' : 'hold';
  for (const key of Object.keys(ready)) assert.equal(decision({ ...ready, [key]: false }), 'hold');
  assert.equal(decision(ready), 'human review');
});

test('pilot timeouts rise solely from a different mix of large exports', () => {
  const timeouts = (large, small) => (large * .1 + small * .01) / (large + small);
  assert.ok(timeouts(900, 100) > timeouts(100, 900));
  assert.equal(timeouts(500, 500), .055);
});
