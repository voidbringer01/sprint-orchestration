import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreePlan, cleanupPlan, scanRepo, repoState, git, clearGitCache, readWorktrees, originUrl, normPath } from '../lib/git.mjs';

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
  assert.equal(why({}, { busy: true }), 'a Claude session is working in it');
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
