import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { createRunSubjects } from '../lib/services/run-subjects.mjs';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));
const t = { key: 'DEMO-1', title: 'Export', plan: { status: 'in progress' } };

function setup() {
  const now = { localSha: 'abc1234def', dirty: 0, behind: 0, checkedBranch: 'feature/DEMO-1' };
  const repos = [{ name: 'api', path: 'C:\\code\\api-service', state: { branch: 'feature/DEMO-1', stage: 'pushed', worktree: tmpdir() } }];
  const build = { job: 'api', last: { sha: now.localSha, number: 42, workflow: 7, state: 'FAILURE', url: 'ci/42' }, failure: { errors: ['ERROR boom'] } };
  const thread = { id: 1, text: 'Ana: Rename this', pr: { id: 7, url: 'pr/7', source: 'feature/DEMO-1', commit: now.localSha } };
  const answer = { ok: true, repo: 'api', branch: 'feature/DEMO-1', commit: now.localSha };
  const history = [{ ...answer, id: 'why', kind: 'triage', job: 'api', workflow: 7, build: 42, failedSha: now.localSha, url: 'ci/42', result: 'A typo' },
    { ...answer, id: 'how', kind: 'suggest', folder: 'api-service', pr: 7, comment: 1, url: 'pr/7', result: 'Rename it.\nReply: Done, thanks.\nNot checked: tests' }];
  const { subjectOf } = createRunSubjects({ list: () => history, implementPreset: async () => 'Use the plan', ticketRepos: async () => repos, ciDetail: async () => build,
    ci: () => ({ name: 'Acme CI', isFailed: s => s === 'FAILURE' }), reviewThread: async () => thread, worktreeNow: async () => ({ ...now }), hasCommit: async () => true, httpError });
  return { now, repos, build, thread, history, subjectOf };
}

test('a subject needs a known kind and a worktree that is there', async () => {
  const { repos, subjectOf } = setup();
  for (const kind of [undefined, 'toString', 'research']) await refused(subjectOf(t, { kind, repo: 0 }), 400, /kind must be one of/);
  await refused(subjectOf(t, { kind: 'review', repo: 5 }), 400, /Unknown repo/);
  repos[0].state.worktree = null;
  await refused(subjectOf(t, { kind: 'review', repo: 0 }), 409, /has no worktree/);
  repos[0].state.worktree = 'Z:\\gone\\DEMO-1';
  await refused(subjectOf(t, { kind: 'review', repo: 0 }), 409, /is gone/);
});

test('a repair is about the same failed build and commit as the answer it follows', async () => {
  const fix = { kind: 'fixbuild', from: 'why' };
  const ready = await setup().subjectOf(t, fix);
  assert.deepEqual([ready.about, ready.job, ready.build, ready.failedSha], ['Fix api Acme CI #42', 'api', 42, 'abc1234def']);
  assert.match(ready.promptWith(), /ERROR boom[\s\S]*A typo/);
  for (const change of [{ job: 'other' }, { workflow: 8 }, { build: 41 }, { failedSha: 'old' }, { commit: 'old' }]) {
    const { history, subjectOf } = setup();
    Object.assign(history[0], change);
    await refused(subjectOf(t, fix), 409, /failed CI job or revision changed/);
  }
  const { history, subjectOf } = setup();
  history.push({ id: 'earlier', kind: 'fixbuild', repairOf: 'why', ok: false });
  await refused(subjectOf(t, fix), 409, /Already attempted/);
});

test('a rework is about the same open comment, and keeps only the reply for the reviewer', async () => {
  const rework = { kind: 'rework', from: 'how' };
  assert.equal((await setup().subjectOf(t, rework)).reply, 'Done, thanks.');
  const { thread, subjectOf } = setup();
  thread.id = 2;
  await refused(subjectOf(t, rework), 409, /pull request changed/);
});

test('every write kind needs a clean worktree on its own branch', async () => {
  for (const q of [{ kind: 'implement', repo: 0 }, { kind: 'fixbuild', from: 'why' }, { kind: 'rework', from: 'how' }]) {
    const { now, subjectOf } = setup();
    assert.ok(await subjectOf(t, q));
    now.dirty = 1;
    await refused(subjectOf(t, q), 409, /uncommitted/);
    Object.assign(now, { dirty: 0, checkedBranch: 'other' });
    await refused(subjectOf(t, q), 409, /branch changed/);
  }
});
