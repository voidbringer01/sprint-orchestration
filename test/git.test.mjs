import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepoState } from '../lib/services/repos.mjs';
import { worktreePlan, cleanupPlan, scanRepo, repoState, worktreeNow, hasCommit, myCommits, git, clearGitCache, readWorktrees, originUrl, normPath, mergeConflicts } from '../lib/git.mjs';

const ROOT = 'C:\\nonexistent-hq-test\\_worktrees';
const scan = (branches = {}, worktrees = {}, baseRef = 'origin/develop') =>
  ({ branches: new Map(Object.entries(branches)), worktrees: new Map(Object.entries(worktrees)), baseRef });
const opts = { root: ROOT, key: '4122', repoFolder: 'payment-simulator', branch: 'feature/DEMO-4122' };
const PATH = `${ROOT}\\DEMO-4122-payment-simulator`;

test('new branch is cut from the origin base (CLAUDE.md rule)', () => {
  assert.deepEqual(worktreePlan(scan(), opts), { path: PATH, args: ['worktree', 'add', '-b', 'feature/DEMO-4122', PATH, 'origin/develop'] });
});

test('existing local branch is checked out as is; remote-only branch is tracked', () => {
  assert.deepEqual(worktreePlan(scan({ 'feature/DEMO-4122': { local: 'a', remote: 'a' } }), opts).args, ['worktree', 'add', PATH, 'feature/DEMO-4122']);
  assert.deepEqual(worktreePlan(scan({ 'feature/DEMO-4122': { remote: 'b' } }), opts).args,
    ['worktree', 'add', '-b', 'feature/DEMO-4122', PATH, 'origin/feature/DEMO-4122']);
});

test('refuses when the branch is checked out elsewhere, no base, or repo unreadable', () => {
  assert.throws(() => worktreePlan(scan({ 'feature/DEMO-4122': { local: 'a' } }, { 'feature/DEMO-4122': 'C:\\x' }), opts), /already checked out in C:\\x/);
  assert.throws(() => worktreePlan(scan({}, {}, null), opts), /No origin base branch/);
  assert.throws(() => worktreePlan({ error: 'path not found' }, opts), /path not found/);
});

test('cleanupPlan: only merged, clean worktrees under the HQ root; branch deleted only when identical to origin', () => {
  const st = { stage: 'merged', branch: 'feature/DEMO-4122', worktree: PATH, dirty: 0, hasLocal: true, hasRemote: true, localSha: 'a', remoteSha: 'a' };
  const o = { root: ROOT, mainPath: 'C:\\repo' };
  assert.deepEqual(cleanupPlan(st, o).steps, [['worktree', 'remove', PATH], ['branch', '-D', 'feature/DEMO-4122']]);
  const keep = cleanupPlan({ ...st, localSha: 'b' }, o);
  assert.deepEqual([keep.steps.length, keep.keepBranch], [1, 'local branch has commits that are not on origin — kept']);
  assert.match(cleanupPlan({ ...st, hasRemote: false }, o).keepBranch, /never pushed/);
  const why = (patch, extra = {}) => cleanupPlan({ ...st, ...patch }, { ...o, ...extra }).reason;
  assert.equal(why({ stage: 'pushed' }), 'not merged yet');
  assert.equal(why({ dirty: 2 }), '2 uncommitted changes in the worktree');
  assert.equal(why({}, { busy: true }), 'an agent session is working in it');
  assert.match(why({ worktree: 'C:\\elsewhere\\wt' }), /outside the HQ worktree folder/);
  assert.equal(why({ worktree: 'C:\\repo' }), 'this is the main checkout');
  assert.match(why({}, { exists: false }), /git worktree prune/);
});

test('cleanup on a real repo: merged branch → worktree removed, branch deleted; unpushed commit keeps the branch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-cleanup-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, stdio: 'pipe' }).toString();
  try {
    const origin = join(dir, 'origin.git'), repo = join(dir, 'repo'), root = join(dir, '_worktrees');
    const fullRoot = () => realpathSync.native(root); // tmpdir may be an 8.3 short path; git reports long ones
    g(dir, 'init', '-q', '--bare', '-b', 'develop', origin);
    g(dir, 'clone', '-q', origin, repo);
    writeFileSync(join(repo, 'a.txt'), '1');
    g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'base'); g(repo, 'push', '-q', 'origin', 'HEAD:develop');
    for (const [k, pushLast] of [['1', true], ['2', false]]) {
      const wt = join(root, `DEMO-${k}-repo`);
      g(repo, 'worktree', 'add', '-q', '-b', `feature/DEMO-${k}`, wt, 'origin/develop');
      writeFileSync(join(wt, `f${k}.txt`), k);
      g(wt, 'add', '.'); g(wt, 'commit', '-qm', `DEMO-${k}`); g(wt, 'push', '-q', '-u', 'origin', `feature/DEMO-${k}`);
      g(repo, 'fetch', '-q'); g(repo, 'merge', '-q', '--no-ff', '-m', 'merge', `origin/feature/DEMO-${k}`); g(repo, 'push', '-q', 'origin', 'HEAD:develop');
      if (!pushLast) { writeFileSync(join(wt, 'local.txt'), 'x'); g(wt, 'add', '.'); g(wt, 'commit', '-qm', 'local only'); }
    }
    g(repo, 'fetch', '-q');
    const entries = txt => txt.trim().split(/\n\s*\n|\n(?=worktree )/).map(b => b.split('\n').filter(l => /^(worktree|branch|detached|prunable)/.test(l))
      .map(l => (l.startsWith('worktree ') ? `worktree ${normPath(l.slice(9))}` : l)).join('|')).sort();
    assert.deepEqual(entries(readWorktrees(repo)), entries(g(repo, 'worktree', 'list', '--porcelain'))); // files git keeps = git's own answer
    assert.equal(originUrl(readFileSync(join(repo, '.git', 'config'), 'utf8')), g(repo, 'config', '--get', 'remote.origin.url').trim());
    clearGitCache();
    const scan = await scanRepo(repo, 'develop');
    for (const [k, branchGone] of [['1', true], ['2', false]]) {
      const st = await repoState(scan, k, `feature/DEMO-${k}`);
      if (k === '2') { assert.equal(st.stage, 'commits'); st.stage = 'merged'; } // git sees the extra commit; the server marks it merged from the merged PR
      const plan = cleanupPlan(st, { root: fullRoot(), mainPath: scan.worktreeList[0].path });
      assert.equal(plan.ok, true, plan.reason);
      for (const step of plan.steps) await git(repo, step);
      assert.equal(existsSync(join(root, `DEMO-${k}-repo`)), false);
      assert.equal(g(repo, 'branch', '--list', `feature/DEMO-${k}`).trim() === '', branchGone);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the worktree of a branch is found in a repo with the reftable format', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-reftable-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { stdio: 'pipe' });
  try { g(dir, 'init', '-q', '--ref-format=reftable', '-b', 'develop', 'repo'); } catch { return t.skip('this git has no reftable'); }
  g(join(dir, 'repo'), 'commit', '-q', '--allow-empty', '-m', 'base');
  g(join(dir, 'repo'), 'worktree', 'add', '-q', '-b', 'feature/DEMO-1', join(dir, 'wt'));
  const state = await repoState(await scanRepo(join(dir, 'repo'), 'develop'), '1', 'feature/DEMO-1');
  assert.equal(normPath(state.worktree), normPath(join(realpathSync.native(dir), 'wt')));
});

test('worktreeNow: what is checked out at this moment, against origin as last fetched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-now-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, stdio: 'pipe' }).toString().trim();
  const commit = (cwd, name) => { g(cwd, 'commit', '-q', '--allow-empty', '-m', name); return g(cwd, 'rev-parse', 'HEAD'); };
  try {
    const origin = join(dir, 'origin'), repo = join(dir, 'repo'), st = { worktree: repo, branch: 'feature/DEMO-1' };
    g(dir, 'init', '-q', '-b', 'feature/DEMO-1', origin);
    const base = commit(origin, 'base');
    g(dir, 'clone', '-q', origin, repo);
    assert.deepEqual(await worktreeNow(st), { checkedBranch: st.branch, localSha: base, dirty: 0, behind: 0, unpushed: 0 });

    const theirs = commit(origin, 'theirs');
    assert.equal(await hasCommit(repo, theirs.slice(0, 12)), false, 'not fetched yet');
    g(repo, 'fetch', '-q');
    const mine = commit(repo, 'mine');
    writeFileSync(join(repo, 'a.txt'), '1');
    assert.deepEqual(await worktreeNow(st), { checkedBranch: st.branch, localSha: mine, dirty: 1, behind: 1, unpushed: 1 });
    assert.deepEqual([await hasCommit(repo, theirs.slice(0, 12)), await hasCommit(repo, base.slice(0, 12))], [false, true]);
    assert.deepEqual(await worktreeNow({ ...st, branch: 'feature/DEMO-2' }), { checkedBranch: st.branch, localSha: mine, dirty: 1, behind: 0, unpushed: 0 }, 'a branch that is not on origin');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('scheduled fetch: pages hear about moved refs and failures, not about nothing new; it fails only when every repo does', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq-fetch-')));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, stdio: 'pipe' }).toString();
  try {
    const hq = join(dir, 'hq'), root = join(dir, 'repos');
    g(dir, 'init', '-q', hq);
    for (const name of ['api', 'web']) {
      g(dir, 'init', '-q', '-b', 'develop', join(dir, `${name}-origin`));
      g(join(dir, `${name}-origin`), 'commit', '-q', '--allow-empty', '-m', 'base');
      g(dir, 'clone', '-q', join(dir, `${name}-origin`), join(root, name));
    }
    const heard = [];
    const repos = createRepoState({ hq, root: () => root, worktreeRoot: () => join(dir, '_worktrees'), cacheMs: 90_000, changed: kind => heard.push(kind), httpError: () => new Error() });
    const fetched = async run => { heard.length = 0; await run(); const j = repos.fetchJob(); return [heard.join(), j.done, j.updated, j.failed.length]; };

    assert.deepEqual(await fetched(repos.autoFetch), ['fetch', 2, 0, 0], 'nothing new');
    g(join(dir, 'api-origin'), 'branch', 'feature/DEMO-1');
    assert.deepEqual(await fetched(repos.autoFetch), ['fetch,git', 2, 1, 0], 'a new branch');
    g(join(dir, 'api-origin'), 'branch', '-D', 'feature/DEMO-1');
    assert.deepEqual(await fetched(repos.autoFetch), ['fetch,git', 2, 1, 0], 'a branch that is gone');
    assert.deepEqual(await fetched(async () => { const started = await repos.startFetch(false); await repos.autoFetch(); assert.equal(repos.fetchJob(), started); }),
      ['fetch,git', 2, 0, 0], 'your own fetch always answers, and a scheduled one joins it');

    rmSync(join(dir, 'api-origin'), { recursive: true, force: true });
    assert.deepEqual(await fetched(repos.autoFetch), ['fetch,git', 2, 0, 1], 'one broken repo is reported, not a failed run');
    rmSync(join(dir, 'web-origin'), { recursive: true, force: true });
    await assert.rejects(repos.autoFetch(), /No repo could be fetched\. (api|web): /);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('branch conflicts: pairs of unmerged ticket branches per repo, the files they clash in, kept until a branch moves', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq-conflicts-')));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
  const g = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, stdio: 'pipe' }).toString();
  const repo = join(dir, 'repos', 'api');
  const branch = (k, file, text) => {
    g(repo, 'checkout', '-q', '-B', `feature/DEMO-${k}`, 'develop');
    writeFileSync(join(repo, file), text);
    g(repo, 'add', '.'); g(repo, 'commit', '-qm', `DEMO-${k}`);
  };
  try {
    g(dir, 'init', '-q', '-b', 'develop', join(dir, 'origin'));
    g(join(dir, 'origin'), 'commit', '-q', '--allow-empty', '-m', 'base');
    g(dir, 'clone', '-q', join(dir, 'origin'), repo);
    branch(1, 'a.txt', 'one\n');
    branch(2, 'a.txt', 'two\n');
    branch(3, 'b.txt', 'three\n');
    g(repo, 'checkout', '-q', 'develop');
    assert.deepEqual(await mergeConflicts(repo, 'feature/DEMO-1', 'feature/DEMO-3'), []);

    const repos = createRepoState({ hq: join(dir, 'hq'), root: () => join(dir, 'repos'), worktreeRoot: () => join(dir, '_worktrees'), cacheMs: 90_000, changed: () => {}, httpError: () => new Error() });
    const tickets = [1, 2, 3, 4].map(k => ({ key: `DEMO-${k}`, plan: { repos: [{ name: 'api', path: repo }] } }));
    assert.equal(await repos.lastConflicts(), null, 'not checked yet');
    const { pairs } = await repos.branchConflicts(tickets);
    assert.deepEqual(pairs.map(p => [p.a.key, p.b.key, p.files]),
      [['DEMO-1', 'DEMO-2', ['a.txt']], ['DEMO-1', 'DEMO-3', []], ['DEMO-2', 'DEMO-3', []]], 'DEMO-4 has no branch');
    const hint = async k => (await repos.ticketRepos(tickets[k - 1]))[0].conflicts;
    assert.deepEqual(await hint(2), [{ key: 'DEMO-1', branch: 'feature/DEMO-1', files: ['a.txt'] }]);
    assert.deepEqual(await hint(3), []);

    branch(1, 'a.txt', 'two\n');
    g(repo, 'checkout', '-q', 'develop');
    repos.reset();
    assert.deepEqual(await hint(2), [], 'DEMO-1 moved: the old answer no longer holds');
    assert.deepEqual((await repos.lastConflicts()).pairs.map(p => [p.a.key, p.b.key]), [['DEMO-2', 'DEMO-3']]);
    assert.deepEqual((await repos.branchConflicts(tickets)).pairs.map(p => p.files.length), [0, 0, 0]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('myCommits: mine by author date, also after the branch was merged; others and rebased old work left out', async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq-mine-')));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.com', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.com',
    GIT_AUTHOR_DATE: '2026-12-11T18:00:00Z', GIT_COMMITTER_DATE: '2026-12-11T18:00:00Z' };
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { env, stdio: 'pipe' });
  const c = (msg, at, who = 'Ada <ada@example.com>', committed = at) => execFileSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', msg, `--author=${who}`],
    { env: { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: committed }, stdio: 'pipe' });
  try {
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 'ada@example.com');
    c('base', '2026-12-01T09:00:00Z');
    c('my own commit on main', '2026-12-11T08:00:00Z');
    g('checkout', '-q', '-b', 'feature/DEMO-1');
    c('DEMO-1 first', '2026-12-11T09:30:00Z');
    c('by someone else', '2026-12-11T10:00:00Z', 'Grace <grace@example.com>');
    c('a near miss', '2026-12-11T10:05:00Z', 'Not Ada <notada@example.com>');
    c('rebased today, written before', '2026-12-09T15:00:00Z', undefined, '2026-12-11T10:10:00Z');
    c('DEMO-1 the next day', '2026-12-12T00:30:00Z');
    g('checkout', '-q', 'main');
    c('main moved', '2026-12-11T11:00:00Z', 'Grace <grace@example.com>');
    g('checkout', '-q', 'feature/DEMO-1');
    g('merge', '-q', '--no-ff', 'main', '-m', 'merge main');
    c('DEMO-1 second', '2026-12-11T14:00:00+01:00');
    const day = ['2026-12-11T00:00:00.000Z', '2026-12-12T00:00:00.000Z'];
    const subjects = async st => (await myCommits(dir, st, ...day)).map(x => x.subject);
    const st = { ref: 'feature/DEMO-1', baseRef: 'main', stage: 'pushed' };
    assert.deepEqual(await subjects(st), ['DEMO-1 first', 'DEMO-1 second']);
    g('checkout', '-q', 'main');
    g('merge', '-q', '--no-ff', 'feature/DEMO-1', '-m', 'merge DEMO-1');
    assert.deepEqual(await subjects({ ...st, stage: 'merged' }), ['DEMO-1 first', 'DEMO-1 second'], 'not the base commits the branch had merged');
    writeFileSync(join(dir, '.mailmap'), 'Ada <ada@acme.example> <ada@example.com>\n');
    g('add', '.mailmap');
    c('DEMO-1 with a mailmap', '2026-12-11T15:00:00Z');
    assert.deepEqual(await subjects({ ...st, ref: 'main', baseRef: 'feature/DEMO-1' }), ['DEMO-1 with a mailmap'], 'a .mailmap does not hide my commits');
    g('config', '--unset', 'user.email');
    assert.deepEqual(await subjects(st), [], 'without user.email nobody is me');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
