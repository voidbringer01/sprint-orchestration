// Repo state from git: the repos of REPOS.md (plus clones found in the repos root), scanned and cached, and each
// ticket's branches in them. Scans refresh in the background; changed('git') tells open pages.
import { existsSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parseReposMd } from '../parse.mjs';
import { scanRepo, repoState, ticketBranches, normPath, clearGitCache, dirtyCount, fetchAll, worktreePlan } from '../git.mjs';
import { knownRepos } from '../repos.mjs';
import { keyNum, branchConfig } from '../project.mjs';

export function createRepoState({ hq, root, worktreeRoot, cacheMs, changed, httpError }) {
  const read = p => readFileSync(p, 'utf8');
  let fetchJob = null, fetching = null;
  const reset = () => { scanCache = { at: 0, map: null, dirty: new Map() }; };

  /** REPOS.md rows resolved into ROOT, plus repos found in ROOT that REPOS.md does not list. */
  const repoList = () => knownRepos(parseReposMd(existsSync(join(hq, 'REPOS.md')) ? read(join(hq, 'REPOS.md')) : ''), root(), hq);

  let scanCache = { at: 0, map: null, dirty: new Map() };

  let rescanning = null;
  /** Stale scans keep answering while fresh ones run; open pages repaint when they land ('git' event). */
  function rescanInBackground() {
    const prev = scanCache, next = { at: Date.now(), map: new Map(), dirty: new Map() };
    clearGitCache(); // before the states below are worked out, so they see the new first-parent history
    for (const [k, { repo }] of prev.map) next.map.set(k, { repo, scan: scanRepo(repo.path, repo.base) });
    // Work out the ticket states the old scan had before swapping, so the repaint after it doesn't start dozens of git processes.
    const warm = async (k, { scan }) => {
      const [fresh, old] = await Promise.all([scan, prev.map.get(k).scan]);
      await Promise.all([...(old.states?.keys() ?? [])].map(id => {
        const [key, branch] = id.split('|');
        return repoState(fresh, key, branch || undefined).catch(() => null);
      }));
    };
    rescanning = Promise.all([...next.map].map(([k, e]) => warm(k, e)))
      .then(() => { if (scanCache === prev) { scanCache = next; changed('git', 0); } })
      .finally(() => { rescanning = null; });
  }

  async function scans(extraRepos = []) {
    if (!scanCache.map) {
      clearGitCache();
      scanCache = { at: Date.now(), map: new Map(), dirty: new Map() };
    } else if (Date.now() - scanCache.at > cacheMs && !rescanning) rescanInBackground();
    const known = repoList();
    for (const r of [...known, ...extraRepos.filter(r => r.path)]) {
      const k = normPath(r.path);
      if (!scanCache.map.has(k)) scanCache.map.set(k, { repo: r, scan: scanRepo(r.path, r.base) });
    }
    return { known, map: scanCache.map };
  }

  const dirty = path => {
    const k = normPath(path);
    if (!scanCache.dirty.has(k)) scanCache.dirty.set(k, dirtyCount(path));
    return scanCache.dirty.get(k);
  };

  /** Plan repos (with path) + any known repo that has a <PROJECT>-<key> branch but is not in the plan. */
  async function ticketRepos(ticket) {
    const key = keyNum(ticket.key);
    const planRepos = (ticket.plan?.repos ?? []).filter(r => r.path);
    const { map } = await scans(planRepos);
    const out = [];
    const seen = new Set(); // git common dirs (unreadable repos fall back to their path)
    const id = (k, s) => s.commonDir ?? k;
    for (const r of planRepos) {
      const k = normPath(r.path);
      const s = await map.get(k).scan;
      if (seen.has(id(k, s))) continue;
      seen.add(id(k, s));
      out.push({ name: r.name, path: r.path, note: r.note, planned: true, scan: s });
    }
    for (const [k, { repo, scan }] of map) {
      const s = await scan;
      if (seen.has(id(k, s)) || !ticketBranches(s, key).length) continue;
      seen.add(id(k, s));
      out.push({ name: repo.label, path: repo.path, planned: false, scan: s });
    }
    return Promise.all(out.map(async r => ({ ...r, state: await repoState(r.scan, key, ticket.plan?.branch) })));
  }

  async function worktreeFor(t, repoIdx) {
    const r = (await ticketRepos(t))[Number(repoIdx)];
    if (!r?.path) throw httpError(400, 'Unknown repo.');
    try {
      const plan = worktreePlan(r.scan, {
        root: worktreeRoot(), key: keyNum(t.key), repoFolder: basename(r.path),
        branch: t.plan?.branch ?? `${branchConfig().featurePrefix}${t.key}`,
      });
      return { r, plan };
    } catch (e) { throw httpError(409, e.message); }
  }

  /** `git fetch --all --prune` once per repository in REPOS.md; open pages hear 'fetch' (started) and 'git' (done;
   *  not when an automatic one had nothing to report). */
  async function startFetch(auto) {
    const { known, map } = await scans();
    const paths = [];
    const seen = new Set();
    for (const r of known) {
      const s = await map.get(normPath(r.path)).scan;
      if (s.error || seen.has(s.commonDir)) continue; // one fetch per repository, not per clone/worktree
      seen.add(s.commonDir);
      paths.push(r.path);
    }
    const job = fetchJob = { startedAt: Date.now(), total: paths.length, done: 0, updated: 0, failed: [], finishedAt: null, auto };
    changed('fetch', 0);
    fetching = fetchAll(paths, (p, err, updated) => { job.done++; if (updated) job.updated++; if (err) job.failed.push({ repo: basename(p), error: err }); })
      .finally(() => {
        job.finishedAt = Date.now();
        if (auto && !job.updated && !job.failed.length) return;
        reset();
        changed('git', 0);
      });
    return job;
  }

  /** The scheduled fetch; waits for a running one instead of starting a second. Fails only when no repo could be fetched. */
  async function autoFetch() {
    if (!fetchJob || fetchJob.finishedAt) await startFetch(true);
    const job = fetchJob;
    await fetching;
    if (job.total && job.failed.length === job.total) throw new Error(`No repo could be fetched. ${job.failed[0].repo}: ${job.failed[0].error}`);
  }

  return { repoList, scans, dirty, ticketRepos, worktreeFor, startFetch, autoFetch, reset,
    scanAt: () => scanCache.at, scanSize: () => scanCache.map?.size, fetchJob: () => fetchJob };
}
