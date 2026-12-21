import test from 'node:test';
import assert from 'node:assert/strict';
import { flowReport, phasesOf, ticketFlows, ticketWaits, workTime } from '../lib/flow.mjs';

const at = s => new Date(s).toISOString();
const status = (when, key, to) => ({ at: at(when), kind: 'hq.ticket.status', key, text: `Status → ${to}` });
const pr = (when, kind, key) => ({ at: at(when), kind, key, repo: 'api' });

test('work time skips weekends and counts part days', () => {
  assert.equal(workTime(at('2026-12-14T12:00'), at('2026-12-15T00:00')), 0.5);
  assert.equal(workTime(at('2026-12-18T00:00'), at('2026-12-21T00:00')), 1);
  assert.equal(workTime(at('2026-12-19T09:00'), at('2026-12-20T18:00')), 0);
});

test('a ticket passes working, waiting for a review and review; a reopen starts over', () => {
  const events = [
    status('2026-12-01T00:00', 'DEMO-1', 'in progress'),
    pr('2026-11-30T00:00', 'pr.opened', 'DEMO-1'),
    pr('2026-12-03T00:00', 'pr.opened', 'DEMO-1'),
    pr('2026-12-04T00:00', 'pr.commented', 'DEMO-1'),
    pr('2026-12-07T00:00', 'pr.approved', 'DEMO-1'),
    pr('2026-12-08T00:00', 'pr.merged', 'DEMO-1'),
    status('2026-12-08T12:00', 'DEMO-1', 'done'),
    status('2026-12-02T00:00', 'DEMO-2', 'in progress'),
    status('2026-12-03T00:00', 'DEMO-2', 'done'),
    status('2026-12-10T00:00', 'DEMO-2', 'in progress'),
    pr('2026-12-10T12:00', 'pr.opened', 'DEMO-2'),
  ].reverse();
  const flows = ticketFlows(events);
  assert.deepEqual(flows.get('DEMO-1'), { started: at('2026-12-01T00:00'), prOpened: at('2026-12-03T00:00'), firstReview: at('2026-12-04T00:00'), merged: at('2026-12-08T00:00'), done: at('2026-12-08T12:00') });
  assert.deepEqual(phasesOf(flows.get('DEMO-1')), { working: 2, pickup: 1, review: 2, cycle: 5.5, biggest: { phase: 'working', days: 2 } });
  assert.deepEqual(phasesOf(flows.get('DEMO-2'), at('2026-12-11T00:00')), { working: 0.5, pickup: 0.5, age: 1, biggest: { phase: 'working', days: 0.5 } });
});

test('the report: medians of done tickets per sprint, the current sprint slowest first, tickets HQ never saw start', () => {
  const flows = ticketFlows([
    status('2026-12-01T00:00', 'DEMO-1', 'in progress'), status('2026-12-03T00:00', 'DEMO-1', 'done'),
    status('2026-12-01T00:00', 'DEMO-2', 'in progress'), status('2026-12-09T00:00', 'DEMO-2', 'done'),
    status('2026-12-01T00:00', 'DEMO-3', 'in progress'), status('2026-12-07T00:00', 'DEMO-3', 'done'),
    status('2026-12-14T00:00', 'DEMO-4', 'in progress'),
  ]);
  const old = { n: 1, title: 'Sprint 1', tickets: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }, { key: 'DEMO-3' }] };
  const current = { n: 2, title: 'Sprint 2', tickets: [{ key: 'DEMO-4', title: 'Four' }, { key: 'DEMO-5', title: 'Five' }] };
  const r = flowReport({ sprints: [current, old], current, flows, now: at('2026-12-16T00:00') });
  assert.deepEqual(r.sprints.map(s => [s.n, s.tickets, s.done, s.median.cycle, s.median.working]), [[2, 2, 0, null, null], [1, 3, 3, 4, 4]]);
  assert.deepEqual(r.tickets.map(t => [t.key, t.age, t.cycle]), [['DEMO-4', 2, undefined]]);
  assert.deepEqual(r.unmeasured, ['DEMO-5']);
});

const wait = (when, key, data) => ({ at: at(when), kind: 'hq.ticket.wait', key, text: 'Waiting', data });
const waitEnd = (when, key, until) => ({ at: at(when), kind: 'hq.ticket.wait.end', key, text: 'Wait ended', data: { until } });

test('a two-day delay from a missing sample file shows as two days of that reason, apart from working', () => {
  const events = [
    status('2026-12-14T00:00', 'DEMO-1', 'in progress'),
    wait('2026-12-15T09:00', 'DEMO-1', { for: 'customer', note: 'missing sample file', since: at('2026-12-15T00:00') }),
    waitEnd('2026-12-17T10:00', 'DEMO-1', at('2026-12-17T00:00')),
    pr('2026-12-18T00:00', 'pr.opened', 'DEMO-1'),
    pr('2026-12-21T00:00', 'pr.approved', 'DEMO-1'),
    pr('2026-12-21T00:00', 'pr.merged', 'DEMO-1'),
    status('2026-12-21T00:00', 'DEMO-1', 'done'),
  ];
  const f = ticketFlows(events).get('DEMO-1'), w = ticketWaits(events).get('DEMO-1');
  assert.deepEqual(w.marked, [{ for: 'customer', note: 'missing sample file', from: at('2026-12-15T00:00'), to: at('2026-12-17T00:00') }]);
  assert.deepEqual(phasesOf(f, null, w), { working: 2, pickup: 1, review: 0, waits: [{ reason: 'customer: missing sample file', days: 2 }], unknown: 0,
    cycle: 5, biggest: { phase: 'working', days: 2 } });
  assert.deepEqual(phasesOf(f), { working: 4, pickup: 1, review: 0, cycle: 5, biggest: { phase: 'working', days: 4 } }, 'without waits as before');
});

test('blocked with no reason marked is unknown; a marked wait wins over it; an open wait runs to now and is not started twice', () => {
  const events = [
    status('2026-12-14T00:00', 'DEMO-2', 'in progress'),
    status('2026-12-15T00:00', 'DEMO-2', 'blocked'),
    wait('2026-12-16T00:00', 'DEMO-2', { for: 'decision', note: '', since: at('2026-12-16T00:00') }),
    wait('2026-12-16T01:00', 'DEMO-2', { for: 'CI', note: 'ignored', since: at('2026-12-16T01:00') }),
  ];
  const w = ticketWaits(events).get('DEMO-2');
  assert.deepEqual(w.marked.map(x => [x.for, x.to]), [['decision', null]]);
  assert.deepEqual(w.blocked, [{ from: at('2026-12-15T00:00'), to: null }]);
  const p = phasesOf(ticketFlows(events).get('DEMO-2'), at('2026-12-18T00:00'), w);
  assert.deepEqual(p, { working: 1, waits: [{ reason: 'decision', days: 2 }], unknown: 1, age: 4, biggest: { phase: 'decision', days: 2 } });
});

test('the report adds waits only when asked; without, tickets are as before', () => {
  const events = [status('2026-12-14T00:00', 'DEMO-3', 'in progress'), wait('2026-12-14T00:00', 'DEMO-3', { for: 'review', note: '' })];
  const flows = ticketFlows(events), current = { n: 1, title: 'Sprint 1', tickets: [{ key: 'DEMO-3', title: 'Three' }] };
  const off = flowReport({ sprints: [current], current, flows, now: at('2026-12-16T00:00') });
  const on = flowReport({ sprints: [current], current, flows, waits: ticketWaits(events), now: at('2026-12-16T00:00') });
  assert.equal(off.waits, undefined);
  assert.deepEqual(off.tickets[0], { key: 'DEMO-3', title: 'Three', started: at('2026-12-14T00:00'), working: 2, age: 2, biggest: { phase: 'working', days: 2 } });
  assert.equal(on.waits, true);
  assert.deepEqual([on.tickets[0].working, on.tickets[0].waits, on.tickets[0].unknown], [0, [{ reason: 'review', days: 2 }], 0]);
});
