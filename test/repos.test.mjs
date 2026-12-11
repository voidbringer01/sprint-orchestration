import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveRepoPath, discoverRepos, knownRepos, insideRoot } from '../lib/repos.mjs';

test('one repo root: old paths resolve into it, unlisted repos are found, worktrees/links/HQ are not repos', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hq-root-')));
  try {
    for (const n of ['billing', 'hub', 'hq-workspace']) mkdirSync(join(root, n, '.git'), { recursive: true });
    mkdirSync(join(root, '_worktrees', 'DEMO-1-billing'), { recursive: true });
    mkdirSync(join(root, 'wt-copy'));
    writeFileSync(join(root, 'wt-copy', '.git'), 'gitdir: elsewhere'); // a worktree, not a repo
    mkdirSync(join(root, 'notes'));                                     // no git at all

    assert.equal(resolveRepoPath('C:\\code\\demo-old\\billing', root), join(root, 'billing'));
    assert.equal(resolveRepoPath('C:\\code\\demo-old\\gone', root), 'C:\\code\\demo-old\\gone'); // nothing to map to
    assert.equal(resolveRepoPath(join(root, 'hub'), root), join(root, 'hub'));
    assert.ok(insideRoot(join(root, 'hub'), root) && !insideRoot('C:\\code\\demo-old\\billing', root));

    const hq = join(root, 'hq-workspace');
    assert.deepEqual(discoverRepos(root, [hq]).map(r => r.label), ['billing', 'hub']);
    const known = knownRepos([{ label: 'API', path: 'C:\\code\\demo-old\\billing', base: 'develop' }], root, hq);
    assert.deepEqual(known.map(r => [r.label, r.path, !!r.discovered]), [['API', join(root, 'billing'), false], ['hub', join(root, 'hub'), true]]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
