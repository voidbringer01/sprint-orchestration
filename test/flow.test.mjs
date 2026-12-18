import test from 'node:test';
import assert from 'node:assert/strict';
import { flowReport, phasesOf, ticketFlows, workTime } from '../lib/flow.mjs';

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
