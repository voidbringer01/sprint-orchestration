const CACHE_LIMIT = 128;
const MAX_REQUESTS = 4;
const fail = (status, message) => Object.assign(new Error(message), { status });

export function githubRepository(url) {
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/?$/i.exec(String(url ?? '').trim());
  if (!match || match[2].toLowerCase().endsWith('.git') || match[1].endsWith('-') || /^\.{1,2}$/.test(match[2])) return null;
  return match[1] + '/' + match[2];
}

function retryTime(r) {
  const delay = r.headers.get('retry-after');
  const exhausted = r.headers.get('x-ratelimit-remaining') === '0';
  if (!delay && !exhausted && r.status !== 429) return 0;
  const after = delay && /^\d+$/.test(delay) ? Date.now() + Number(delay) * 1000 : Date.parse(delay);
  const reset = exhausted ? Number(r.headers.get('x-ratelimit-reset')) * 1000 : 0;
  return Math.max(after || 0, reset || 0) || Date.now() + 60000;
}

function refusal(r, path) {
  if (r.status >= 300 && r.status < 400) return 'The GitHub issue or repository moved. Check the new address on GitHub and update the repository URL in Settings if needed.';
  if (r.status === 401) return 'Invalid or expired GitHub token.';
  if (r.status === 403 || r.status === 404) {
    if (!path) return 'GitHub repository unavailable. Check the URL and repository access for this token.';
    return 'GitHub resource unavailable. Check the issue number and Issues read permission.';
  }
  return 'GitHub request failed (HTTP ' + r.status + ').';
}

export function createGithub({ url, token } = {}) {
  const repo = githubRepository(url);
  const configured = () => !!(repo && token);
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null };
  // Each client belongs to one repository and credential. Settings changes rebuild it.
  const cache = new Map();
  // Share one request budget across polling, board views and ticket detail.
  const pending = new Map(), queue = [];
  let active = 0, retryAt = 0;
  const limited = () => fail(429, 'GitHub rate limit reached. Retry after ' + new Date(retryAt).toISOString() + '.');
  async function read(path, { fresh = false } = {}) {
    if (!repo) throw fail(409, 'Enter a repository URL like https://github.com/owner/repo.');
    if (!token) throw fail(409, 'Save a GitHub token with Issues read access.');
    const hit = cache.get(path);
    if (!fresh && hit?.until > Date.now()) return hit.data;
    if (pending.has(path)) return pending.get(path);
    cache.delete(path);
    const task = request(path).finally(() => pending.delete(path));
    pending.set(path, task);
    return task;
  }

  async function request(path) {
    if (active >= MAX_REQUESTS) await new Promise(resolve => queue.push(resolve));
    else active++;
    const endpoint = path === '/user' ? path : '/repos/' + repo + path;
    try {
      if (Date.now() < retryAt) throw limited();
      stats.requests++;
      stats.lastAt = Date.now();
      const r = await fetch('https://api.github.com' + endpoint, {
        headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' },
        redirect: 'manual', signal: AbortSignal.timeout(15000),
      });
      const retry = retryTime(r);
      retryAt = Math.max(retryAt, retry);
      if (!r.ok && retry) throw limited();
      if (!r.ok) throw fail(r.status >= 500 ? 502 : 409, refusal(r, path));
      const data = await r.json();
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
      cache.set(path, { data, until: Date.now() + 300000 });
      return data;
    } catch (error) {
      const e = error.status ? error : fail(502, 'Could not read a response from GitHub.');
      Object.assign(stats, { lastError: e.message, lastErrorAt: Date.now() });
      throw e;
    } finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  }

  function number(key) {
    const n = /^[a-z][a-z0-9_]*-([1-9]\d*)$/i.exec(key)?.[1];
    if (!n) throw fail(400, 'Expected a ticket key like HQ-42.');
    return n;
  }
  async function me(options) {
    const u = await read('/user', options);
    return { name: u.name || u.login, id: u.login };
  }
  function preview(i) {
    if ('pull_request' in i || !Number.isSafeInteger(i.number) || i.number < 1) throw fail(409, 'Expected a GitHub issue, not a pull request.');
    return { number: i.number, title: i.title, labels: (i.labels ?? []).map(l => l.name),
      assignees: (i.assignees ?? (i.assignee ? [i.assignee] : [])).map(a => a.login) };
  }

  async function repositoryIssues({ mine = false, lookup = '', fresh = false } = {}) {
    if (lookup) {
      const ref = String(lookup).trim();
      const link = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)\/?$/i.exec(ref);
      const n = link && link[1].toLowerCase() === repo?.toLowerCase() ? link[2] : /^#?([1-9]\d*)$/.exec(ref)?.[1];
      if (!Number.isSafeInteger(Number(n))) throw fail(400, 'Enter an issue number or an issue URL in the selected repository.');
      const issue = preview(await read('/issues/' + n, { fresh }));
      if (issue.number !== Number(n)) throw fail(409, 'The issue number changed.');
      return [issue];
    }
    const filter = mine ? '&assignee=' + encodeURIComponent((await me({ fresh })).id) : '';
    const result = new Map();
    for (let page = 1; ; page++) {
      const rows = await read('/issues?state=open&per_page=100&page=' + page + filter, { fresh });
      for (const i of rows) if (!('pull_request' in i)) result.set(i.number, preview(i));
      if (rows.length < 100) return [...result.values()];
    }
  }

  return {
    repository: repo, repositoryIssues,
    name: 'GitHub', capabilities: { repositoryIssues: true, linkedIssues: true, sprints: false, writes: false, markdown: true },
    planningRead: repo ? `Use the authenticated GitHub CLI for each issue: gh issue view NUMBER --repo ${repo} --comments. Replace NUMBER with the numeric suffix of the local ticket key. If gh is unavailable or signed out, ask me for the issue description and comments.` : null,
    configured, stats, me, clearCache: () => cache.clear(),
    browseUrl: key => repo ? 'https://github.com/' + repo + '/issues/' + (key ? number(key) : '') : '',
    async check() {
      try {
        const fresh = { fresh: true };
        const user = await me(fresh);
        const metadata = await read('', fresh);
        if (!metadata.has_issues) return { ok: false, text: 'Issues are disabled for ' + repo + '.' };
        await read('/issues?per_page=1', fresh);
        return { ok: true, text: 'Signed in as ' + user.id + '. Can read issues in ' + repo + '.' };
      } catch (e) { return { ok: false, text: e.message }; }
    },
    async issue(key, options) {
      const i = await read('/issues/' + number(key), options);
      if ('pull_request' in i) throw fail(409, 'This number belongs to a pull request.');
      if (i.state !== 'open' && i.state !== 'closed') throw fail(502, 'GitHub did not return an issue state.');
      return { key, summary: i.title, description: i.body ?? '', type: 'Issue', subtask: false,
        status: i.state, category: i.state === 'closed' ? 'done' : null,
        closureReason: i.state === 'closed' ? i.state_reason ?? null : null };
    },
    async comments(key, options) {
      const path = '/issues/' + number(key) + '/comments?per_page=100&page=';
      const comments = [];
      for (let page = 1; ; page++) {
        const rows = await read(path + page, options);
        for (const c of rows) comments.push({ by: c.user?.login ?? 'Deleted user', text: c.body ?? '', createdAt: c.created_at });
        if (rows.length < 100) return comments;
      }
    },
  };
}
