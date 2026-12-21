import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockGraph, unblocks } from '../lib/unblock.mjs';
import { projectKey } from '../lib/project.mjs';

test('B43: an urgent export can replace styling but cannot displace its prerequisite', () => {
  const key = n => projectKey() + '-' + n;
  const board = [{ key: key(1) }, { key: key(2) }];
  const urgent = { key: key(3), plan: { fields: { 'Blocked by': key(1) } } };
  const swap = out => {
    const proposed = [...board.filter(t => t.key !== out), urgent];
    const graph = blockGraph(proposed);
    return unblocks(graph, out).unblocks.length ? null : proposed;
  };
  assert.equal(swap(key(1)), null);
  assert.deepEqual(swap(key(2)).map(t => t.key), [key(1), key(3)]);
  assert.equal(board[1].key, key(2));
});

test('B44 and B45: do not project from sparse history or infer support minutes from idle time', () => {
  const eligible = (history, team) => history.filter(h => h.team === team && h.size === 'small');
  const history = [{ team: 'old', size: 'small', days: 2 }];
  assert.deepEqual(eligible(history, 'new'), []);
  const incidents = [{ at: 60, minutes: 20 }, { at: 180, minutes: 15 }, { at: 260, minutes: 25 }];
  const replay = people => {
    const load = Array(people).fill(0);
    incidents.forEach((e, i) => { load[i % people] += e.minutes; });
    return load;
  };
  assert.deepEqual(replay(1), [60]);
  assert.deepEqual(replay(3), [20, 15, 25]);
});

test('B46–B48: offline policy exercise returns suggestions only', () => {
  const decide = e => !e.optIn || e.revoked || e.cancelled || !e.online || e.duplicate || !e.available ||
    !e.need || e.estimated > e.remaining ? 'skip' : 'suggest';
  const ready = { optIn: true, online: true, available: true, need: true, estimated: 2, remaining: 2 };
  for (const change of [{ optIn: false }, { revoked: true }, { cancelled: true }, { online: false },
    { duplicate: true }, { available: false }, { need: false }, { remaining: 1 }]) {
    assert.equal(decide({ ...ready, ...change }), 'skip');
  }
  assert.equal(decide(ready), 'suggest');
});

test('B49–B52: synthetic task, matched support rates and a low-volume payroll dependency', () => {
  const scenario = { task: 'Find the one-day report', rows: [{ day: '2026-01-10', orders: 3 }] };
  assert.deepEqual(Object.keys(scenario), ['task', 'rows']);
  const rate = (a, b) => a.season === b.season && a.method === b.method && a.volume && b.volume
    ? [a, b].map(x => 100 * x.minutes / x.volume) : null;
  const a = { season: 'winter', method: 'desk', volume: 1000, minutes: 60 };
  const b = { ...a, minutes: 30, volume: 500 };
  assert.deepEqual(rate(a, b), [6, 6]);
  assert.equal(rate(a, { ...b, season: 'summer' }), null);
  assert.equal(rate(a, { ...b, method: 'chat' }), null);
  assert.equal(rate(a, { ...b, volume: 0 }), null);
  const retire = users => users.length && !users.some(u => u.critical);
  assert.equal(retire([{ job: 'payroll', critical: true }]), false);
  const comparable = (left, right) => left.job === right.job && left.unit === right.unit;
  assert.equal(comparable({ job: 'export', unit: 'minutes' }, { job: 'export', unit: 'formats' }), false);
});
