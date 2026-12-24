import test from 'node:test';
import assert from 'node:assert/strict';
import { jobRows } from '../lib/services/jobs.mjs';

const none = { fetch: null, runs: [], sessions: [], tickets: [{ key: 'DEMO-1' }] };
const run = (id, more) => ({ id, key: 'DEMO-1', agent: 'claude', kind: 'review', about: 'Review of api', url: null, startedAt: '2026-12-05T10:00:00Z', finishedAt: null, ...more });
const ended = { finishedAt: '2026-12-05T10:05:00Z' };

test('jobs: a run is running with what Stop needs, failed with its first error line, or done', () => {
  const rows = jobRows({ ...none, runs: [run('a'), run('b', { ...ended, about: 'Triage', ok: false, error: 'Boom\nstack' }), run('c', { ...ended, ok: true, key: 'DEMO-9' }), run('d', { key: 'standup', kind: 'standup' })] });
  assert.deepEqual(rows.map(r => [r.state, r.href]), [['running', '#/sprint/t/1/sessions'], ['failed', '#/sprint/t/1/sessions'], ['done', '#/agents'], ['running', '#/sprint/standup']]);
  assert.deepEqual(rows[0].run, { id: 'a', key: 'DEMO-1', kind: 'review', about: 'Review of api' });
  assert.equal(rows[1].run, undefined);
  assert.equal(rows[1].detail, 'DEMO-1 · Claude · Boom');
});

test('jobs: a failed run goes when the same work succeeded later, not before', () => {
  const failed = run('a', { ...ended, ok: false, error: 'x' });
  const ids = other => jobRows({ ...none, runs: [failed, run('b', { ...ended, ok: true, ...other })] }).map(r => r.id);
  assert.deepEqual(ids({ startedAt: '2026-12-05T11:00:00Z' }), ['b']);
  assert.deepEqual(ids({ startedAt: '2026-12-05T09:00:00Z' }), ['a', 'b']);
  assert.deepEqual(ids({ startedAt: '2026-12-05T11:00:00Z', comment: 7 }), ['a', 'b']);
});

test('jobs: only working sessions, with or without a ticket', () => {
  const session = (id, state, keys = []) => ({ id, state, agent: 'claude', title: id, cwd: 'C:/repos/api', keys });
  const rows = jobRows({ ...none, sessions: [session('s1', 'working', [{ key: 'DEMO-1', onBoard: true }]), session('s2', 'working'), session('s3', 'waiting'), session('s4', 'idle')] });
  assert.deepEqual(rows.map(r => [r.id, r.detail, r.href]), [['s1', 'DEMO-1 · Claude', '#/sprint/t/1/sessions'], ['s2', 'api · Claude', '#/agents/sessions']]);
});

test('jobs: a fetch names the repos that failed and leaves after an hour', () => {
  const now = Date.now(), fetch = { startedAt: now - 1000, finishedAt: now, done: 2, total: 2, failed: [{ repo: 'api', error: 'x' }] };
  assert.deepEqual(jobRows({ ...none, fetch }, now).map(r => [r.state, r.detail]), [['failed', 'Failed: api']]);
  assert.deepEqual(jobRows({ ...none, fetch }, now + 3600_000), []);
});
