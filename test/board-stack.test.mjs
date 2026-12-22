import test from 'node:test';
import assert from 'node:assert/strict';
import { priorityStack, workflowLanes } from '../public/ws/sprint/board.js';
import { remoteStatuses } from '../public/ws/sprint/render.js';

test('board promotes the next blocker and counts secondary statuses', () => {
  const review = { conflicts: true, changes: true, comments: 4 };
  const repos = [{ review, prs: Array(4).fill('OPEN'), ci: 'FAILED' }, { ci: 'INPROGRESS' }];
  const ticket = { key: 'DEMO-4094', repos, sessions: { count: 1, state: 'idle' },
    checks: [{ level: 'warn', text: 'Failing test' }] };
  const render = () => priorityStack(ticket, remoteStatuses(repos).badges);
  assert.equal(remoteStatuses(repos).summary, '4 PRs open');
  const [front, more] = render().split('class="k-menu');
  assert.match(front, /merge conflicts/);
  assert.match(front, /\+6 ⌄/);
  assert.doesNotMatch(front, /CI:/);
  assert.match(more, /CI: 1 failed.*changes requested.*Failing test.*4 PR comments.*Activity.*running/s);
  review.conflicts = false;
  assert.match(render(), /CI: 1 failed.*\+5 ⌄/s);
});

test('successful CI needs no badge and running CI stays in activity', () => {
  const ticket = { key: 'A', repos: [], sessions: {}, checks: [] };
  const render = ci => priorityStack(ticket, remoteStatuses([{ ci }]).badges);
  assert.equal(render('SUCCESSFUL'), '');
  assert.match(render('INPROGRESS'), /Activity ⌄.*running/s);
});

test('workflow lanes follow custom steps and preserve blocked work in its lane', () => {
  const steps = [{ id: 'done', label: 'Done' }, { id: 'smoke', label: 'Smoke test' }];
  const ticket = (key, hasPlan, current, blocked = false) => ({ key, hasPlan, workflow: { current, blocked, steps } });
  const lanes = workflowLanes([ticket('A', false, 'done'), ticket('B', true, 'smoke', true), ticket('C', true, null)]);
  assert.deepEqual(lanes.map(l => [l.title, l.tickets.map(t => t.key)]),
    [['Inbox', ['A']], ['Done', []], ['Smoke test', ['B']], ['Completed', ['C']]]);
});
