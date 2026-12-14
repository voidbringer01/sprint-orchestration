// What changed between two snapshots: the rules the sprint page used to apply in the browser, now on the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../lib/observe.mjs';

const pr = (o = {}) => ({ id: 7, url: 'https://code.example.com/pr/7', state: 'OPEN', comments: 0, changes: 0, approvals: 0, ...o });
const branch = (o = {}) => ({ key: 'DEMO-1', repo: 'api', ci: 'SUCCESSFUL', ciUrl: 'https://ci.example.com/1', pr: pr(), ...o });
const snap = (o = {}) => ({ n: 57, sprints: [57], trackerName: 'Jira', sessions: {}, branches: { 'api feature/DEMO-1': branch() }, tracker: { 'DEMO-1': 'In Progress' }, fetch: null, ...o });
const kinds = (a, b) => diff(a, b).map(e => e.kind);

test('a first look and an unchanged world record nothing', () => {
  assert.deepEqual(diff(null, snap()), []);
  assert.deepEqual(diff(snap(), snap()), []);
});

test('sessions: waiting or approval once per change, a new local build result', () => {
  const s = (state, build = null) => ({ sessions: { a: { key: 'DEMO-1', title: 'Fix it', state, pendingTool: 'Bash', build } } });
  assert.deepEqual(kinds(snap(s('working')), snap(s('waiting'))), ['session.waiting']);
  assert.deepEqual(kinds(snap(s('working')), snap(s('approval'))), ['session.approval']);
  assert.deepEqual(kinds(snap(s('waiting')), snap(s('waiting'))), []);
  assert.deepEqual(kinds(snap(), snap(s('waiting'))), ['session.waiting'], 'a new session that already waits');
  assert.deepEqual(kinds(snap(s('working')), snap(s('idle'))), []);
  const ev = diff(snap(s('working', { at: '1', ok: true })), snap(s('working', { at: '2', ok: false })));
  assert.deepEqual(ev.map(e => [e.kind, e.key, e.ref]), [['local.build.failed', 'DEMO-1', 'a']]);
});

test('branches: CI result, PR opened, comments, changes requested, approved, merged, declined', () => {
  const b = o => snap({ branches: { 'api feature/DEMO-1': branch(o) } });
  assert.deepEqual(kinds(b({ ci: 'INPROGRESS' }), b({ ci: 'FAILED' })), ['ci.failed']);
  assert.deepEqual(kinds(b({ ci: 'FAILED' }), b({ ci: null })), [], 'no CI answer is not a change');
  assert.deepEqual(kinds(b({ pr: null }), b()), ['pr.opened']);
  assert.deepEqual(kinds(b(), b({ pr: pr({ comments: 2, changes: 1, approvals: 1 }) })), ['pr.commented', 'pr.changes', 'pr.approved']);
  assert.deepEqual(kinds(b(), b({ pr: pr({ state: 'MERGED' }) })), ['pr.merged']);
  assert.deepEqual(kinds(b(), b({ pr: pr({ state: 'DECLINED' }) })), ['pr.declined']);
  assert.equal(diff(b(), b({ pr: pr({ comments: 3 }) }))[0].text, 'api PR #7: 3 new comments');
  assert.deepEqual(kinds(snap({ branches: {} }), b({ ci: 'FAILED' })), [], 'a branch seen for the first time is a baseline');
  assert.deepEqual(kinds(b(), snap({ branches: null })), [], 'a local-only look compares no branches');
});

test('tracker status, new sprint board, finished fetch', () => {
  const ev = diff(snap(), snap({ tracker: { 'DEMO-1': 'In Review', 'DEMO-2': 'To Do' } }));
  assert.deepEqual(ev.map(e => [e.kind, e.key, e.text]), [['ticket.status', 'DEMO-1', 'Jira status: In Progress → In Review']]);
  assert.deepEqual(diff(snap(), snap({ tracker: { 'DEMO-1': 'Resolved' }, trackerCategory: { 'DEMO-1': 'done' } }))[0].data, { category: 'done' });
  assert.deepEqual(kinds(snap(), snap({ sprints: [58, 57] })), ['sprint.ready']);
  const fetch = (o = {}) => snap({ fetch: { finishedAt: 2, total: 3, failed: [], auto: false, ...o } });
  assert.deepEqual(diff(snap(), fetch()).map(e => e.text), ['Fetched 3/3 repos']);
  assert.deepEqual(kinds(snap(), fetch({ auto: true })), [], 'a background fetch that worked is not news');
  assert.deepEqual(diff(snap(), fetch({ auto: true, failed: ['api'] })).map(e => [e.kind, e.text]), [['fetch.failed', 'Fetched 2/3 repos (failed: api)']]);
  assert.deepEqual(kinds(fetch(), fetch()), []);
});

test('a different sprint is a new baseline for sessions, branches and tracker', () => {
  const after = snap({ n: 58, sprints: [58, 57], tracker: { 'DEMO-1': 'Done' }, sessions: { a: { key: 'DEMO-1', title: 'x', state: 'waiting' } } });
  assert.deepEqual(kinds(snap(), after), ['sprint.ready']);
});
