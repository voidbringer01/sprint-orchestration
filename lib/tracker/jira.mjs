// Jira Cloud and Data Center through REST v2 + Agile 1.0 (both exist on both); comments go out as wiki markup.
const TTL = 5 * 60_000;
const KANBAN_MAX = 1000;
const CATEGORY = { new: 'todo', indeterminate: 'inprogress', done: 'done' };
const categoryOf = status => CATEGORY[status?.statusCategory?.key] ?? null;
const NO_ANSWER = 'Jira did not answer, so it may or may not have made the change. Look in Jira before you try again.';
const noAnswer = cause => Object.assign(new Error(NO_ANSWER, { cause }), { status: 502 });
const NOT_SENT = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|ERR_INVALID_URL|unknown scheme|ERR_SSL_WRONG_VERSION_NUMBER|UNABLE_TO_\w+|\w*CERT\w*)$/;

/** Why a write failed: Jira's refusal, never sent, or (also when a proxy gave up waiting) not known. */
function writeError(e) {
  if (e.status && e.http !== 502 && e.http !== 504) return e;
  const why = e.cause?.code ?? e.cause?.message;
  if (!NOT_SENT.test(why)) return noAnswer(e);
  return Object.assign(new Error(`Jira could not be reached (${why}), so nothing was changed. Check the URL in Settings > Services > Issue tracker and your connection.`, { cause: e }), { status: 502 });
}

export function createJira({ url, user, token, board } = {}) {
  const base = String(url ?? '').replace(/\/+$/, '');
  const cache = new Map();
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null };
  const auth = !token ? null : user ? `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` : `Bearer ${token}`;

  async function request(method, path, body) {
    if (!base || !auth) throw Object.assign(new Error('Jira is not set up: Settings > Services > Issue tracker (URL and API token).'), { status: 409 });
    stats.requests++;
    const headers = { authorization: auth, accept: 'application/json' };
    if (body) headers['content-type'] = 'application/json';
    const r = await fetch(base + path, {
      method, signal: AbortSignal.timeout(15_000), headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    stats.lastAt = Date.now();
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const msg = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})].join(', ');
      Object.assign(stats, { lastError: `HTTP ${r.status}`, lastErrorAt: Date.now() });
      const why = r.status === 401 ? 'email or token wrong, or token expired' : r.status === 403 ? 'not allowed' : r.status === 404 ? 'not found or not visible to you' : '';
      throw Object.assign(new Error(`Jira ${r.status}${why ? ` — ${why}` : ''}${msg ? `: ${msg}` : ''}`), { status: r.status === 401 || r.status === 403 ? 409 : 502, http: r.status });
    }
    return r.status === 204 ? null : r.json().catch(() => null);
  }

  /** A request that changes something. The cache is cleared also without an answer: the write may have worked. */
  const write = (method, path, body) => request(method, path, body)
    .catch(e => { throw writeError(e); })
    .finally(() => cache.clear());

  const cached = (key, fn, ttl = TTL, fresh = false) => {
    const hit = cache.get(key);
    if (hit && !fresh && Date.now() - hit.at < ttl) return hit.promise;
    const promise = fn();
    cache.set(key, { at: Date.now(), promise });
    promise.catch(() => cache.delete(key));
    return promise;
  };

  const boardId = (project, type = 'scrum') => board ? Promise.resolve(Number(board)) : cached(`board:${type}:${project}`, async () => {
    const r = await request('GET', `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(project)}&type=${type}`);
    const id = r?.values?.[0]?.id;
    if (!id) throw Object.assign(new Error(`Jira has no ${type} board for project ${project}; set the board id in Settings > Services > Issue tracker.`), { status: 409 });
    return id;
  }, 60 * 60_000);

  const sprintOf = s => ({ id: s.id, name: s.name, state: s.state, start: s.startDate?.slice(0, 10) ?? null, end: s.endDate?.slice(0, 10) ?? null });
  const issueOf = i => ({
    key: i.key, summary: i.fields?.summary ?? '', type: i.fields?.issuetype?.name ?? '', subtask: !!i.fields?.issuetype?.subtask,
    status: i.fields?.status?.name ?? '?', category: categoryOf(i.fields?.status),
  });
  const myIssues = sprintId => request('GET', `/rest/agile/1.0/sprint/${sprintId}/issue?jql=${encodeURIComponent('assignee = currentUser()')}&fields=summary,status,issuetype&maxResults=200`)
    .then(r => (r?.issues ?? []).map(issueOf));

  const myself = () => cached('me', () => request('GET', '/rest/api/2/myself'), 30 * 60_000);
  const commentsOf = async (key, query) => (await request('GET', `/rest/api/2/issue/${encodeURIComponent(key)}/comment?${query}`))?.comments ?? [];

  /** Comments that mention me on the board's issues updated in the last `days` days. JQL cannot find mentions reliably, so the comments are read. */
  async function recentMentions(project, days) {
    const [me, id] = await Promise.all([myself(), boardId(project)]);
    const marks = [me?.accountId && `[~accountid:${me.accountId}]`, me?.name && `[~${me.name}]`].values().filter(Boolean).map(m => m.toLowerCase()).toArray();
    // shortcut: only the 50 issues updated last; page through them when a board is busier than that
    const r = await request('GET', `/rest/agile/1.0/board/${id}/issue?jql=${encodeURIComponent(`updated >= -${days}d ORDER BY updated DESC`)}&fields=summary,comment&maxResults=50`);
    const found = await Promise.all((r?.issues ?? []).map(async i => {
      const c = i.fields?.comment;
      const all = (c?.total ?? 0) > (c?.comments?.length ?? 0) ? await commentsOf(i.key, 'orderBy=-created&maxResults=100') : c?.comments ?? [];
      return all.filter(x => typeof x.body === 'string' && marks.some(m => x.body.toLowerCase().includes(m))).map(x => ({
        id: String(x.id), key: i.key, title: i.fields?.summary ?? '', text: x.body, by: x.author?.displayName ?? null,
        url: `${base}/browse/${i.key}?focusedCommentId=${x.id}`, at: new Date(x.created).toISOString(),
      }));
    }));
    return found.flat().sort((a, b) => b.at.localeCompare(a.at));
  }

  return {
    name: 'Jira',
    capabilities: { inbox: true, create: true, product: true, worklog: true, kanban: true },
    stats,
    configured: () => !!(base && auth),
    browseUrl: key => `${base}/browse/${key}`,
    clearCache: () => cache.clear(),
    me: async () => { const m = await myself(); return { name: m?.displayName ?? m?.name ?? 'you' }; },

    /** Settings > Test: signs in afresh. */
    async check() {
      if (!this.configured()) return { ok: false, text: 'No URL or token: enter both and save first.' };
      cache.clear();
      try { return { ok: true, text: `Jira: signed in as ${(await this.me()).name}.` }; }
      catch (e) { return { ok: false, text: e.message.slice(0, 200) }; }
    },

    /** Active and future sprints of the project's board, each with the issues assigned to me. */
    sprints: (project, { fresh = false } = {}) => cached(`sprints:${project}`, async () => {
      const id = await boardId(project);
      const r = await request('GET', `/rest/agile/1.0/board/${id}/sprint?state=active,future&maxResults=20`);
      return Promise.all((r?.values ?? []).map(async s => ({ ...sprintOf(s), issues: await myIssues(s.id) })));
    }, TTL, fresh),

    async activeSprint(project, opts) {
      const active = (await this.sprints(project, opts)).find(s => s.state === 'active') ?? null;
      return { sprint: active && { name: active.name, start: active.start, end: active.end }, issues: active?.issues ?? [] };
    },

    /** The project's Kanban board with my issues on it: all not done, and the done ones updated in the last doneDays (0: all) or in keys. */
    kanban: (project, { doneDays = 14, keys = [], fresh = false } = {}) => cached(`kanban:${project}:${doneDays}:${keys.join(',')}`, async () => {
      const id = await boardId(project, 'kanban');
      const b = await request('GET', `/rest/agile/1.0/board/${id}`);
      const name = b?.name ?? `Board ${id}`;
      if (b?.type === 'scrum') throw Object.assign(new Error(`Jira board ${id} (${name}) is a scrum board, not a Kanban board: set your Kanban board's id in Settings > Services > Issue tracker, or leave it empty to use the project's first Kanban board.`), { status: 409 });
      const listed = keys.length ? ` OR key in (${keys.map(k => JSON.stringify(k)).join(', ')})` : '';
      const jql = `assignee = currentUser()${doneDays ? ` AND (statusCategory != Done OR updated >= -${doneDays}d${listed})` : ''} ORDER BY updated DESC`;
      // shortcut: at most KANBAN_MAX of my issues on the board, the ones changed last; raise it when someone has more
      const page = async (startAt = 0) => {
        const r = await request('GET', `/rest/agile/1.0/board/${id}/issue?jql=${encodeURIComponent(jql)}&fields=summary,status,issuetype&validateQuery=false&startAt=${startAt}&maxResults=200`);
        const got = r?.issues ?? [], next = startAt + got.length;
        return got.length && next < (r?.total ?? 0) && next < KANBAN_MAX ? [...got, ...await page(next)] : got;
      };
      return { board: { id, name }, issues: (await page()).map(issueOf) };
    }, TTL, fresh),

    issue: key => cached(`issue:${key}`, async () => {
      const i = await request('GET', `/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,status,issuetype,description`);
      return { ...issueOf(i), description: i.fields?.description ?? '' };
    }, 60_000),

    async statusChoices(key) {
      const r = await request('GET', `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`);
      return (r?.transitions ?? []).map(t => ({ id: String(t.id), name: t.to?.name ?? t.name, action: t.name, category: categoryOf(t.to) }));
    },

    async transition(key, id) {
      await write('POST', `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, { transition: { id: String(id) } });
    },

    async comments(key) {
      return (await commentsOf(key, 'maxResults=200')).map(c => ({ text: typeof c.body === 'string' ? c.body : '', createdAt: c.created }));
    },

    async mentions(project, since, { fresh = false } = {}) {
      const from = since ? Date.parse(since) : Date.now() - 7 * 864e5;
      const days = Math.max(1, Math.ceil((Date.now() - from) / 864e5));
      return (await cached(`mentions:${project}:${days}`, () => recentMentions(project, days), TTL, fresh)).filter(m => Date.parse(m.at) >= from);
    },

    async addComment(key, markdown) {
      await write('POST', `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, { body: markdownToWiki(markdown) });
    },

    issueTypes: project => cached(`types:${project}`, async () => {
      const r = await request('GET', `/rest/api/2/issue/createmeta/${encodeURIComponent(project)}/issuetypes?maxResults=200`);
      return (r?.issueTypes ?? r?.values ?? []).map(t => ({ id: String(t.id), name: t.name, subtask: !!t.subtask })); // Cloud: issueTypes, Data Center: values
    }),

    async search(text, project) {
      const words = text.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12) ?? [];
      if (!words.length) return [];
      const terms = words.map(word => 'summary ~ "' + word + '"').join(' AND ');
      const jql = project ? 'project = ' + JSON.stringify(project) + ' AND ' + terms : terms;
      const query = '?jql=' + encodeURIComponent(jql) + '&fields=summary,status,issuetype&maxResults=8';
      let result;
      try { result = await request('GET', '/rest/api/2/search/jql' + query); }
      catch (e) {
        if (![404, 405].includes(e.http)) throw e;
        result = await request('GET', '/rest/api/2/search' + query);
      }
      if (!Array.isArray(result?.issues)) throw new Error('Jira returned no search data.');
      return result.issues.map(issueOf);
    },

    async delivery(key) {
      const i = await request('GET', '/rest/agile/1.0/issue/' + encodeURIComponent(key) + '?fields=status,sprint');
      const sprint = i.fields.sprint;
      return { status: issueOf(i).status, sprint: sprint?.state === 'closed' ? null : sprint?.name ?? null };
    },

    async createIssue({ project, type, parent = null, summary, description = '', labels = [] }) {
      if (!project || !type || !summary?.trim()) throw Object.assign(new Error('A ticket needs a project, a type and a summary.'), { status: 400 });
      const fields = { project: { key: project }, issuetype: { id: String(type) }, summary };
      if (labels.length) fields.labels = labels;
      if (description.trim()) fields.description = markdownToWiki(description);
      if (parent) fields.parent = { key: parent };
      const r = await write('POST', '/rest/api/2/issue', { fields });
      if (!r?.key) throw noAnswer();
      return { key: r.key, url: `${base}/browse/${r.key}` };
    },

    async worklogs(key, from, to) {
      const [start, end] = [Date.parse(from), Date.parse(to)];
      const [me, r] = await Promise.all([myself(),
        request('GET', `/rest/api/2/issue/${encodeURIComponent(key)}/worklog?startedAfter=${start - 1}&startedBefore=${end}`)]);
      const user = a => a?.accountId ?? a?.name;
      // Filtered here too: Jira answers with everybody's entries, and Data Center may ignore the times.
      return (r?.worklogs ?? []).filter(w => user(w.author) === user(me) && Date.parse(w.started) >= start && Date.parse(w.started) < end)
        .map(w => ({ id: String(w.id), started: new Date(w.started).toISOString(), seconds: w.timeSpentSeconds }));
    },

    /** Jira's defaults apply: the remaining estimate goes down by the time, and watchers get an email. */
    async addWorklog(key, { started, seconds, comment }) {
      await write('POST', `/rest/api/2/issue/${encodeURIComponent(key)}/worklog`, {
        started: new Date(started).toISOString().replace('Z', '+0000'), // Jira refuses the Z
        timeSpentSeconds: seconds, comment: comment ? markdownToWiki(comment) : undefined,
      });
    },
  };
}

const inline = s => s
  .replace(/`([^`]+)`/g, '{{$1}}')
  .replace(/\*\*([^*]+)\*\*/g, '*$1*')
  .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '[$1|$2]');

/**
 * The Markdown HQ writes (headings, - and 1. lists, ``` blocks, tables, **bold**, `code`, links) as Jira wiki markup.
 * Jira counts every list from 1 and ends it at a blank line: those inside a list go, and a list that starts at another number stays text.
 */
export function markdownToWiki(md) {
  const out = [];
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const open = []; // the list items around this line, outermost first: { indent, ordered, mark }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      open.length = 0;
      const lang = line.slice(3).trim();
      out.push(lang && lang !== 'text' ? `{code:${lang}}` : '{noformat}');
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) out.push(lines[i]);
      out.push(lang && lang !== 'text' ? '{code}' : '{noformat}');
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^(\s*)([-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (h || /^\s*\|/.test(line) || (!li && line.trim() && !out.at(-1)?.trim())) open.length = 0;
    if (h) out.push(`h${h[1].length}. ${inline(h[2])}`);
    else if (li) {
      const indent = li[1].replace(/\t/g, '    ').length, ordered = /\d/.test(li[2]), inList = open.some(x => x.mark);
      const parents = open.filter(x => indent >= x.indent + 2).length, before = open[parents];
      const goesOn = before?.ordered === ordered;
      const mark = goesOn ? before.mark : !ordered ? '*' : parseInt(li[2], 10) === 1 ? '#' : '';
      if (goesOn || parents) while (!out.at(-1).trim()) out.pop();
      open.splice(parents, Infinity, { indent, ordered, mark });
      const marks = open.map(x => x.mark).join('');
      if (!marks && inList && out.at(-1).trim()) out.push('');
      out.push(mark ? `${marks} ${inline(li[3])}` : inline(line));
    }
    else if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    else if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) out.push(inline(line).replace(/\|/g, '||'));
    else out.push(inline(line));
  }
  return out.join('\n');
}
