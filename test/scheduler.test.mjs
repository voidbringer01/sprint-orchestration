import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../lib/scheduler.mjs';

const MIN = 60_000;

/** A scheduler on a fake clock; `pass(minutes)` moves it in 1-minute steps and ticks at each. */
function world(jobs, { random = () => 0 } = {}) {
  const w = { now: 0, open: true, runs: [] };
  w.scheduler = createScheduler({ open: () => w.open, now: () => w.now, random, warn: () => {},
    jobs: jobs.map(j => ({ service: j.id, label: j.id, everyMs: () => 10 * MIN, enabled: () => true, ...j,
      run: async () => { w.runs.push(`${j.id}@${w.now / MIN}`); return j.run?.(); } })) });
  w.pass = async minutes => { for (let i = 0; i < minutes; i++) { w.now += MIN; await w.scheduler.tick(); } };
  w.job = id => w.scheduler.status().find(j => j.id === id);
  return w;
}

test('scheduler: runs every interval; a setting change counts at once; off means no runs', async () => {
  let every = 10 * MIN, on = true;
  const w = world([{ id: 'git', everyMs: () => every, enabled: () => on }]);
  assert.deepEqual(w.job('git'), { id: 'git', label: 'git', enabled: true, running: false, failing: false, lastAt: null, nextAt: 10 * MIN, lastError: null, lastErrorAt: null });
  await w.pass(25);
  assert.deepEqual(w.runs, ['git@10', 'git@20']);
  assert.deepEqual([w.job('git').lastAt, w.job('git').nextAt], [20 * MIN, 30 * MIN]);
  every = 5 * MIN;
  await w.pass(1);
  assert.equal(w.runs.at(-1), 'git@26');
  on = false;
  await w.pass(30);
  assert.equal(w.runs.length, 3);
  assert.deepEqual([w.job('git').enabled, w.job('git').nextAt], [false, null]);
});

test('scheduler: nothing runs without an open page; a due job runs once as soon as one opens', async () => {
  const w = world([{ id: 'git' }]);
  w.open = false;
  await w.pass(65);
  assert.deepEqual(w.runs, []);
  w.open = true;
  await w.pass(2);
  assert.deepEqual(w.runs, ['git@66']);
});

test('scheduler: failures double the wait up to an hour, a success or a reset ends it', async () => {
  let fail = true;
  const w = world([{ id: 'git', run: () => { if (fail) throw new Error('no network'); } }]);
  await w.pass(200);
  assert.deepEqual(w.runs, ['git@10', 'git@30', 'git@70', 'git@130', 'git@190'], '10, 20, 40, then 60 minutes apart');
  const problem = () => (({ failing, lastError, lastErrorAt }) => [failing, lastError, lastErrorAt / MIN])(w.job('git'));
  assert.deepEqual(problem(), [true, 'no network', 190]);
  w.scheduler.reset();
  assert.equal(w.job('git').failing, true, 'due again, but nothing has shown yet that it works');
  fail = false;
  await w.pass(11);
  assert.deepEqual(w.runs.slice(5), ['git@201', 'git@211']);
  assert.deepEqual(problem(), [false, 'no network', 190], 'the last error can still be looked up');

  const slow = world([{ id: 'git', everyMs: () => 120 * MIN, run: () => { throw new Error('x'); } }]);
  await slow.pass(250);
  assert.deepEqual(slow.runs, ['git@120', 'git@240'], 'a failing job never runs more often than a working one');
});

test('scheduler: jitter only makes a job earlier, by at most 10%', async () => {
  for (const [r, next] of [[0, 10], [0.5, 9.5], [0.999, 9.001]])
    assert.ok(Math.abs(world([{ id: 'git' }], { random: () => r }).job('git').nextAt / MIN - next) < 1e-6);
});

test('scheduler: one job at a time per service, other services go on', async () => {
  let finish;
  const w = world([{ id: 'prs', service: 'host', run: () => new Promise(r => { finish = r; }) }, { id: 'builds', service: 'host' }, { id: 'tracker' }]);
  w.now = 10 * MIN;
  const first = w.scheduler.tick();
  assert.deepEqual(w.runs, ['prs@10', 'tracker@10']);
  await new Promise(setImmediate);
  assert.deepEqual([w.job('prs').running, w.job('tracker').running], [true, false]);
  w.now = 25 * MIN;
  await w.scheduler.tick();
  assert.deepEqual(w.runs, ['prs@10', 'tracker@10', 'tracker@25'], 'not a second run of a job that is still running either');
  finish();
  await first;
  await w.scheduler.tick();
  assert.deepEqual(w.runs.slice(3), ['builds@25'], 'the one that waited longest gets the next turn');
});
