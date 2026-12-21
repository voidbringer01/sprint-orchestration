// Decision fixtures only. None of these models dispatches workers or talks to a provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('API and UI research can join for a human decision without giving either worker write access', () => {
  const plan = [
    { role: 'API', input: 'GET /orders', output: 'pagination contract', minutes: 8, access: 'read' },
    { role: 'UI', input: 'orders grid', output: 'required fields', minutes: 6, access: 'read' },
  ];
  const join = (jobs, reports, signed) => {
    if (!jobs.length || jobs.length > 2 || jobs.some(j => j.access !== 'read' || !j.input || !j.output)) return 'hold';
    if (!jobs.every(j => reports[j.role]?.trim())) return 'waiting';
    return signed ? 'contract chosen' : 'human decision';
  };
  const reports = { API: 'Cursor token', UI: 'Next, previous, stable sort' };
  assert.equal(join(plan, { API: reports.API }, true), 'waiting');
  assert.equal(join(plan, reports, false), 'human decision');
  assert.equal(join(plan, reports, true), 'contract chosen');
  assert.equal(join([...plan, plan[0]], reports, true), 'hold');
  assert.equal(join([{ ...plan[0], access: 'write' }], reports, true), 'hold');
  const single = plan.reduce((n, j) => n + j.minutes, 0);
  const parallel = Math.max(...plan.map(j => j.minutes));
  assert.equal(single - parallel, 6); // six minutes of coordination and rework erase the gain
});

test('lead reconciles three simulated workers without recycling failed reservations', () => {
  const claims = new Map();
  let units = 3;
  function offer(path, cost) {
    if ([...claims.keys()].some(p => p === path || p.startsWith(path + '/') || path.startsWith(p + '/'))) return 'conflict';
    if (cost > units) return 'budget';
    units -= cost;
    claims.set(path, 'active');
    return 'active';
  }
  const reconcile = () => [...claims.values()].every(state => state === 'done') ? 'human review' : 'hold';
  for (const path of ['api', 'ui', 'docs']) assert.equal(offer(path, 1), 'active');
  claims.set('api', 'done');
  claims.set('ui', 'failed');
  claims.set('docs', 'done');
  assert.equal(offer('ui/grid', 1), 'conflict');
  assert.equal(offer('tests', 1), 'budget');
  assert.equal(reconcile(), 'hold');
  assert.equal(units, 0);
});

test('staging dry run refuses each missing safeguard independently', () => {
  const head = 'a'.repeat(40), previous = 'b'.repeat(40);
  const ready = { head, approved: head, tested: head, checks: 'passed', rollback: previous, trigger: 'stage-1',
    protectedBranch: true, trustedChecks: true, audit: true, permission: true, online: true };
  const seen = new Set();
  function dryRun(r) {
    if (!r.protectedBranch || !r.trustedChecks || !r.audit || !r.permission || !r.online ||
        !r.trigger || seen.has(r.trigger) || !r.head || r.approved !== r.head || r.tested !== r.head ||
        r.checks !== 'passed' || !r.rollback || r.rollback === r.head) return 'hold';
    seen.add(r.trigger);
    return 'human review for staging';
  }
  for (const missing of [{ approved: previous }, { tested: previous }, { checks: 'failed' }, { rollback: null },
    { protectedBranch: false }, { trustedChecks: false }, { audit: false }, { permission: false }, { online: false }]) {
    assert.equal(dryRun({ ...ready, ...missing }), 'hold');
  }
  assert.equal(dryRun(ready), 'human review for staging');
  assert.equal(dryRun(ready), 'hold');
});

test('pilot timeouts rise solely from a different mix of large exports', () => {
  const timeouts = (large, small) => (large * .1 + small * .01) / (large + small);
  assert.ok(timeouts(900, 100) > timeouts(100, 900));
  assert.equal(timeouts(500, 500), .055);
});

test('two blind candidates have the same baseline, fixtures and zero provider budget', async () => {
  const { exportTrial, scoreTrial } = await import('../scripts/export-trial.mjs');
  const [a, b] = exportTrial();
  assert.equal(a.base, b.base);
  assert.deepEqual([a.peak, b.peak].sort((x, y) => x - y), [1, 50000]);
  assert.equal(scoreTrial('A', 120).spend, 'unknown');
  assert.equal(scoreTrial('B', 120, 0).acceptedPerHour, 30);
  assert.equal(scoreTrial('neither', 120, 0).acceptedPerHour, 0);
});
