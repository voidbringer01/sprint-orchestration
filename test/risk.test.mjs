import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agingLimit, cycleTimes, delivered, flowTimes, percentile, risksOf, workdays } from '../lib/risk.mjs';

const facts = (over = {}) => ({ key: 'DEMO-1', status: 'planned', done: false, openQuestions: 0, repos: [], ...over });
const repo = (name, over = {}) => ({ name, stage: 'pushed', ci: null, pr: null, lastCommit: null, ...over });
const pr = (over = {}) => ({ state: 'OPEN', approvals: 0, changes: 0, comments: 0, conflicts: false, created: null, ...over });
const reasons = (f, opts) => risksOf(f, opts).map(r => r.reason);
const FRI = new Date('2026-12-11T10:00'), MON = new Date('2026-12-14T09:00');

test('working days skip the weekend and never go below zero', () => {
  assert.equal(workdays(FRI, MON), 1);
  assert.equal(workdays('2026-12-14T23:00', '2026-12-16T01:00'), 2);
  assert.equal(workdays(FRI, '2026-12-11T18:00'), 0);
  assert.equal(workdays(FRI, '2026-12-13T10:00'), 0);
  assert.equal(workdays(MON, FRI), 0);
});

test('a done ticket is never stuck', () => {
  assert.deepEqual(risksOf(facts({ done: true, status: 'blocked', openQuestions: 2 }), { now: MON }), []);
});

test('blocked: since the newest status change; the next step is the questions when some are open', () => {
  const events = [{ kind: 'hq.ticket.status', text: 'Status → blocked', at: '2026-12-10T08:00:00.000Z' },
    { kind: 'hq.ticket.status', text: 'Status → in progress', at: '2026-12-01T08:00:00.000Z' }];
  const [b] = risksOf(facts({ status: 'blocked' }), { now: MON, events });
  assert.deepEqual(b, { reason: 'blocked', text: 'Blocked', since: '2026-12-10T08:00:00.000Z', next: { label: 'Open the plan', tab: 'plan' } });
  assert.equal(risksOf(facts({ status: 'blocked' }), { now: MON, events: events.slice(1) })[0].since, null, 'the newest status change was to another status: no time');
  assert.equal(risksOf(facts({ status: 'blocked', openQuestions: 1 }), { now: MON })[0].next.tab, 'questions');
  assert.equal(risksOf(facts({ status: 'blocked' }), { now: MON })[0].since, null, 'no status change in the log: no time');
});

test('a red build and requested changes, per repo, since the event of that repo', () => {
  const events = [{ kind: 'ci.failed', repo: 'web', at: '2026-12-12T08:00:00.000Z' }, { kind: 'ci.failed', repo: 'api', at: '2026-12-09T08:00:00.000Z' },
    { kind: 'pr.changes', repo: 'api', at: '2026-12-10T08:00:00.000Z' }];
  const r = risksOf(facts({ repos: [repo('api', { ci: 'FAILED', pr: pr({ changes: 1 }) }), repo('web', { ci: 'SUCCESSFUL' })] }), { now: MON, events });
  assert.deepEqual(r.map(x => [x.reason, x.text, x.since, x.next.tab]), [
    ['ci', 'api: CI failed', '2026-12-09T08:00:00.000Z', 'repos'],
    ['changes', 'api: changes requested', '2026-12-10T08:00:00.000Z', 'repos'],
  ]);
  assert.deepEqual(reasons(facts({ repos: [repo('api', { ci: 'STOPPED' })] }), { now: MON }), ['ci']);
  assert.deepEqual(reasons(facts({ repos: [repo('api', { pr: pr({ state: 'MERGED', changes: 1 }) })] }), { now: MON }), [], 'only open PRs');
});

test('a red build or requested changes after a logged pass or approval has no time', () => {
  const events = [{ kind: 'ci.passed', repo: 'api', at: '2026-12-11T08:00:00.000Z' }, { kind: 'pr.approved', repo: 'api', at: '2026-12-11T07:00:00.000Z' },
    { kind: 'ci.failed', repo: 'api', at: '2026-12-09T08:00:00.000Z' }, { kind: 'pr.changes', repo: 'api', at: '2026-12-08T08:00:00.000Z' }];
  const r = risksOf(facts({ repos: [repo('api', { ci: 'FAILED', pr: pr({ changes: 1 }) })] }), { now: MON, events });
  assert.deepEqual(r.map(x => [x.reason, x.since]), [['ci', null], ['changes', null]]);
});

test('a PR with no review after two working days, since it was opened', () => {
  const thu = '2026-12-10T10:00';
  const f = p => facts({ repos: [repo('api', { pr: pr({ created: thu, ...p }) })] });
  assert.deepEqual(reasons(f(), { now: FRI }), [], 'one working day');
  const [r] = risksOf(f(), { now: MON });
  assert.deepEqual([r.reason, r.text, r.since], ['review', 'api: PR not reviewed yet', thu]);
  assert.deepEqual(reasons(f({ comments: 1 }), { now: MON }), [], 'a comment is a review');
  assert.deepEqual(reasons(f({ approvals: 1 }), { now: MON }), []);
  assert.deepEqual(reasons(f({ created: null }), { now: MON }), [], 'no date, no guess');
});

test('open questions have no time', () => {
  assert.deepEqual(risksOf(facts({ openQuestions: 2 }), { now: MON }),
    [{ reason: 'question', text: '2 open questions', since: null, next: { label: 'Answer the questions', tab: 'questions' } }]);
});

test('in progress with no commit or session for three working days, since the newest of them', () => {
  const iso = t => new Date(t).toISOString(), fri = '2026-12-11T15:00';
  const f = facts({ status: 'in progress', repos: [repo('api', { lastCommit: '2026-12-10T12:00' }), repo('web', { lastCommit: '2026-12-08T10:00' })] });
  const tue = new Date('2026-12-15T09:00'), wed = new Date('2026-12-16T09:00');
  assert.deepEqual(reasons(f, { now: MON }), [], 'Thu → Mon is 2 working days');
  assert.deepEqual(risksOf(f, { now: tue }).map(x => [x.reason, x.since]), [['idle', iso('2026-12-10T12:00')]]);
  assert.deepEqual(reasons(f, { now: tue, sessionsLastAt: fri }), [], 'a session on Friday counts');
  const [r] = risksOf(f, { now: wed, sessionsLastAt: fri });
  assert.deepEqual([r.reason, r.text, r.since], ['idle', 'No commit or session lately', iso(fri)]);
  assert.deepEqual(risksOf(facts({ status: 'in progress' }), { now: MON }).map(x => [x.reason, x.since]), [['idle', null]]);
  assert.deepEqual(reasons(facts({ status: 'planned' }), { now: MON }), []);
});

test('the sprint ends in two working days and no PR is open or merged', () => {
  const now = new Date('2026-12-10T12:00');
  const coded = facts({ repos: [repo('api')] });
  assert.deepEqual(reasons(coded, { now, sprintEnd: '2026-12-14' }), ['sprintEnd']);
  assert.deepEqual(reasons(coded, { now: new Date('2026-12-14T17:00'), sprintEnd: '2026-12-14' }), ['sprintEnd'], 'the last day');
  assert.deepEqual(reasons(coded, { now, sprintEnd: '2026-12-15' }), [], 'three working days left');
  assert.deepEqual(reasons(coded, { now, sprintEnd: '2026-12-09' }), [], 'the sprint has ended');
  assert.deepEqual(reasons(facts(), { now, sprintEnd: '2026-12-14' }), [], 'no repo, no pull request expected');
  assert.deepEqual(reasons(facts({ repos: [repo('api', { pr: pr({ state: 'MERGED' }) })] }), { now, sprintEnd: '2026-12-14' }), []);
  assert.deepEqual(reasons(coded, { now }), [], 'no end date known');
});

const ev = (key, text, at) => ({ key, kind: 'hq.ticket.status', text, at: new Date(at).toISOString() });

test('flow: first start and last done per ticket, from the log read newest first; cycle time in working days', () => {
  const log = [
    ev('DEMO-1', 'Status → done', '2026-12-11T15:00'),
    ev('DEMO-1', 'Status → PR', '2026-12-09T15:00'),
    ev('DEMO-1', 'Jira status: To Do → In Progress', '2026-12-08T09:00'),
    ev('DEMO-1', 'Status → in progress', '2026-12-07T09:00'),
    ev('DEMO-2', 'Status → in progress', '2026-12-10T09:00'),
    ev('DEMO-3', 'Status → done', '2026-12-10T09:00'),
  ];
  const flow = flowTimes(log);
  assert.deepEqual(flow.get('DEMO-1'), { started: new Date('2026-12-07T09:00').toISOString(), done: new Date('2026-12-11T15:00').toISOString() });
  assert.deepEqual(cycleTimes(flow).map(c => [c.key, c.days]), [['DEMO-1', 4]], 'DEMO-2 is not done, DEMO-3 never started in the log');
});

const iso = at => new Date(at).toISOString();

test('flow: a reopened ticket starts a new episode', () => {
  const log = [
    ev('DEMO-1', 'Status → in progress', '2026-12-10T09:00'),
    ev('DEMO-1', 'Status → done', '2026-11-04T09:00'),
    ev('DEMO-1', 'Status → in progress', '2026-11-02T09:00'),
  ];
  assert.deepEqual(flowTimes(log).get('DEMO-1'), { started: iso('2026-12-10T09:00'), done: null });
  const again = flowTimes([ev('DEMO-1', 'Status → done', '2026-12-11T09:00'), ...log]);
  assert.deepEqual(cycleTimes(again).map(c => [c.key, c.days]), [['DEMO-1', 1]]);
});

test('flow: any move into an active status starts, the tracker category decides for tracker statuses', () => {
  const tracker = (key, text, at, category) => ({ key, kind: 'ticket.status', text, at: iso(at), data: { category } });
  const flow = flowTimes([
    tracker('DEMO-2', 'Jira status: In Review → Resolved', '2026-12-11T09:00', 'done'),
    tracker('DEMO-2', 'Jira status: To Do → In Review', '2026-12-08T09:00', 'inprogress'),
    tracker('DEMO-3', 'Jira status: Open → Backlog', '2026-12-08T09:00', 'todo'),
    ev('DEMO-1', 'Status → done', '2026-12-11T09:00'),
    ev('DEMO-1', 'Status → PR', '2026-12-09T09:00'),
  ]);
  assert.deepEqual(flow.get('DEMO-1'), { started: iso('2026-12-09T09:00'), done: iso('2026-12-11T09:00') }, 'planned → PR is a start');
  assert.deepEqual(flow.get('DEMO-2'), { started: iso('2026-12-08T09:00'), done: iso('2026-12-11T09:00') });
  assert.deepEqual(flow.get('DEMO-3'), { started: null, done: null });
});

test('delivered: done tickets by their logged done, else their last plan change; newest first', () => {
  const t = (key, status) => ({ key, status });
  const flow = new Map([
    ['DEMO-1', { started: iso('2026-12-07T09:00'), done: iso('2026-12-09T09:00') }],
    ['DEMO-3', { started: iso('2026-10-01T09:00'), done: iso('2026-10-05T09:00') }],
    ['DEMO-4', { started: iso('2026-12-07T09:00'), done: null }],
  ]);
  const changed = { 'DEMO-2': iso('2026-12-11T09:00'), 'DEMO-3': iso('2026-12-12T09:00') };
  const out = delivered([t('DEMO-1', 'done'), t('DEMO-2', 'done'), t('DEMO-3', 'done'), t('DEMO-4', 'in progress'), t('DEMO-5', 'done')],
    flow, iso('2026-11-30T00:00'), x => changed[x.key] ?? null);
  assert.deepEqual(out.map(x => [x.t.key, x.days]), [['DEMO-2', null], ['DEMO-1', 2]], 'DEMO-3 was done before the window, DEMO-4 is open, DEMO-5 has no date');
});

test('aging: the 85th percentile of cycle times, from five done tickets on', () => {
  assert.equal(percentile([], 0.85), null);
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  const cycles = days => days.map((d, i) => ({ key: `DEMO-${i}`, days: d }));
  assert.equal(agingLimit(cycles([1, 2, 3, 4])), null, 'four are too few to tell what is usual');
  assert.equal(agingLimit(cycles([1, 2, 2, 3, 3, 4, 9])), 4);
  assert.equal(agingLimit(cycles([0, 0, 0, 0, 0])), 1, 'never below one working day');
});

test('a ticket in progress or in review longer than the aging limit, since it started', () => {
  const started = new Date('2026-12-07T09:00').toISOString();
  assert.deepEqual(risksOf(facts({ status: 'pr' }), { now: MON, aging: { started, limit: 4 } }).map(r => [r.reason, r.since, r.next.tab]), [['aging', started, 'next']]);
  assert.match(risksOf(facts({ status: 'pr' }), { now: MON, aging: { started, limit: 4 } })[0].text, /Started 5 workdays ago; 85% of done tickets took 4 or fewer/);
  assert.deepEqual(reasons(facts({ status: 'pr' }), { now: MON, aging: { started, limit: 5 } }), [], 'exactly the limit is still usual');
  assert.deepEqual(reasons(facts({ status: 'planned' }), { now: MON, aging: { started, limit: 1 } }), []);
  assert.deepEqual(reasons(facts({ status: 'pr' }), { now: MON, aging: { started, limit: null } }), [], 'too few done tickets');
  assert.deepEqual(reasons(facts({ status: 'pr' }), { now: MON, aging: { started: null, limit: 1 } }), [], 'no start logged');
});
