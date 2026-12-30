// Read-only git queries. Nothing here writes, fetches or switches branches.
import { execFileOff } from './offthread.mjs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { projectKey } from './project.mjs';
import { keyRegex } from './keys.mjs';

// Hundreds of parallel git processes thrash Windows; a small pool is faster overall.
// Fetches and searches get their own pools so a running "fetch all" or Ctrl+K search doesn't block page loads.
function pool(max, output = r => r.stdout) {
  let running = 0;
  const waiting = [];
  return async (cwd, args, opts = {}) => {
    if (running >= max) await new Promise(r => waiting.push(r));
    running++;
    try {
      return await execFileOff('git', ['-C', cwd, ...args], { maxBuffer: 64 << 20, windowsHide: true, ...opts })
        .then(output, err => { throw Object.assign(new Error((err.stderr || err.message).trim()), { stdout: err.stdout ?? '', code: err.code }); });
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}
export const git = pool(Number(process.env.HQ_GIT_PARALLEL ?? 8));
const gitFetch = pool(4, r => r.stderr);
export const gitGrep = pool(2);
// Never wait for a password prompt: a repo without stored credentials fails fast instead of hanging.
const NO_PROMPT = { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeout: 180_000 };

/** `git fetch --all --prune` in each path; onDone(path, error|null, updated) after each. git lists every ref it moved as "a -> b". */
export async function fetchAll(paths, onDone) {
  await Promise.all(paths.map(p => gitFetch(p, ['fetch', '--all', '--prune'], NO_PROMPT)
    .then(out => onDone(p, null, out.includes(' -> ')), e => onDone(p, e.message.split('\n').slice(-3).join(' '), false))));
}

/**
 * Plan for a ticket worktree (CLAUDE.md rule): `<root>/<PROJECT>-<key>-<repo folder>` on `branch`, new branches
 * cut from the repo's origin base. Returns { path, args } or throws with the reason it can't be done.
 */
export function worktreePlan(scan, { root, key, repoFolder, branch }) {
  if (scan.error) throw new Error(scan.error);
  const path = `${root.replace(/[\\/]+$/, '')}\\${projectKey()}-${key}-${repoFolder}`;
  if (existsSync(path)) throw new Error(`${path} already exists.`);
  const b = scan.branches.get(branch);
  const holder = scan.worktrees.get(branch);
  if (holder) throw new Error(`${branch} is already checked out in ${holder}.`);
  if (b?.local) return { path, args: ['worktree', 'add', path, branch] };
  if (b?.remote) return { path, args: ['worktree', 'add', '-b', branch, path, `origin/${branch}`] };
  if (!scan.baseRef) throw new Error('No origin base branch found — fetch first.');
  return { path, args: ['worktree', 'add', '-b', branch, path, scan.baseRef] };
}

export const normPath = p => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const readOr = (p, fallback = '') => { try { return readFileSync(p, 'utf8'); } catch { return fallback; } };

/**
 * `git worktree list --porcelain` rebuilt from the files git keeps (<repo>/.git/HEAD, .git/worktrees/<name>/{gitdir,HEAD}),
 * because every git process costs ~80 ms here. null when `path` is not a main checkout (its .git is not a folder), or keeps
 * its branches in a reftable: HEAD names no branch there.
 */
export function readWorktrees(path) {
  const gitDir = join(path, '.git');
  try { if (!statSync(gitDir).isDirectory() || existsSync(join(gitDir, 'reftable'))) return null; } catch { return null; }
  const entry = (wtPath, head, prunable) => {
    const ref = /^ref: refs\/heads\/(.+)$/.exec(head.trim())?.[1] ?? null;
    return `worktree ${wtPath}\n${ref ? `branch refs/heads/${ref}` : 'detached'}\n${prunable ? 'prunable\n' : ''}`;
  };
  const out = [entry(realpathSync.native(path).replace(/\\/g, '/'), readOr(join(gitDir, 'HEAD')), false)];
  let names = [];
  try { names = readdirSync(join(gitDir, 'worktrees')); } catch { /* no linked worktrees */ }
  for (const n of names) {
    const dotGit = readOr(join(gitDir, 'worktrees', n, 'gitdir')).trim();
    if (!dotGit) continue;
    out.push(entry(dirname(dotGit), readOr(join(gitDir, 'worktrees', n, 'HEAD')), !existsSync(dotGit)));
  }
  return out.join('\n');
}

/** remote.origin.url from <repo>/.git/config, without starting git. */
export const originUrl = configText =>
  /\[remote "origin"\][^[]*?\n\s*url\s*=\s*(\S+)/.exec(configText)?.[1].replace(/^"|"$/g, '').replace(/\\(["\\])/g, '$1') ?? null;

/** One pass over a repo: all branches, worktrees and the base ref. */
export async function scanRepo(path, base) {
  if (!existsSync(path)) return { path, error: 'path not found' };
  try {
    const fromFiles = readWorktrees(path);
    const [refsOut, wtOut, origin] = await Promise.all([
      git(path, ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(committerdate:iso-strict)%09%(subject)',
        'refs/heads', 'refs/remotes/origin']),
      fromFiles ?? git(path, ['worktree', 'list', '--porcelain']),
      fromFiles ? originUrl(readOr(join(path, '.git', 'config'))) : git(path, ['config', '--get', 'remote.origin.url']).then(s => s.trim(), () => null),
    ]);
    const branches = new Map(); // short name -> { local, remote, date, subject }
    for (const line of refsOut.split('\n').filter(Boolean)) {
      const [ref, sha, date, subject] = line.split('\t');
      const local = ref.startsWith('refs/heads/');
      const name = ref.replace(/^refs\/(heads|remotes\/origin)\//, '');
      if (name === 'HEAD') continue;
      const b = branches.get(name) ?? {};
      b[local ? 'local' : 'remote'] = sha;
      if (local || !b.date) Object.assign(b, { date, subject });
      branches.set(name, b);
    }
    const worktrees = new Map(); // branch -> worktree path
    const worktreeList = []; // [{ path, branch, detached, prunable }], main checkout first
    for (const line of wtOut.split('\n')) {
      if (line.startsWith('worktree ')) worktreeList.push({ path: line.slice(9), branch: null, detached: false, prunable: false });
      else if (line.startsWith('branch refs/heads/')) {
        worktreeList.at(-1).branch = line.slice(18);
        worktrees.set(line.slice(18), worktreeList.at(-1).path);
      } else if (line === 'detached') worktreeList.at(-1).detached = true;
      else if (line.startsWith('prunable')) worktreeList.at(-1).prunable = true;
    }
    const baseName = [base, 'develop', 'develop-1.0', 'master', 'main'].find(n => n && branches.get(n)?.remote);
    // commonDir: a 2nd clone that is really a worktree shares refs with its main repo — dedupe on it.
    // `worktree list` always starts with the main checkout, so its path identifies the repository.
    return { path, branches, worktrees, worktreeList, origin: origin || null, baseRef: baseName ? `origin/${baseName}` : null, commonDir: normPath(worktreeList[0]?.path ?? path) };
  } catch (e) {
    return { path, error: e.message };
  }
}

export function ticketBranches(scan, key) {
  if (!scan.branches) return [];
  const re = keyRegex(key);
  return [...scan.branches.keys()].filter(n => re.test(n));
}

const firstParentCache = new Map();

/** Stage of one ticket in one repo: planned | branch | commits | pushed | merged. */
export function repoState(scan, key, planBranch) {
  // Kept per scan: the board repaints often, and a fresh scan (rescan, fetch, worktree change) brings fresh states.
  const states = (scan.states ??= new Map()), k = `${key}|${planBranch ?? ''}`;
  if (!states.has(k)) states.set(k, computeRepoState(scan, key, planBranch));
  return states.get(k);
}

async function computeRepoState(scan, key, planBranch) {
  if (scan.error) return { stage: 'error', error: scan.error };
  const names = ticketBranches(scan, key);
  if (!names.length) return { stage: 'planned', baseRef: scan.baseRef };
  const branch = names.find(n => n === planBranch) ?? names.find(n => scan.branches.get(n).local) ?? names[0];
  const b = scan.branches.get(branch);
  const ref = b.local ? branch : `origin/${branch}`;
  const st = {
    branch, others: names.filter(n => n !== branch), ref, baseRef: scan.baseRef, origin: scan.origin, remoteSha: b.remote ?? null, localSha: b.local ?? null,
    hasLocal: !!b.local, hasRemote: !!b.remote, lastCommit: { date: b.date, subject: b.subject },
    worktree: b.local ? scan.worktrees.get(branch) ?? null : null,
  };
  if (!scan.baseRef) return { ...st, stage: 'branch', error: 'no origin base branch' };

  const [behind, ahead] = (await git(scan.path, ['rev-list', '--left-right', '--count', `${scan.baseRef}...${ref}`]))
    .trim().split(/\s+/).map(Number);
  Object.assign(st, { ahead, behind });
  if (b.local && b.remote && b.local !== b.remote)
    st.unpushed = Number((await git(scan.path, ['rev-list', '--count', `origin/${branch}..${branch}`])).trim());
  if (st.worktree && existsSync(st.worktree)) {
    const status = await git(st.worktree, ['status', '--porcelain']);
    st.dirty = status.split('\n').filter(Boolean).length;
  }

  if (ahead === 0) {
    // shortcut: a fast-forward or squash merge looks like "branch" / "pushed"; Bitbucket PR status (P3) fixes this.
    const fpKey = scan.path + scan.baseRef;
    if (!firstParentCache.has(fpKey))
      firstParentCache.set(fpKey, new Set((await git(scan.path, ['rev-list', '--first-parent', '-n', '5000', scan.baseRef])).split('\n')));
    st.stage = firstParentCache.get(fpKey).has(b.local ?? b.remote) ? 'branch' : 'merged';
  } else {
    st.stage = b.remote && !st.unpushed ? 'pushed' : 'commits';
  }
  return st;
}

/**
 * What "clean up" may do for a merged ticket branch, or why not. Pure: st = repoState(...).
 * Removes the worktree (git refuses itself if it has changes); deletes the local branch only when it is exactly
 * what origin has, so nothing exists only locally. root = the HQ worktree folder; mainPath = the repo's main
 * checkout; busy = an agent session is working inside the worktree.
 */
export function cleanupPlan(st, { root, mainPath, busy = false, exists = true }) {
  const base = { branch: st.branch ?? null, worktree: st.worktree ?? null };
  const no = reason => ({ ...base, ok: false, reason });
  if (st.stage !== 'merged') return no('not merged yet');
  if (!st.worktree) return no('no worktree');
  if (!exists) return no('worktree folder is missing — `git worktree prune` cleans that up');
  if (normPath(st.worktree) === normPath(mainPath ?? '')) return no('this is the main checkout');
  if (!normPath(st.worktree).startsWith(normPath(root) + '/')) return no(`outside the HQ worktree folder (${root})`);
  if (st.dirty) return no(`${st.dirty} uncommitted change${st.dirty > 1 ? 's' : ''} in the worktree`);
  if (busy) return no('an agent session is working in it');
  const deleteBranch = st.hasLocal && st.hasRemote && st.localSha === st.remoteSha;
  return {
    ...base, ok: true,
    steps: [['worktree', 'remove', st.worktree], ...(deleteBranch ? [['branch', '-D', st.branch]] : [])],
    keepBranch: deleteBranch ? null : st.hasRemote ? 'local branch has commits that are not on origin — kept' : 'branch was never pushed — kept',
  };
}

const lineCounts = new WeakMap();
/** Lines the ticket's commits add and remove against the base, or null; counted once per scan. */
export function linesOf(scan, st) {
  if (!st.ahead) return null;
  if (!lineCounts.has(st)) lineCounts.set(st, git(scan.path, ['diff', '--shortstat', `${scan.baseRef}...${st.ref}`]).then(out => ({
    add: Number(/(\d+) insertion/.exec(out)?.[1] ?? 0), del: Number(/(\d+) deletion/.exec(out)?.[1] ?? 0),
  }), () => null));
  return lineCounts.get(st);
}

/** A ticket worktree as it is now; repoState answers from the last scan, which can be minutes old. */
export async function worktreeNow({ worktree, branch }) {
  const [head, status, counts, current] = await Promise.all([
    git(worktree, ['rev-parse', 'HEAD']),
    git(worktree, ['status', '--porcelain']),
    git(worktree, ['rev-list', '--left-right', '--count', `origin/${branch}...HEAD`]).catch(() => '0 0'), // not on origin
    git(worktree, ['branch', '--show-current']),
  ]);
  const [behind, unpushed] = counts.trim().split(/\s+/).map(Number);
  return { checkedBranch: current.trim(), localSha: head.trim(), dirty: status.split('\n').filter(Boolean).length, behind, unpushed };
}

// Build a Git tree without touching the user's staging area or writing unreviewed blobs to their object store.
export async function repairTree(cwd, includePatch = false) {
  const objects = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])).trim();
  const temp = mkdtempSync(join(tmpdir(), 'hq-repair-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index'), GIT_OBJECT_DIRECTORY: temp, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
    await git(cwd, ['read-tree', 'HEAD'], { env });
    await git(cwd, ['add', '-A'], { env });
    if (includePatch) {
      const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames'];
      const files = (await git(cwd, [...diff, '--name-only', '-z', 'HEAD'], { env })).split('\0').filter(Boolean);
      const patch = await git(cwd, [...diff, '--full-index', '--src-prefix=a/', '--dst-prefix=b/', 'HEAD'], { env, maxBuffer: 512 * 1024 });
      return { files, patch };
    }
    return (await git(cwd, ['write-tree'], { env })).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Files that conflict when commits `a` and `b` are merged; [] when they merge cleanly. Needs git 2.38+. */
export async function mergeConflicts(path, a, b) {
  // --write-tree only adds loose objects nothing points to: no ref, index or worktree changes.
  try {
    await git(path, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b]);
    return [];
  } catch (e) {
    if (e.code !== 1) throw e;
    return e.stdout.split('\0').slice(1).filter(Boolean);
  }
}

/** Whether what is checked out at `path` contains `commit`; false also when this clone has never seen it. */
export const hasCommit = (path, commit) => git(path, ['merge-base', '--is-ancestor', commit, 'HEAD']).then(() => true, () => false);

export function clearGitCache() { firstParentCache.clear(); }

/** Number of changed/untracked files in a checkout (null if unreadable). */
export async function dirtyCount(path) {
  if (!existsSync(path)) return null;
  try { return (await git(path, ['status', '--porcelain'])).split('\n').filter(Boolean).length; } catch { return null; }
}

// Only plan material is ever committed by the app — never hq-app code, settings or anything else.
export const PLAN_PATHS = ['sprint-*', 'board', 'ref', 'templates', 'REPOS.md', 'CLAUDE.md', 'AGENTS.md'];

/** Changed plan files in the HQ repo: [{ code, file }]. */
export async function planChanges(hq) {
  const out = await git(hq, ['status', '--porcelain', '--untracked-files=all', '--', ...PLAN_PATHS]);
  return out.split('\n').filter(Boolean).map(l => ({ code: l.slice(0, 2).trim(), file: l.slice(3).replace(/^"|"$/g, '') }));
}

/** Commit exactly `files` (must equal the current plan changes) with `message`. Returns the new short hash. */
export async function commitPlans(hq, files, message) {
  const now = (await planChanges(hq)).map(c => c.file).sort();
  if (JSON.stringify(now) !== JSON.stringify([...files].sort()))
    throw Object.assign(new Error('Plan files changed meanwhile — reload and review again.'), { status: 409 });
  if (!now.length) throw Object.assign(new Error('Nothing to commit.'), { status: 400 });
  await git(hq, ['add', '--', ...now]);
  await git(hq, ['commit', '-m', message, '--', ...now]);
  return (await git(hq, ['rev-parse', '--short', 'HEAD'])).trim();
}

export async function lineTimes(repo, relPath) {
  const out = await git(repo, ['blame', '--line-porcelain', '--', relPath]);
  const rows = [];
  let at = 0;
  for (const l of out.split('\n')) {
    if (l.startsWith('author-time ')) at = Number(l.slice(12)) * 1000;
    else if (l.startsWith('\t')) rows.push({ at, text: l.slice(1) });
  }
  return rows;
}

/** Commits of one file in a repo, newest first, each with its patch. Uncommitted changes come first as `working`. */
export async function fileHistory(repo, relPath) {
  const [log, status, working] = await Promise.all([
    git(repo, ['log', '--follow', '--format=%x1e%h%x09%ad%x09%s', '--date=iso-strict', '-p', '--', relPath]),
    git(repo, ['status', '--porcelain', '--', relPath]),
    git(repo, ['diff', 'HEAD', '--', relPath]).catch(() => ''),
  ]);
  const commits = log.split('\x1e').filter(c => c.trim()).map(c => {
    const nl = c.indexOf('\n');
    const [hash, date, subject] = c.slice(0, nl).split('\t');
    return { hash, date, subject, patch: c.slice(nl + 1).trim() };
  });
  return { untracked: status.startsWith('??'), working: working.trim(), commits };
}

/** Subjects of commits on `ref` (not yet in `baseRef`) made since `sinceIso`, newest first. */
export async function commitsSince(path, ref, baseRef, sinceIso) {
  const out = await git(path, ['log', `--since=${sinceIso}`, '--format=%s', ref, ...(baseRef ? ['--not', baseRef] : [])]);
  return out.split('\n').filter(Boolean);
}

/** Committed content of several files as of `beforeIso`, in two git processes (null where a file did not exist then). */
export async function filesAt(repo, relPaths, beforeIso) {
  const sha = (await git(repo, ['rev-list', '-1', `--before=${beforeIso}`, 'HEAD']).catch(() => '')).trim();
  if (!sha || !relPaths.length) return relPaths.map(() => null);
  const { stdout } = await execFileOff('git', ['-C', repo, 'cat-file', '--batch'], { encoding: 'buffer', maxBuffer: 64 << 20, windowsHide: true },
    relPaths.map(p => `${sha}:${p}\n`).join(''));
  const out = Buffer.from(stdout.buffer, stdout.byteOffset, stdout.byteLength);
  let at = 0;
  return relPaths.map(() => {
    const nl = out.indexOf(0x0a, at), head = out.subarray(at, nl).toString('utf8');
    at = nl + 1;
    const size = / blob (\d+)$/.exec(head)?.[1];
    if (size == null) return null;
    const text = out.subarray(at, at + Number(size)).toString('utf8');
    at += Number(size) + 1;
    return text;
  });
}

const MAX_PATCH = 3 << 20;
const cap = s => s.length > MAX_PATCH ? s.slice(0, MAX_PATCH) + '\n… diff truncated …\n' : s;
const numstat = out => out.split('\n').filter(Boolean).map(l => {
  const [add, del, ...file] = l.split('\t');
  return { add, del, file: file.join('\t') };
});

/** Committed changes vs base, plus uncommitted changes in the branch's worktree. */
export const filesOf = async (path, commit) => (await git(path, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit])).split('\0').filter(Boolean);
export const changedBetween = async (path, from, to) => (await git(path, ['diff', '--name-only', '-z', '--no-renames', from, to, '--'])).split('\0').filter(Boolean);

export async function repoDiff(scan, st) {
  const out = {};
  if (st.ref && scan.baseRef) {
    const range = `${scan.baseRef}...${st.ref}`;
    const [ns, patch, log] = await Promise.all([
      git(scan.path, ['diff', '--numstat', range]),
      git(scan.path, ['diff', range]),
      git(scan.path, ['log', '--format=%h%x09%ad%x09%s', '--date=short', `${scan.baseRef}..${st.ref}`]),
    ]);
    out.committed = { files: numstat(ns), patch: cap(patch), log: log.split('\n').filter(Boolean) };
  }
  if (st.worktree && existsSync(st.worktree)) {
    const [ns, patch, status] = await Promise.all([
      git(st.worktree, ['diff', '--numstat', 'HEAD']),
      git(st.worktree, ['diff', 'HEAD']),
      git(st.worktree, ['status', '--porcelain']),
    ]);
    const untracked = status.split('\n').filter(l => l.startsWith('??')).map(l => l.slice(3));
    if (ns.trim() || untracked.length) out.working = { files: numstat(ns), patch: cap(patch), untracked };
  }
  return out;
}

/** `git log <args>` as [{ hash, date, subject }], newest first. */
export async function logEntries(path, args) {
  const out = await git(path, ['log', '--format=%h%x09%aI%x09%s', ...args]);
  return out.split('\n').filter(Boolean).map(l => {
    const [hash, date, ...subject] = l.split('\t');
    return { hash, date, subject: subject.join('\t') };
  });
}

/**
 * My commits on a ticket branch, authored in [from, to) (ISO times), oldest first: [{ hash, date, subject }]. Mine: the author is
 * git's user.email, as written in the commit (a .mailmap would rewrite it). After a merge into the base, the branch's commits are
 * the ones the merge brought in.
 */
export async function myCommits(path, st, from, to) {
  const email = (await git(path, ['config', 'user.email']).catch(() => '')).trim();
  if (!email || !st.ref || !st.baseRef) return [];
  const merge = st.stage === 'merged'
    ? (await git(path, ['rev-list', '--merges', '--first-parent', '--ancestry-path', `${st.ref}..${st.baseRef}`])).trim().split('\n').at(-1)
    : '';
  // --since filters by commit date, which a rebase moves; the author date is when the work was done.
  const all = await logEntries(path, [`--since=${from}`, '--no-merges', '--no-mailmap', '--fixed-strings', `--author=<${email}>`, st.ref, '--not', merge ? `${merge}^1` : st.baseRef]);
  const [start, end] = [Date.parse(from), Date.parse(to)];
  return all.filter(c => Date.parse(c.date) >= start && Date.parse(c.date) < end).reverse();
}

/** Pushes of `branch` from this clone (its worktrees included), from the reflog of origin/<branch>: [{ date, hash }]. */
export async function pushes(path, branch) {
  const out = await git(path, ['reflog', 'show', '--date=iso-strict', '--format=%gd%x09%gs%x09%h', `refs/remotes/origin/${branch}`]).catch(() => '');
  return out.split('\n').map(l => l.split('\t')).filter(([, what]) => what === 'update by push')
    .map(([ref, , hash]) => ({ date: /@\{(.+)\}$/.exec(ref)?.[1], hash })).filter(p => p.date);
}
