// One repo root (the instance's repos folder): every repo is <root>\<name>. REPOS.md and plans may still carry
// old paths (e.g. a moved root); those resolve to the same name under the root, and repos in the root that REPOS.md
// does not list are found anyway.
import { readdirSync, existsSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { normPath } from './git.mjs';

export const insideRoot = (p, root) => normPath(p ?? '').startsWith(normPath(root) + '/');

/** A path outside the root becomes <root>\<same folder name> when that exists; otherwise it is kept as is. */
export function resolveRepoPath(p, root) {
  if (!p || insideRoot(p, root)) return p;
  const candidate = join(root, basename(p.replace(/[\\/]+$/, '')));
  return existsSync(candidate) ? candidate : p;
}

/** Git repos directly in the root (a .git folder, not a worktree's .git file), minus `exclude` paths and _worktrees. */
export function discoverRepos(root, exclude = []) {
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const skip = new Set(exclude.map(normPath));
  return entries
    .filter(d => d.isDirectory() && !d.isSymbolicLink() && !d.name.startsWith('.') && !d.name.startsWith('_'))
    .map(d => join(root, d.name))
    .filter(p => !skip.has(normPath(p)) && (() => { try { return statSync(join(p, '.git')).isDirectory(); } catch { return false; } })())
    .map(p => ({ label: basename(p), path: p, base: null, discovered: true }));
}

/** REPOS.md rows (paths resolved into the root) + repos found in the root that REPOS.md does not list. */
export function knownRepos(listed, root, hqDir) {
  const rows = listed.map(r => ({ ...r, path: resolveRepoPath(r.path, root) }));
  const have = new Set(rows.map(r => normPath(r.path ?? '')));
  return [...rows, ...discoverRepos(root, [hqDir]).filter(r => !have.has(normPath(r.path)))];
}
