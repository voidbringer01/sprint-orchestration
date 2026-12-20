// Bitbucket Cloud: links for a ticket branch (always), and its pull requests and build statuses (with a token).
// Jenkins multibranch pipelines report every build to the commit (bitbucketStatusNotify), so the commit's
// statuses carry the Jenkins result and the link to the run — no Jenkins access needed.

const API = 'https://api.bitbucket.org/2.0';
const TTL = 5 * 60_000; // Bitbucket allows ~1000 API calls/hour; Refresh clears this cache
const MAX_DIFF = 3 << 20;
const TOO_LARGE = 'The diff is too large: look at it on Bitbucket.';
const BUILD_ORDER = { FAILED: 0, STOPPED: 1, INPROGRESS: 2, SUCCESSFUL: 3 };
export const PR_DECISIONS = ['approve', 'request-changes', 'decline'];
const STRATEGIES = { merge_commit: 'Merge commit', squash: 'Squash', fast_forward: 'Fast-forward', squash_fast_forward: 'Squash, fast-forward only',
  rebase_fast_forward: 'Rebase, fast-forward', rebase_merge: 'Rebase, merge commit' };
const CHECK_STATE = { PASSED: 'passed', FAILED: 'failed', PENDING: 'pending' };

/** One of Bitbucket's mergeability checks in words. Unknown kinds of branch restrictions show their own name and numbers. */
function checkText(c) {
  const passed = c.status === 'PASSED';
  if (c.type === 'pullrequest_state_check') return c.state === 'OPEN' && c.blocking ? 'Already being merged' : `The pull request is ${String(c.state ?? 'in an unknown state').toLowerCase()}`;
  if (c.type === 'current_user_permission_check') return passed ? 'You may merge into this branch' : 'You may not merge into this branch';
  if (c.type === 'git_mergeability_check') return passed ? 'No merge conflicts' : c.status === 'FAILED' ? 'Merge conflicts with the target branch' : 'Merge conflicts: not known';
  if (c.type === 'merge_queue_check') return c.queued ? 'Already in the merge queue' : c.blocking ? 'The merge queue takes no pull requests now' : 'Goes into the merge queue';
  const words = String(c.check?.name ?? c.check?.kind ?? c.type).replace(/_/g, ' ');
  const number = o => Object.values(o ?? {}).find(v => typeof v === 'number');
  const [needs, has] = [number(c.requirement), number(c.observed)];
  return words[0].toUpperCase() + words.slice(1) + (needs != null && has != null ? `: needs ${needs}, has ${has}` : c.message ? `: ${c.message}` : '');
}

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

  async function getCached(url, fresh, accept, read) {
    const hit = cache.get(url);
    if (hit && !fresh && Date.now() - hit.at < TTL) return hit.promise;
    stats.requests++;
    const promise = fetch(url, { headers: { authorization: auth(), accept }, signal: AbortSignal.timeout(15_000) })
      .then(async r => {
        stats.lastAt = Date.now();
        if (!r.ok) Object.assign(stats, { lastError: `HTTP ${r.status}`, lastErrorAt: Date.now() });
        const auth = r.status === 401 || r.status === 403;
        if (r.status === 401) throw Object.assign(new Error('Bitbucket 401 — token not accepted: needs an Atlassian API token *with scopes* (app Bitbucket) and BITBUCKET_USER = its account email'), { auth });
        if (r.status === 403) throw Object.assign(new Error('Bitbucket 403 — token lacks a scope: read:repository:bitbucket, read:pullrequest:bitbucket'), { auth });
        if (!r.ok) throw new Error(`Bitbucket ${r.status}`);
        return read(r);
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
  const getJson = (url, fresh = false) => getCached(url, fresh, 'application/json', r => r.json());

  async function insights({ owner, name }, commit) {
    if (!auth() || !/^[a-f0-9]{7,64}$/i.test(commit)) return null;
    const base = `${api}/repositories/${owner}/${name}/commit/${commit}/reports`;
    const reports = await getJson(base + '?pagelen=20');
    return Promise.all(reports.values.map(async report => {
      const id = report.uuid || report.external_id;
      const page = id ? await getJson(base + '/' + encodeURIComponent(id) + '/annotations?pagelen=5').catch(() => null) : null;
      return { title: report.title, result: report.result || 'UNKNOWN', count: page?.size ?? null,
        annotations: page?.values?.map(a => ({ file: a.path, line: a.line, text: a.summary, severity: a.severity })) ?? null };
    }));
  }

  async function allPages(url, fresh) {
    const out = [];
    while (url) {
      const page = await getJson(url, fresh);
      out.push(...(page.values ?? []));
      url = page.next;
    }
    return out;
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
      const status = {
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
      };
      if (buildsError) status.buildsError = buildsError;
      return status;
    } catch (e) {
      return { error: e.message };
    }
  }

  /**
   * Review comments of a PR that still need an answer: not deleted, not a draft, not in a resolved thread. Oldest first.
   * thread = the id of the thread's first comment; path, line and side (new | old file) say where the thread sits, also on
   * its replies. outdated = that line is in an older version than `commit`, the PR's head. url = its page. null without a token.
   * resolved: the comments of the resolved threads instead.
   */
  async function prComments({ owner: ws, name: repo }, id, { fresh = false, commit = null, resolved = false } = {}) {
    if (!auth()) return null;
    const all = await allPages(`${api}/repositories/${ws}/${repo}/pullrequests/${id}/comments?pagelen=100&sort=created_on`, fresh);
    const byId = new Map(all.map(c => [c.id, c]));
    const threadOf = c => (!c.parent ? c.id : byId.has(c.parent.id) ? threadOf(byId.get(c.parent.id)) : c.parent.id);
    // Bitbucket has no "outdated" field: a comment that still fits moves along to the new head, any other keeps the link to its old one.
    const headOf = c => /\/diff\/[^?]*:([0-9a-f]{7,40})/i.exec(c?.links?.code?.href ?? '')?.[1] ?? null;
    const isOld = head => !!commit && !!head && !commit.startsWith(head) && !head.startsWith(commit);
    return all.map(c => ({ c, thread: threadOf(c) }))
      .filter(({ c, thread }) => !c.deleted && !c.pending && !!(c.resolution || byId.get(thread)?.resolution) === resolved)
      .map(({ c, thread }) => {
        const anchor = c.inline ? c : byId.get(thread), { path = null, to, from } = anchor?.inline ?? {};
        return { id: c.id, thread, author: c.user?.display_name ?? '?', text: String(c.content?.raw ?? '').trim(),
          path, line: to ?? from ?? null, side: to != null ? 'new' : from != null ? 'old' : null,
          outdated: isOld(headOf(anchor)), reply: !!c.parent, at: c.created_on, url: c.links?.html?.href ?? null };
      }).filter(c => c.text);
  }

  /** What a PR changes, as a unified diff against the merge base. null without a token. */
  async function prDiff({ owner: ws, name: repo }, id, { fresh = false } = {}) {
    if (!auth()) return null;
    return getCached(`${api}/repositories/${ws}/${repo}/pullrequests/${id}/diff`, fresh, 'text/plain', async r => {
      const text = await r.text();
      if (text.length > MAX_DIFF) throw new Error(TOO_LARGE);
      return text;
    }).catch(e => { throw e.message === 'Bitbucket 555' ? new Error(TOO_LARGE) : e; }); // Bitbucket's own timeout while making a diff
  }

  /** The token's own Bitbucket user ({ uuid, name }), or null — needs the read:user:bitbucket scope. */
  const me = () => (auth() ? getJson(`${api}/user`).then(u => ({ uuid: u.uuid, name: u.display_name }), () => null) : null);

  /** Open PRs of a repo: author, reviewers with their state, branches, head commit. null without a token. */
  async function openPrs({ owner: ws, name: repo }, { fresh = false } = {}) {
    if (!auth()) return null;
    const fields = encodeURIComponent('+values.participants,+values.reviewers,+values.comment_count');
    const all = await allPages(`${api}/repositories/${ws}/${repo}/pullrequests?state=OPEN&pagelen=50&fields=${fields}`, fresh);
    return all.map(p => {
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
    return (await allPages(`${api}/repositories/${ws}/${repo}/effective-default-reviewers?pagelen=100`))
      .map(v => ({ uuid: v.user?.uuid ?? null, name: v.user?.display_name ?? '?', nick: v.user?.nickname ?? null }));
  }

  const NO_ANSWER = 'Bitbucket did not answer in time, so it may or may not have made the change. Check the pull request before you try again.';
  /** POST to a repo's pull requests as the token's user (needs write:pullrequest:bitbucket). Its PRs are asked again next time, also without an answer: the write may have worked. */
  async function write({ owner: ws, name: repo }, path, body, timeout = 15_000) {
    if (!auth()) throw new Error('No Bitbucket token.');
    const prs = `${api}/repositories/${ws}/${repo}/pullrequests`;
    try {
      const headers = { authorization: auth(), accept: 'application/json' };
      if (body) headers['content-type'] = 'application/json';
      const r = await fetch(prs + path, { method: 'POST', signal: AbortSignal.timeout(timeout), body: body && JSON.stringify(body), headers })
        .catch(cause => { throw new Error(NO_ANSWER, { cause }); });
      if (r.status === 555) throw new Error(NO_ANSWER); // Bitbucket's own timeout while merging
      if (r.status === 401 || r.status === 403) throw new Error(`Bitbucket ${r.status} — the token needs the write:pullrequest:bitbucket scope.`);
      if (!r.ok) throw new Error(`Bitbucket ${r.status}: ${(await r.json().catch(() => null))?.error?.message ?? (r.status === 409 ? 'a branch changed meanwhile' : 'refused')}`);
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

  /** Answers a review comment, as the token's user. */
  async function replyComment(repo, id, commentId, text) {
    if (!commentId || !text?.trim()) throw new Error('A reply needs a comment to answer and a text.');
    await write(repo, `/${id}/comments`, { content: { raw: text }, parent: { id: commentId } });
  }

  /** A new comment on the PR as a whole, as the token's user. */
  async function addComment(repo, id, text) {
    if (!text?.trim()) throw new Error('A comment needs a text.');
    await write(repo, `/${id}/comments`, { content: { raw: text } });
  }

  /** Opens a PR; reviewers are uuids. Bitbucket refuses the author as a reviewer. */
  async function createPr({ repo, from, to, title, description = '', reviewers = [] }) {
    if (!from || !to || !title?.trim()) throw new Error('A pull request needs a source branch, a target branch and a title.');
    const pr = await (await write(repo, '', { title, description, source: { branch: { name: from } }, destination: { branch: { name: to } },
      reviewers: reviewers.map(uuid => ({ uuid })) })).json();
    return { id: pr.id, url: pr.links?.html?.href };
  }

  /** The PR as it is now. version = its source commit and target: Bitbucket has no version of its own and takes none when merging. */
  async function prNow({ owner: ws, name: repo }, id) {
    const p = await getJson(`${api}/repositories/${ws}/${repo}/pullrequests/${id}?fields=${encodeURIComponent('+destination.branch.merge_strategies,+destination.branch.default_merge_strategy')}`, true);
    return { p, version: `${p.source?.commit?.hash} ${p.destination?.branch?.name}` };
  }

  /** What merging a PR needs: its version, the strategies its target allows (default first; none = Bitbucket did not say) and Bitbucket's merge checks. null without a token. */
  async function mergeState(repo, id) {
    if (!auth()) return null;
    const [{ p, version }, checks] = await Promise.all([prNow(repo, id),
      getJson(`${api}/repositories/${repo.owner}/${repo.name}/pullrequests/${id}/mergeability/checks`, true).then(r => (r.values ?? []).filter(c => c.blocking || c.status !== 'SKIPPED')
        .map(c => ({ text: checkText(c), state: CHECK_STATE[c.status] ?? 'unknown', blocking: !!c.blocking })),
      e => [{ text: `Could not read the merge checks: ${e.message}`, state: 'unknown', blocking: true }])]);
    const { merge_strategies: allowed = [], default_merge_strategy: first } = p.destination?.branch ?? {};
    return { version, state: p.state, title: p.title, url: p.links?.html?.href, source: p.source?.branch?.name, destination: p.destination?.branch?.name, commit: p.source?.commit?.hash ?? null,
      strategies: [...allowed].sort((a, b) => (b === first) - (a === first)).map(s => ({ id: s, label: STRATEGIES[s] ?? s })), checks };
  }

  /** Merges a PR if it still is `version`; QUEUED = accepted, and Bitbucket merges it later. The branch is kept. */
  async function mergePr(repo, id, version, { strategy, message } = {}) {
    if (!auth()) throw new Error('No Bitbucket token.');
    const now = await prNow(repo, id);
    if (now.p.state !== 'OPEN' || now.version !== version) throw Object.assign(new Error('The pull request changed since you looked at it: close this and open it again.'), { status: 409 });
    const params = { type: 'pullrequest_merge_parameters', close_source_branch: false };
    if (strategy) params.merge_strategy = strategy;
    if (message) params.message = message;
    const r = await write(repo, `/${id}/merge`, params, 60_000);
    return { state: r.status === 202 ? 'QUEUED' : 'MERGED' };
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
    branchStatus, insights, openPrs, prComments, prDiff, replyComment, addComment, prActivity, me, decisions: PR_DECISIONS, decidePr,
    defaultReviewers, createPr, mergeState, mergePr };
}
