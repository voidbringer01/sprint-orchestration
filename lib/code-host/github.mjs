// GitHub (github.com or GitHub Enterprise Server): links for a ticket branch (always), and its pull requests, reviews and
// build results (with a token). Builds are the commit's statuses and check runs (GitHub Actions, Jenkins, …).
// People are identified by their login: it is the uuid, the nick and, where GitHub sends no display name, the name.

import { githubRepo, webHost } from '../github-repo.mjs';
export { githubRepo, webHost };

const API = 'https://api.github.com';
const TTL = 5 * 60_000; // GitHub allows 5000 API calls/hour per token; Refresh clears this cache
const MAX_DIFF = 3 << 20;
const TOO_LARGE = 'The diff is too large: look at it on GitHub.';
const BUILD_ORDER = { FAILED: 0, STOPPED: 1, INPROGRESS: 2, SUCCESSFUL: 3 };
export const PR_DECISIONS = ['approve', 'request-changes', 'decline'];
const STRATEGIES = { merge: 'Merge commit', squash: 'Squash', rebase: 'Rebase' };
const STATUS_STATE = { success: 'SUCCESSFUL', failure: 'FAILED', error: 'FAILED', pending: 'INPROGRESS' };
const CHECK_CONCLUSION = { success: 'SUCCESSFUL', neutral: 'SUCCESSFUL', skipped: 'SUCCESSFUL', failure: 'FAILED', timed_out: 'FAILED',
  action_required: 'FAILED', startup_failure: 'FAILED', cancelled: 'STOPPED', stale: 'STOPPED' };

const prState = p => (p.state === 'open' ? 'OPEN' : p.merged_at || p.merged ? 'MERGED' : 'DECLINED');
const checkState = c => (c.status !== 'completed' ? 'INPROGRESS' : CHECK_CONCLUSION[c.conclusion] ?? 'FAILED');

/** Each reviewer's last review that counts (approve / request changes; a later comment does not undo either), by login. */
function lastReviews(reviews) {
  const by = new Map();
  for (const r of [...reviews].sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)))) {
    const who = r.user?.login;
    if (!who) continue;
    if (r.state === 'APPROVED') by.set(who, 'approved');
    else if (r.state === 'CHANGES_REQUESTED') by.set(who, 'changes_requested');
    else if (r.state === 'DISMISSED') by.set(who, null);
    else if (!by.has(who)) by.set(who, null);
  }
  return by;
}

/** A client for one token; the token is never sent anywhere but the GitHub API. host = the web host of the repos (default: from `api`). */
export function createGitHub({ token, api = API, host = webHost(api) } = {}) {
  api = api.replace(/\/+$/, '');
  const web = `https://${host}`;
  const auth = () => (token ? `Bearer ${token}` : null);
  const cache = new Map(); // url + accept -> { at, promise }
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null, ttlMinutes: TTL / 60_000 };
  const headers = accept => ({ authorization: auth(), accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'sprint-hq' });

  async function getCached(url, fresh, accept, read, body = null) {
    const key = `${url}\n${accept}\n${body}`; // the same URL answers JSON or a diff, by `accept`; body = a GraphQL question
    const hit = cache.get(key);
    if (hit && !fresh && Date.now() - hit.at < TTL) return hit.promise;
    stats.requests++;
    const promise = fetch(url, { method: body ? 'POST' : 'GET', body, headers: headers(accept), signal: AbortSignal.timeout(15_000) })
      .then(async r => {
        stats.lastAt = Date.now();
        if (!r.ok) Object.assign(stats, { lastError: `HTTP ${r.status}`, lastErrorAt: Date.now() });
        const auth = r.status === 401 || r.status === 403;
        if (r.status === 401) throw Object.assign(new Error('GitHub 401 — token not accepted: needs a fine-grained or classic personal access token'), { auth });
        if (r.status === 403) throw Object.assign(new Error(`GitHub 403 — ${(await r.json().catch(() => null))?.message ?? 'the token lacks a permission: Pull requests, Contents, Commit statuses and Checks (read)'}`), { auth });
        if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status}`), { status: r.status });
        return read(r);
      });
    if (hit?.ok) {
      hit.at = Date.now();
      promise.then(() => { if (cache.get(key) === hit) cache.set(key, { at: Date.now(), promise, ok: true }); }, () => {});
      return fresh ? promise : hit.promise;
    }
    const entry = { at: Date.now(), promise };
    cache.set(key, entry);
    promise.then(() => { entry.ok = true; }, e => { if (!e.auth) cache.delete(key); });
    return promise;
  }
  const JSON_TYPE = 'application/vnd.github+json';
  const nextOf = r => /<([^>]+)>;\s*rel="next"/.exec(r.headers.get('link') ?? '')?.[1] ?? null;
  const getJson = (url, fresh = false) => getCached(url, fresh, JSON_TYPE, r => r.json());
  const getPage = (url, fresh) => getCached(url, fresh, JSON_TYPE, async r => ({ values: await r.json(), next: nextOf(r) }));

  async function allPages(url, fresh, field) {
    const seen = new Set();
    const out = [];
    while (url) {
      const next = new URL(url);
      if (seen.has(next.href)) throw new Error('Repeated GitHub page.');
      seen.add(next.href);
      if (next.origin !== new URL(api).origin || !next.pathname.startsWith(new URL(api + '/').pathname)) throw new Error(`GitHub sent a next page outside ${api}.`);
      const page = await getPage(url, fresh);
      const values = field ? page.values[field] : page.values;
      if (!Array.isArray(values)) throw new Error('Unexpected GitHub page.');
      out.push(...values);
      url = page.next;
    }
    return out;
  }

  const repoUrl = ({ owner, name }) => `${api}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  /** Web links for a branch: its tree (shows the PR and checks) and "compare & pull request". */
  function branchLinks({ owner, name }, branch) {
    const base = `${web}/${owner}/${name}`, b = branch.split('/').map(encodeURIComponent).join('/');
    return { branch: `${base}/tree/${b}`, newPr: `${base}/compare/${b}?expand=1` };
  }

  /** Statuses and check runs of a commit, as builds `on` the branch, the PR or the merge commit. */
  async function buildsOf(ref, sha, on, fresh) {
    const [combined, checks] = await Promise.all([
      allPages(`${repoUrl(ref)}/commits/${sha}/status?per_page=100`, fresh, 'statuses'),
      allPages(`${repoUrl(ref)}/commits/${sha}/check-runs?per_page=100`, fresh, 'check_runs'),
    ]);
    const commitUrl = `${web}/${ref.owner}/${ref.name}/commit/${sha}`;
    return [
      ...combined.map(s => ({ on, state: STATUS_STATE[s.state] ?? 'INPROGRESS', name: s.context, url: s.target_url || commitUrl, at: s.updated_at ?? null })),
      ...checks.map(c => ({ on, state: checkState(c), name: c.name, url: c.html_url || c.details_url || commitUrl, at: c.completed_at ?? c.started_at ?? null })),
    ];
  }

  /**
   * PRs from `branch` (any state, newest first) and the builds of commit `sha` (worst first).
   * Returns null when no token is configured; { error } when GitHub refuses; buildsError when only some builds could be read.
   */
  async function branchStatus(ref, branch, sha, { fresh = false } = {}) {
    if (!auth()) return null;
    let buildsError;
    const soft = p => p.catch(e => { buildsError = e.message; return []; });
    try {
      const head = encodeURIComponent(`${ref.owner}:${branch}`);
      const [prs, branchBuilds] = await Promise.all([
        getJson(`${repoUrl(ref)}/pulls?head=${head}&state=all&sort=updated&direction=desc&per_page=10`, fresh),
        sha ? buildsOf(ref, sha, 'branch', fresh) : [],
      ]);
      const pr = prs[0];
      const [detail, reviews, prBuilds, mergeBuilds] = await Promise.all([
        pr ? getJson(`${repoUrl(ref)}/pulls/${pr.number}`, fresh) : null,
        pr ? allPages(`${repoUrl(ref)}/pulls/${pr.number}/reviews?per_page=100`, fresh) : [],
        pr?.head?.sha && pr.head.sha !== sha ? soft(buildsOf(ref, pr.head.sha, 'pr', fresh)) : [],
        pr && prState(pr) === 'MERGED' && pr.merge_commit_sha ? soft(buildsOf(ref, pr.merge_commit_sha, 'merge', fresh)) : [],
      ]);
      const seen = new Set();
      const builds = [...branchBuilds, ...prBuilds, ...mergeBuilds]
        .filter(b => !seen.has(`${b.url} ${b.name}`) && seen.add(`${b.url} ${b.name}`))
        .sort((a, b) => (BUILD_ORDER[a.state] ?? 9) - (BUILD_ORDER[b.state] ?? 9));
      const last = lastReviews(reviews);
      const who = state => last.entries().filter(([, s]) => s === state).map(([login]) => login).toArray();
      const result = {
        prs: prs.map((p, i) => ({
          id: p.number, title: p.title, state: prState(p), url: p.html_url, created: p.created_at ?? null,
          approvals: i === 0 ? who('approved') : [],
          changesRequested: i === 0 ? who('changes_requested') : [],
          reviewers: [...new Set([...(p.requested_reviewers ?? []).map(u => u.login), ...(i === 0 ? [...last.keys()] : [])])].filter(Boolean),
          comments: i === 0 ? (detail?.comments ?? 0) + (detail?.review_comments ?? 0) : 0, tasks: 0,
          conflicts: i === 0 && p.state === 'open' && detail?.mergeable === false ? 1 : 0,
        })),
        builds,
      };
      if (buildsError) result.buildsError = buildsError;
      return result;
    } catch (e) {
      return { error: e.message };
    }
  }

  const THREADS = `query($owner: String!, $name: String!, $id: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $id) {
    reviewThreads(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { isResolved comments(first: 1) { nodes { fullDatabaseId } } } } } } }`;
  /** The first comments of a PR's resolved threads. Only GitHub's GraphQL API says which those are. */
  async function resolvedThreads({ owner, name }, id, fresh) {
    const out = new Set();
    for (let page = { hasNextPage: true, endCursor: null }; page.hasNextPage;) {
      const body = JSON.stringify({ query: THREADS, variables: { owner, name, id: Number(id), after: page.endCursor } });
      const answer = await getCached(`${api.replace(/\/v3$/, '')}/graphql`, fresh, JSON_TYPE, r => r.json(), body);
      const { pageInfo, nodes } = answer.data.repository.pullRequest.reviewThreads;
      for (const t of nodes) if (t.isResolved) out.add(Number(t.comments.nodes[0]?.fullDatabaseId));
      page = pageInfo;
    }
    return out;
  }

  /**
   * Review comments (on lines) and conversation comments of a PR that are not in a resolved thread, oldest first. When GitHub
   * does not say which threads are resolved, all are listed, as mayBeResolved. thread = the id of the thread's first comment; outdated =
   * the line is no longer in the PR's head (GitHub then drops `line`; the comment keeps `original_line`). url = its page. null without a token.
   * resolved: the comments of the resolved threads instead; conversation comments cannot be resolved.
   */
  async function prComments(ref, id, { fresh = false, resolved: only = false } = {}) {
    if (!auth()) return null;
    const [inline, general, resolved] = await Promise.all([
      allPages(`${repoUrl(ref)}/pulls/${id}/comments?per_page=100`, fresh),
      allPages(`${repoUrl(ref)}/issues/${id}/comments?per_page=100`, fresh),
      resolvedThreads(ref, id, fresh).catch(() => null),
    ]);
    if (only && !resolved) throw new Error('GitHub did not say which threads are resolved.');
    const threadOf = c => c.in_reply_to_id ?? c.id, gone = new Set(inline.filter(c => resolved?.has(c.id)).map(threadOf));
    return [
      ...inline.filter(c => gone.has(threadOf(c)) === only).map(c => {
        const line = c.line ?? c.original_line ?? null;
        return { id: c.id, thread: threadOf(c), author: c.user?.login ?? '?', text: String(c.body ?? '').trim(), path: c.path ?? null,
          line, side: line == null ? null : c.side === 'LEFT' ? 'old' : 'new', outdated: c.line == null && c.original_line != null,
          reply: !!c.in_reply_to_id, at: c.created_at, url: c.html_url ?? null, mayBeResolved: !resolved };
      }),
      ...(only ? [] : general).map(c => ({ id: c.id, thread: c.id, author: c.user?.login ?? '?', text: String(c.body ?? '').trim(), path: null, line: null, side: null,
        outdated: false, reply: false, at: c.created_at, url: c.html_url ?? null })),
    ].filter(c => c.text).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  /** What a PR changes, as a unified diff. null without a token. */
  async function prDiff(ref, id, { fresh = false } = {}) {
    if (!auth()) return null;
    return getCached(`${repoUrl(ref)}/pulls/${id}`, fresh, 'application/vnd.github.diff', async r => {
      const text = await r.text();
      if (text.length > MAX_DIFF) throw new Error(TOO_LARGE);
      return text;
    }).catch(e => { throw e.status === 406 ? new Error(TOO_LARGE) : e; }); // GitHub answers 406 for a diff it will not make
  }

  /** The token's own user ({ uuid: login, name }), or null. */
  const me = () => (auth() ? getJson(`${api}/user`).then(u => ({ uuid: u.login, name: u.name || u.login }), () => null) : null);

  /** Open PRs of a repo: author, reviewers with their state, branches, head commit. null without a token. */
  async function openPrs(ref, { fresh = false } = {}) {
    if (!auth()) return null;
    const all = await allPages(`${repoUrl(ref)}/pulls?state=open&per_page=50`, fresh);
    const result = [];
    for (let i = 0; i < all.length; i += 5) {
      result.push(...await Promise.all(all.slice(i, i + 5).map(withReviews)));
    }
    return result;

    async function withReviews(p) {
      const last = lastReviews(await allPages(`${repoUrl(ref)}/pulls/${p.number}/reviews?per_page=100`, fresh));
      const requested = (p.requested_reviewers ?? []).map(u => u.login).filter(Boolean);
      const logins = [...new Set([...requested, ...[...last.keys()].filter(l => l !== p.user?.login)])];
      return {
        id: p.number, title: p.title, url: p.html_url, author: { name: p.user?.login ?? '?', uuid: p.user?.login ?? null, nick: p.user?.login ?? null },
        fetchRef: `refs/pull/${p.number}/head`, source: p.head?.ref ?? null, destination: p.base?.ref ?? null, commit: p.head?.sha ?? null,
        created: p.created_at, updated: p.updated_at, comments: (p.comments ?? 0) + (p.review_comments ?? 0),
        reviewers: logins.map(l => ({ name: l, uuid: l, nick: l, state: requested.includes(l) ? null : last.get(l) ?? null })),
      };
    }
  }

  /** What happened on a PR, oldest first: opened, reviews, comments, merged / closed. */
  async function prActivity(ref, id) {
    if (!auth()) return [];
    const [p, reviews, comments] = await Promise.all([getJson(`${repoUrl(ref)}/pulls/${id}`),
      allPages(`${repoUrl(ref)}/pulls/${id}/reviews?per_page=100`), allPages(`${repoUrl(ref)}/issues/${id}/comments?per_page=100`)]);
    const short = t => String(t ?? '').replace(/\s+/g, ' ').slice(0, 160);
    const out = [
      { at: p.created_at, what: 'updated', who: p.user?.login },
      ...reviews.map(r => ({ at: r.submitted_at, who: r.user?.login, ...(r.state === 'APPROVED' ? { what: 'approved' } : r.state === 'CHANGES_REQUESTED'
        ? { what: 'changes requested' } : { what: 'commented', text: short(r.body) }) })),
      ...comments.map(c => ({ at: c.created_at, what: 'commented', who: c.user?.login, text: short(c.body) })),
      p.merged_at ? { at: p.merged_at, what: 'merged', who: p.merged_by?.login } : p.closed_at ? { at: p.closed_at, what: 'declined' } : null,
    ].filter(x => x?.at).sort((a, b) => a.at.localeCompare(b.at));
    return out.slice(-50);
  }

  /** GitHub has no default reviewers: CODEOWNERS (which HQ reads itself) are requested when the PR is opened. */
  const defaultReviewers = async () => (auth() ? [] : null);

  const NO_ANSWER = 'GitHub did not answer in time, so it may or may not have made the change. Check the pull request before you try again.';
  /** A write to a repo as the token's user. The repo's cached answers are asked again next time, also without an answer: the write may have worked. */
  async function write(ref, method, path, body, timeout = 15_000) {
    if (!auth()) throw new Error('No GitHub token.');
    const base = repoUrl(ref);
    try {
      const requestHeaders = headers(JSON_TYPE);
      if (body) requestHeaders['content-type'] = 'application/json';
      const r = await fetch(base + path, { method, signal: AbortSignal.timeout(timeout), body: body && JSON.stringify(body),
        headers: requestHeaders })
        .catch(cause => { throw new Error(NO_ANSWER, { cause }); });
      if (r.status === 401 || r.status === 403) throw new Error(`GitHub ${r.status} — the token needs write access to pull requests (and contents to merge).`);
      if (!r.ok) {
        const why = (await r.json().catch(() => null))?.message;
        throw Object.assign(new Error(`GitHub ${r.status}: ${why ?? (r.status === 409 ? 'a branch changed meanwhile' : 'refused')}`), r.status === 409 ? { status: 409 } : {});
      }
      return r;
    } finally {
      for (const url of cache.keys()) if (url.startsWith(base + '/')) cache.delete(url);
    }
  }

  /** Approve, request changes on, or decline (close) a PR. */
  async function decidePr(ref, id, decision, commit) {
    if (!PR_DECISIONS.includes(decision)) throw new Error(`Unknown decision ${decision}.`);
    if (decision === 'decline') return void await write(ref, 'PATCH', `/pulls/${id}`, { state: 'closed' });
    await write(ref, 'POST', `/pulls/${id}/reviews`, decision === 'approve' ? { event: 'APPROVE', commit_id: commit } : { event: 'REQUEST_CHANGES', body: 'Changes requested.' });
  }

  /** Answers a comment, as the token's user: in its thread for a review comment, else as a new conversation comment. */
  async function replyComment(ref, id, commentId, text) {
    if (!commentId || !text?.trim()) throw new Error('A reply needs a comment to answer and a text.');
    try {
      await write(ref, 'POST', `/pulls/${id}/comments/${commentId}/replies`, { body: text });
    } catch (e) {
      if (!e.message.startsWith('GitHub 404')) throw e;
      await write(ref, 'POST', `/issues/${id}/comments`, { body: text });
    }
  }

  /** A new comment on the PR as a whole, as the token's user. */
  async function addComment(ref, id, text) {
    if (!text?.trim()) throw new Error('A comment needs a text.');
    await write(ref, 'POST', `/issues/${id}/comments`, { body: text });
  }

  /** Opens a PR, then asks the reviewers (logins). GitHub refuses the author as a reviewer. */
  async function createPr({ repo, from, to, title, description = '', reviewers = [] }) {
    if (!from || !to || !title?.trim()) throw new Error('A pull request needs a source branch, a target branch and a title.');
    const pr = await (await write(repo, 'POST', '/pulls', { title, body: description, head: from, base: to })).json();
    const made = { id: pr.number, url: pr.html_url };
    if (!reviewers.length) return made;
    try {
      await write(repo, 'POST', `/pulls/${pr.number}/requested_reviewers`, { reviewers });
      return made;
    } catch (e) {
      return { ...made, reviewersError: `The pull request is open, but GitHub did not add the reviewers: ${e.message}` };
    }
  }

  /** The PR as it is now. version = its head commit and target: GitHub merges only that head (sha). */
  async function prNow(ref, id) {
    const p = await getJson(`${repoUrl(ref)}/pulls/${id}`, true);
    return { p, version: `${p.head?.sha} ${p.base?.ref}` };
  }

  /** What merging a PR needs: its version, the merge methods the repo allows and GitHub's view of mergeability. null without a token. */
  async function mergeState(ref, id) {
    if (!auth()) return null;
    const [{ p, version }, settings] = await Promise.all([prNow(ref, id), getJson(`${repoUrl(ref)}`, true).catch(() => ({}))]);
    const allowed = Object.keys(STRATEGIES).filter(s => settings[`allow_${s === 'merge' ? 'merge_commit' : `${s}_merge`}`] !== false);
    const checks = [];
    if (p.state !== 'open') checks.push({ text: `The pull request is ${p.merged ? 'merged' : 'closed'}`, state: 'failed', blocking: true });
    if (p.draft) checks.push({ text: 'The pull request is a draft', state: 'failed', blocking: true });
    checks.push(p.mergeable === true ? { text: 'No merge conflicts', state: 'passed', blocking: false }
      : p.mergeable === false ? { text: 'Merge conflicts with the target branch', state: 'failed', blocking: true }
        : { text: 'Merge conflicts: not known yet (GitHub is still checking)', state: 'pending', blocking: false });
    const ms = p.mergeable_state;
    if (ms === 'blocked') checks.push({ text: 'Branch protection blocks the merge (required reviews or checks)', state: 'failed', blocking: true });
    else if (ms === 'behind') checks.push({ text: 'The branch is behind the target branch', state: 'failed', blocking: false });
    else if (ms === 'unstable') checks.push({ text: 'Some checks did not pass', state: 'failed', blocking: false });
    else if (ms === 'clean' || ms === 'has_hooks') checks.push({ text: 'Branch protection: nothing missing', state: 'passed', blocking: false });
    return { version, state: prState(p), title: p.title, url: p.html_url, source: p.head?.ref, destination: p.base?.ref, commit: p.head?.sha ?? null,
      strategies: allowed.map(s => ({ id: s, label: STRATEGIES[s] })), checks };
  }

  /** Merges a PR if it still is `version`. The branch is kept. */
  async function mergePr(ref, id, version, { strategy, message } = {}) {
    if (!auth()) throw new Error('No GitHub token.');
    const now = await prNow(ref, id);
    if (now.p.state !== 'open' || now.version !== version) throw Object.assign(new Error('The pull request changed since you looked at it: close this and open it again.'), { status: 409 });
    const [title, ...rest] = String(message ?? '').split('\n');
    const body = { sha: now.p.head.sha };
    if (strategy) body.merge_method = strategy;
    if (title.trim()) Object.assign(body, { commit_title: title.trim(), commit_message: rest.join('\n').trim() });
    await write(ref, 'PUT', `/pulls/${id}/merge`, body, 60_000);
    return { state: 'MERGED' };
  }

  /** Settings > Test. */
  async function check() {
    if (!auth()) return { ok: false, text: 'No token: enter one and save it first.' };
    const who = await me();
    if (who) return { ok: true, text: `Signed in as ${who.name}.` };
    const err = String(stats.lastError ?? '');
    return { ok: false, text: err ? `GitHub refused: ${err.slice(0, 200)}` : 'GitHub did not answer.' };
  }

  return { name: 'GitHub', configured: () => !!auth(), clearCache: () => cache.clear(), stats, check, repoOf: url => githubRepo(url, host), branchLinks,
    branchStatus, openPrs, prComments, prDiff, replyComment, addComment, prActivity, me, decisions: PR_DECISIONS, decidePr,
    defaultReviewers, createPr, mergeState, mergePr };
}
