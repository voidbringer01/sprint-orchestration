// Bitbucket Cloud: links for a ticket branch (always), and its pull requests and build statuses (with a token).
// Jenkins multibranch pipelines report every build to the commit (bitbucketStatusNotify), so the commit's
// statuses carry the Jenkins result and the link to the run — no Jenkins access needed.

const API = 'https://api.bitbucket.org/2.0';
const TTL = 5 * 60_000; // Bitbucket allows ~1000 API calls/hour; Refresh clears this cache
const BUILD_ORDER = { FAILED: 0, STOPPED: 1, INPROGRESS: 2, SUCCESSFUL: 3 };
export const PR_DECISIONS = ['approve', 'request-changes', 'decline'];

/** "https://user@bitbucket.org/ws/repo.git" | "git@bitbucket.org:ws/repo.git" → { owner: ws, name: repo }, else null. */
export function bitbucketRepo(originUrl) {
  const m = /bitbucket\.org[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(originUrl ?? '');
  return m ? { owner: m[1], name: m[2] } : null;
}

/** Web links for a branch: its page (shows the PR and builds) and "create PR". */
export function branchLinks({ owner: ws, name: repo }, branch) {
  const base = `https://bitbucket.org/${ws}/${repo}`;
  return { branch: `${base}/branch/${branch.split('/').map(encodeURIComponent).join('/')}`, newPr: `${base}/pull-requests/new?source=${encodeURIComponent(branch)}&t=1` };
}

/**
 * A client for one account; the token is never sent anywhere but the Bitbucket API:
 * user (Atlassian account email) + token (API token) → Basic; token alone (repository / workspace access token) → Bearer.
 */
export function createBitbucket({ user, token, api = API } = {}) {
  const authHeader = !token ? null : user ? `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` : `Bearer ${token}`;
  const auth = () => authHeader;
  const cache = new Map(); // url -> { at, promise }

  /** For the Sync page: real requests (cache hits don't count), the last answer and the last error. */
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null, ttlMinutes: TTL / 60_000 };

  async function getJson(url, fresh = false) {
    const hit = cache.get(url);
    if (hit && !fresh && Date.now() - hit.at < TTL) return hit.promise;
    stats.requests++;
    const promise = fetch(url, { headers: { authorization: auth(), accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
      .then(async r => {
        stats.lastAt = Date.now();
        if (!r.ok) Object.assign(stats, { lastError: `HTTP ${r.status}`, lastErrorAt: Date.now() });
        const auth = r.status === 401 || r.status === 403;
        if (r.status === 401) throw Object.assign(new Error('Bitbucket 401 — token not accepted: needs an Atlassian API token *with scopes* (app Bitbucket) and BITBUCKET_USER = its account email'), { auth });
        if (r.status === 403) throw Object.assign(new Error('Bitbucket 403 — token lacks a scope: read:repository:bitbucket, read:pullrequest:bitbucket'), { auth });
        if (!r.ok) throw new Error(`Bitbucket ${r.status}`);
        return r.json();
      });
    // Past the TTL the last good answer is served while the new one loads, so a page never waits on Bitbucket for it; `fresh` waits.
    if (hit?.ok) {
      hit.at = Date.now();
      promise.then(() => { if (cache.get(url) === hit) cache.set(url, { at: Date.now(), promise, ok: true }); }, () => {});
      return fresh ? promise : hit.promise;
    }
    const entry = { at: Date.now(), promise };
    cache.set(url, entry);
    // A rejected token stays rejected: keep 401/403 like a result (Refresh retries). Retry anything else next time.
    promise.then(() => { entry.ok = true; }, e => { if (!e.auth) cache.delete(url); });
    return promise;
  }

  /**
   * PRs from `branch` (any state, newest first) and the build statuses of commit `sha` (worst first).
   * Returns null when no token is configured; { error } when Bitbucket refuses; buildsError when only some builds could be read.
   */
  async function branchStatus({ owner: ws, name: repo }, branch, sha, { fresh = false } = {}) {
    if (!auth()) return null;
    const base = `${api}/repositories/${ws}/${repo}`;
    const q = encodeURIComponent(`source.branch.name="${branch.replace(/"/g, '')}"`);
    // Review state needs participants (approved / changes_requested) on top of the default list fields.
    const fields = encodeURIComponent('+values.participants,+values.comment_count,+values.task_count');
    let buildsError;
    const buildsOf = url => getJson(url, fresh).catch(e => { buildsError = e.message; return { values: [] }; });
    try {
      const [prs, statuses] = await Promise.all([
        getJson(`${base}/pullrequests?q=${q}&state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED&sort=-updated_on&pagelen=10&fields=${fields}`, fresh),
        sha ? getJson(`${base}/commit/${sha}/statuses?pagelen=20`, fresh) : { values: [] },
      ]);
      // Builds can sit on the branch head, on the PR (Jenkins PR jobs), or — once merged — on the merge commit.
      const pr = prs.values?.[0];
      const [prStatuses, mergeStatuses, diffstat] = await Promise.all([
        pr ? buildsOf(`${base}/pullrequests/${pr.id}/statuses?pagelen=20`) : { values: [] },
        pr?.state === 'MERGED' && pr.merge_commit?.hash
          ? buildsOf(`${base}/commit/${pr.merge_commit.hash}/statuses?pagelen=20`) : { values: [] },
        // Merge conflicts only matter (and only show in the diffstat) while the PR is open.
        pr?.state === 'OPEN' ? getJson(`${base}/pullrequests/${pr.id}/diffstat?pagelen=100`, fresh).catch(() => null) : null,
      ]);
      const seen = new Set();
      const builds = [['branch', statuses], ['pr', prStatuses], ['merge', mergeStatuses]]
        .flatMap(([on, r]) => (r.values ?? []).map(s => ({ on, state: s.state, name: s.name, url: s.url, at: s.updated_on })))
        .filter(b => !seen.has(b.url ?? `${b.on}${b.name}`) && seen.add(b.url ?? `${b.on}${b.name}`))
        .sort((a, b) => (BUILD_ORDER[a.state] ?? 9) - (BUILD_ORDER[b.state] ?? 9));
      const conflicts = (diffstat?.values ?? []).filter(d => /conflict/i.test(d.status ?? '')).length;
      return {
        prs: (prs.values ?? []).map((p, i) => {
          const people = p.participants ?? [];
          return {
            id: p.id, title: p.title, state: p.state, url: p.links?.html?.href, created: p.created_on ?? null,
            approvals: people.filter(x => x.approved || x.state === 'approved').map(x => x.user?.display_name ?? '?'),
            changesRequested: people.filter(x => x.state === 'changes_requested').map(x => x.user?.display_name ?? '?'),
            reviewers: people.filter(x => x.role === 'REVIEWER').map(x => x.user?.display_name ?? '?'),
            comments: p.comment_count ?? 0, tasks: p.task_count ?? 0,
            conflicts: i === 0 ? conflicts : 0,
          };
        }),
        builds,
        ...(buildsError ? { buildsError } : {}),
      };
    } catch (e) {
      return { error: e.message };
    }
  }

  /**
   * Review comments of a PR that still need an answer: not deleted, not resolved. Oldest first, with the file and
   * line for inline comments. null without a token.
   */
  async function prComments({ owner: ws, name: repo }, id) {
    if (!auth()) return null;
    const r = await getJson(`${api}/repositories/${ws}/${repo}/pullrequests/${id}/comments?pagelen=100&sort=created_on`);
    return (r.values ?? []).filter(c => !c.deleted && !c.resolution).map(c => ({
      id: c.id, author: c.user?.display_name ?? '?', text: String(c.content?.raw ?? '').trim(),
      path: c.inline?.path ?? null, line: c.inline?.to ?? c.inline?.from ?? null, reply: !!c.parent, at: c.created_on,
    })).filter(c => c.text);
  }

  /** The token's own Bitbucket user ({ uuid, name }), or null — needs the read:user:bitbucket scope. */
  const me = () => (auth() ? getJson(`${api}/user`).then(u => ({ uuid: u.uuid, name: u.display_name }), () => null) : null);

  /** Open PRs of a repo: author, reviewers with their state, branches, head commit. null without a token. */
  async function openPrs({ owner: ws, name: repo }, { fresh = false } = {}) {
    if (!auth()) return null;
    const fields = encodeURIComponent('+values.participants,+values.reviewers,+values.comment_count');
    const r = await getJson(`${api}/repositories/${ws}/${repo}/pullrequests?state=OPEN&pagelen=50&fields=${fields}`, fresh);
    return (r.values ?? []).map(p => {
      const acted = new Map((p.participants ?? []).map(x => [x.user?.uuid, x.state ?? (x.approved ? 'approved' : null)]));
      return {
        id: p.id, title: p.title, url: p.links?.html?.href, author: { name: p.author?.display_name ?? '?', uuid: p.author?.uuid ?? null, nick: p.author?.nickname ?? null },
        source: p.source?.branch?.name ?? null, destination: p.destination?.branch?.name ?? null, commit: p.source?.commit?.hash ?? null,
        created: p.created_on, updated: p.updated_on, comments: p.comment_count ?? 0,
        reviewers: (p.reviewers ?? []).map(u => ({ name: u.display_name ?? '?', uuid: u.uuid ?? null, nick: u.nickname ?? null, state: acted.get(u.uuid) ?? null })),
      };
    });
  }

  /** What happened on a PR (last 50 events), oldest first: updated, approved, changes requested, commented, merged / declined. */
  async function prActivity({ owner: ws, name: repo }, id) {
    if (!auth()) return [];
    const r = await getJson(`${api}/repositories/${ws}/${repo}/pullrequests/${id}/activity?pagelen=50`);
    const out = (r.values ?? []).map(a =>
      a.approval ? { at: a.approval.date, what: 'approved', who: a.approval.user?.display_name }
      : a.changes_requested ? { at: a.changes_requested.date, what: 'changes requested', who: a.changes_requested.user?.display_name }
      : a.comment ? { at: a.comment.created_on, what: 'commented', who: a.comment.user?.display_name, text: String(a.comment.content?.raw ?? '').replace(/\s+/g, ' ').slice(0, 160) }
      : a.update ? { at: a.update.date, what: { MERGED: 'merged', DECLINED: 'declined', SUPERSEDED: 'superseded' }[a.update.state] ?? 'updated', who: a.update.author?.display_name }
      : null).filter(x => x?.at).sort((a, b) => a.at.localeCompare(b.at));
    return out;
  }

  /** Who the repo and its project add to new PRs. Bitbucket does that only for PRs opened on its own page, so createPr has to list them. */
  async function defaultReviewers({ owner: ws, name: repo }) {
    if (!auth()) return null;
    const out = [];
    for (let url = `${api}/repositories/${ws}/${repo}/effective-default-reviewers?pagelen=100`; url;) {
      const page = await getJson(url);
      out.push(...(page.values ?? []).map(v => ({ uuid: v.user?.uuid ?? null, name: v.user?.display_name ?? '?', nick: v.user?.nickname ?? null })));
      url = page.next;
    }
    return out;
  }

  /** POST to a repo's pull requests as the token's user (needs write:pullrequest:bitbucket). Its PRs are asked again next time, also without an answer: the write may have worked. */
  async function write({ owner: ws, name: repo }, path, body) {
    if (!auth()) throw new Error('No Bitbucket token.');
    const prs = `${api}/repositories/${ws}/${repo}/pullrequests`;
    try {
      const r = await fetch(prs + path, { method: 'POST', signal: AbortSignal.timeout(15_000), body: body && JSON.stringify(body),
        headers: { authorization: auth(), accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) } })
        .catch(cause => { throw new Error('Bitbucket did not answer, so it may or may not have made the change. Check the pull request before you try again.', { cause }); });
      if (r.status === 401 || r.status === 403) throw new Error(`Bitbucket ${r.status} — the token needs the write:pullrequest:bitbucket scope.`);
      if (!r.ok) throw new Error(`Bitbucket ${r.status}: ${(await r.json().catch(() => null))?.error?.message ?? 'refused'}`);
      return r;
    } finally {
      for (const url of cache.keys()) if (url.startsWith(prs)) cache.delete(url);
    }
  }

  /** Approve, request changes on, or decline a PR. */
  async function decidePr(repo, id, decision) {
    if (!PR_DECISIONS.includes(decision)) throw new Error(`Unknown decision ${decision}.`);
    await write(repo, `/${id}/${decision}`);
  }

  /** Opens a PR; reviewers are uuids. Bitbucket refuses the author as a reviewer. */
  async function createPr({ repo, from, to, title, description = '', reviewers = [] }) {
    if (!from || !to || !title?.trim()) throw new Error('A pull request needs a source branch, a target branch and a title.');
    const pr = await (await write(repo, '', { title, description, source: { branch: { name: from } }, destination: { branch: { name: to } },
      reviewers: reviewers.map(uuid => ({ uuid })) })).json();
    return { id: pr.id, url: pr.links?.html?.href };
  }

  /** Settings > Test. */
  async function check() {
    if (!auth()) return { ok: false, text: 'No token: enter one and save it first.' };
    const who = await me();
    if (who) return { ok: true, text: `Signed in as ${who.name}.` };
    const err = String(stats.lastError ?? '');
    if (/403/.test(err)) return { ok: true, text: 'Token accepted. It has no read:user scope, so "requested from me" falls back to guessing.' };
    return { ok: false, text: err ? `Bitbucket refused: ${err.slice(0, 200)}` : 'Bitbucket did not answer.' };
  }

  return { name: 'Bitbucket', configured: () => !!auth(), clearCache: () => cache.clear(), stats, check, repoOf: bitbucketRepo, branchLinks,
    branchStatus, openPrs, prComments, prActivity, me, decisions: PR_DECISIONS, decidePr,
    defaultReviewers, createPr };
}
