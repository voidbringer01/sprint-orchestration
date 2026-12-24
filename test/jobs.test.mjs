import test from 'node:test';
import assert from 'node:assert/strict';
import { jobRows } from '../lib/services/jobs.mjs';
import { byTicket, jobsHtml } from '../public/shell/jobs.js';

const none = { fetch: null, runs: [], sessions: [], tasks: [], builds: [], tickets: [{ key: 'DEMO-1' }] };
const run = (id, more) => ({ id, key: 'DEMO-1', agent: 'claude', kind: 'review', about: 'Review of api', url: null, startedAt: '2026-12-05T10:00:00Z', finishedAt: null, ...more });
const ended = { finishedAt: '2026-12-05T10:05:00Z' };

test('jobs: a run is running with what Stop needs, failed with its first error line, or done', () => {
  const rows = jobRows({ ...none, runs: [run('a'), run('b', { ...ended, about: 'Triage', ok: false, error: 'Boom\nstack' }), run('c', { ...ended, ok: true, key: 'DEMO-9' }), run('d', { key: 'standup', kind: 'standup' })] });
  assert.deepEqual(rows.map(r => [r.state, r.href]), [['running', '#/sprint/t/1/sessions'], ['failed', '#/sprint/t/1/sessions'], ['done', '#/agents'], ['running', '#/sprint/standup']]);
  assert.deepEqual(rows[0].run, { id: 'a', key: 'DEMO-1', kind: 'review', about: 'Review of api' });
  assert.equal(rows[1].run, undefined);
  assert.deepEqual(rows.map(r => r.key), ['DEMO-1', 'DEMO-1', 'DEMO-9', null]);
  assert.equal(rows[1].detail, 'Claude · Boom');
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
  assert.deepEqual(rows.map(r => [r.id, r.detail, r.href]), [['s1', 'Claude', '#/sprint/t/1/sessions'], ['s2', 'api · Claude', '#/agents/sessions']]);
});

test('jobs: a fetch names the repos that failed and leaves after an hour', () => {
  const now = Date.now(), fetch = { startedAt: now - 1000, finishedAt: now, done: 2, total: 2, failed: [{ repo: 'api', error: 'x' }] };
  assert.deepEqual(jobRows({ ...none, fetch }, now).map(r => [r.state, r.detail]), [['failed', 'Failed: api']]);
  assert.deepEqual(jobRows({ ...none, fetch }, now + 3600_000), []);
});

test('jobs: a task can be stopped while it runs, and yesterday is not shown', () => {
  const now = Date.now(), task = (id, more) => ({ id, task: 'test', key: 'DEMO-1', repo: 'api', state: 'running', started: now - 1000, ...more });
  const rows = jobRows({ ...none, tasks: [task('a'), task('b', { state: 'stopping' }), task('c', { state: 'failed', code: 1, ended: now }), task('d', { state: 'passed', code: 0, ended: now }),
    task('e', { state: 'passed', ended: now - 48 * 3600_000 })] }, now);
  assert.deepEqual(rows.map(r => [r.id, r.state, r.detail, !!r.task]), [['a', 'running', '', true], ['b', 'running', 'stopping', false],
    ['c', 'failed', 'failed · exit 1', false], ['d', 'done', 'passed', false]]);
  assert.equal(rows[0].href, '#/sprint/t/1/repos');
});

test('jobs: a build is queued, running, failed or done; an old result is not shown', () => {
  const now = Date.now(), at = new Date(now).toISOString();
  const b = (id, state, more) => ({ id, repo: 'api', key: 'DEMO-1', branch: 'feature/DEMO-1', build: state && { number: 7, state, at }, failed: state === 'FAILURE', ...more });
  const rows = jobRows({ ...none, builds: [b('a', null, { kind: 'deploy', branch: undefined }), b('b', 'RUNNING'), b('c', 'FAILURE'), b('d', 'SUCCESS'),
    b('e', 'FAILURE', { build: { number: 6, state: 'FAILURE', at: '2020-01-01T10:00:00Z' } })] }, now);
  assert.deepEqual(rows.map(r => [r.id, r.state, r.label, r.detail]), [['a', 'running', 'api deploy', 'queued'], ['b', 'running', 'api #7', 'feature/DEMO-1'],
    ['c', 'failed', 'api #7', 'feature/DEMO-1 · failure'], ['d', 'done', 'api #7', 'feature/DEMO-1']]);
});

test('jobs drawer: tickets with a failure first, then the busiest, no ticket last', () => {
  const j = (key, state) => ({ key, state });
  assert.deepEqual(byTicket([j(null, 'failed'), j('DEMO-3', 'done'), j('DEMO-1', 'running'), j('DEMO-2', 'running'), j('DEMO-2', 'running'), j('DEMO-3', 'failed')]).map(g => g.key), ['DEMO-3', 'DEMO-2', 'DEMO-1', '']);
});

test('jobs drawer: finished jobs stay folded unless opened, one kind can be shown, and a kind that is gone shows all', () => {
  const j = (id, more) => ({ id, key: 'DEMO-1', type: 'CI', label: id, detail: '', state: 'running', href: '#/sprint', at: null, ...more });
  const jobs = [j('<b>x'), j('old', { state: 'done' }), j('run', { type: 'Agent run', run: { id: 'run' } })];
  const html = jobsHtml(jobs);
  assert.ok(html.includes('&lt;b&gt;x') && !html.includes('<b>x'));
  assert.match(html, /<details data-ticket="DEMO-1" ><summary[^>]*>1 done today/);
  assert.match(jobsHtml(jobs, { open: new Set(['DEMO-1']) }), /<details data-ticket="DEMO-1" open>/);
  assert.equal(html.match(/data-act="job-stop"/g).length, 1);
  const ci = jobsHtml(jobs, { type: 'CI' });
  assert.ok(!ci.includes('job-stop') && ci.includes('data-type="CI" aria-pressed="true"'));
  assert.equal(jobsHtml(jobs, { type: 'Git' }), html);
});
