import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repairTree } from '../lib/git.mjs';
import { createCiRepairs } from '../lib/services/ci-repairs.mjs';

const root = mkdtempSync(join(tmpdir(), 'hq ci repairs '));
after(() => rmSync(root, { recursive: true, force: true }));
const httpError = (status, message) => Object.assign(new Error(message), { status });
const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));
const t = { key: 'DEMO-1' }, branch = 'feature/DEMO-1';

const template = join(root, 'template');
let failedSha, tree, sha;
before(async () => {
  mkdirSync(template);
  const git = (...args) => execFileSync('git', args, { cwd: template }).toString().trim();
  const commit = () => { git('-c', 'user.name=Demo', '-c', 'user.email=test@localhost', 'commit', '-q', '--allow-empty', '-m', 'change'); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', branch);
  failedSha = commit();
  writeFileSync(join(template, 'fix'), 'repair');
  tree = await repairTree(template);
  git('add', 'fix');
  sha = commit();
  git('update-ref', 'refs/remotes/origin/' + branch, sha);
});

function setup() {
  const cwd = mkdtempSync(join(root, 'repo-')), dir = cwd + '-runs';
  cpSync(template, cwd, { recursive: true });
  const file = join(dir, 'fix.json');
  mkdirSync(dir);
  writeFileSync(file, JSON.stringify({ id: 'fix', key: t.key, kind: 'fixbuild', ok: true, repo: 'api', branch, before: failedSha, job: 'api', url: 'ci/42', failedSha,
    repairTree: tree, build: 42, finishedAt: '2026-12-19T10:01:00Z' }));
  const onDisk = () => JSON.parse(readFileSync(file, 'utf8'));
  const now = { checkedBranch: branch, localSha: sha, dirty: 0 }, on = { runs: true, writes: true }, asked = [], expected = [], log = [];
  const builds = [{ number: 42, url: 'ci/42', state: 'FAILURE', sha: failedSha }];
  const provider = { branchJob: () => 'api', jobBuilds: async () => builds, isFailed: s => s === 'FAILURE',
    rerun: async (...args) => { asked.push({ args, requestedSha: onDisk().requestedSha, expected: expected.length }); } };
  const repairs = createCiRepairs({ dir, list: () => [onDisk()], saved: () => [onDisk()], runsOn: () => on.runs, writesOn: () => on.writes,
    ticketRepos: async () => [{ name: 'api', path: cwd, state: { branch, worktree: cwd, origin: 'origin-url' } }], ci: () => provider, worktreeNow: async () => ({ ...now }),
    hasCommit: async () => true, events: { append: async e => log.push(e) }, changed: () => {}, httpError, buildAsked: job => expected.push(job) });
  return { ...repairs, file, cwd, now, on, builds, provider, asked, expected, log, onDisk };
}

test('the request is on disk before CI is asked, and CI is asked once', async () => {
  const { recheck, asked, expected, onDisk } = setup();
  assert.deepEqual(await recheck(t, 'fix'), { candidate: sha });
  assert.deepEqual([asked.length, onDisk().requestedSha], [0, undefined], 'looking asks for nothing');
  assert.deepEqual(await recheck(t, 'fix', sha), { requested: sha });
  assert.deepEqual([asked[0].requestedSha, asked[0].expected, expected], [sha, 0, ['api']]);
  assert.deepEqual(asked[0].args.slice(1), [branch, 'origin-url', undefined]);
  assert.deepEqual(await recheck(t, 'fix', sha), { requested: sha });
  assert.equal(asked.length, 1);
});

test('a lost answer from CI never asks for a second build', async () => {
  const { recheck, provider, expected, onDisk } = setup();
  let calls = 0;
  provider.rerun = async () => { calls++; throw new Error('socket closed'); };
  await assert.rejects(recheck(t, 'fix', sha), /socket closed/);
  assert.deepEqual([onDisk().requestedSha, expected], [sha, []]);
  assert.deepEqual(await recheck(t, 'fix', sha), { requested: sha });
  assert.equal(calls, 1);
});

test('two confirmations at once ask for one build', async () => {
  const { recheck, asked } = setup();
  const results = await Promise.allSettled([recheck(t, 'fix', sha), recheck(t, 'fix', sha)]);
  assert.equal(asked.length, 1);
  assert.ok(results.some(r => r.status === 'fulfilled' && r.value.requested === sha));
});

test('CI is not asked for a commit that is not the pushed repair', async () => {
  const changes = {
    dirty: s => { s.now.dirty = 1; },
    'another branch': s => { s.now.checkedBranch = 'other'; },
    'no repair commit': s => { s.now.localSha = failedSha; },
    'edited after the repair': s => writeFileSync(s.file, JSON.stringify({ ...s.onDisk(), repairTree: 'other' })),
    'not pushed': s => execFileSync('git', ['update-ref', '-d', 'refs/remotes/origin/' + branch], { cwd: s.cwd }),
    'already built': s => s.builds.push({ number: 43, state: 'RUNNING', sha }),
    'a later build of an unknown commit': s => s.builds.push({ number: 43, state: 'RUNNING' }),
    'the failed build is gone': s => s.builds.splice(0),
    'no way to ask': s => { delete s.provider.rerun; },
  };
  await Promise.all(Object.entries(changes).map(async ([why, change]) => {
    const s = setup();
    change(s);
    assert.deepEqual([await s.recheck(t, 'fix', sha), s.asked.length, s.onDisk().requestedSha], [{}, 0, undefined], why);
  }));
  for (const change of [s => { s.on.runs = false; }, s => { s.on.writes = false; }, s => { s.provider.branchJob = () => 'other'; }]) {
    const s = setup();
    change(s);
    await refused(s.recheck(t, 'fix', sha), 409, /No eligible CI repair|CI job changed/);
  }
});

test('the first finished build of the repair gives the verdict, once', async () => {
  const s = setup();
  const later = { at: '2026-12-19T11:00:00Z', sha };
  s.builds.push({ number: 44, state: 'SUCCESS', ...later }, { number: 43, state: 'FAILURE', url: 'ci/43', ...later }, { number: 45, state: 'FAILURE', ...later, at: '2026-12-19T09:00:00Z' });
  const repos = [{ name: 'api', path: s.cwd, state: { branch, worktree: s.cwd } }];
  await s.verify(t.key, repos, [{ jenkins: { job: 'api', last: { number: 42 } } }]);
  assert.equal(s.onDisk().verdict, undefined, 'no later build, nothing to look at');
  assert.deepEqual(await s.recheck(t, 'fix'), { verdict: 'red', build: 43, sha });
  assert.equal((await s.recheck(t, 'fix')).verdict, 'red');
  assert.deepEqual(s.log.map(e => [e.kind, e.url]), [['claude.run.unverified', 'ci/43']]);
  assert.equal(s.asked.length, 0);
});
