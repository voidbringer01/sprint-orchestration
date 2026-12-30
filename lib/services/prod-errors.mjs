// Production errors: looks at the logs since the last look, keeps the few worth showing in <dir>/<id>.json and starts investigations.
// Errors that are nothing new stay in memory only. No agent is involved in any of this except investigate().
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git, logEntries, normPath } from '../git.mjs';
import { readJson, writeJson } from '../json-file.mjs';
import { DAY, RULES, busiest, byWorst, groupRows, judge, mask, refsOf } from '../prod-errors.mjs';
import { investigatePrompt } from '../prompts.mjs';

const LATE_MS = 2 * 60_000; // lines need a moment to reach the log store
const ID = /^(alert-)?[\w-]{1,64}$/;
const dayOf = ms => Math.floor(ms / DAY) * DAY;
const runKey = id => `error-${id}`;
const iso = ms => new Date(ms).toISOString();

export function createProdErrors({ dir, on, logs, ticketOf, isDone, repoList, scans, worktreeRoot, headless, changed, httpError, now = Date.now }) {
  const file = id => join(dir, `${id}.json`), stateFile = join(dir, 'state.json');
  const loadState = () => readJson(stateFile, {});
  let client = null, looking = null, failed = null, read = null;
  const past = new Map(); // id -> { split, days }: lines per day before the look, which no longer change
  const quiet = new Map(); // id -> an error that is nothing new

  function all() {
    let names = [];
    try { names = readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'state.json'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.flatMap(f => {
      try { return [readJson(join(dir, f))]; } catch (e) { console.warn(`[errors] ${f}: ${e.message}`); return []; }
    });
  }
  const save = e => { writeJson(file(e.id), e); return e; };
  function find(id, state) {
    if (!ID.test(id ?? '')) throw httpError(400, 'Which error?');
    const e = readJson(file(id));
    if (!e) throw httpError(404, 'This error is no longer there.');
    if (state && e.state !== state) throw httpError(409, 'This error changed. Refresh the page.');
    return e;
  }

  const folderOf = path => basename(path);
  /** The folder of the repo a service is built from: the one you chose, else the one with its name. */
  function repoOf(service, chosen = loadState().repos?.[service]) {
    const repos = repoList().filter(r => r.path);
    return (chosen ? repos.find(r => folderOf(r.path) === chosen) : repos.find(r => folderOf(r.path).toLowerCase() === service.toLowerCase())) ?? null;
  }
  function remember(service, path) {
    const state = loadState(), folder = path && folderOf(path);
    if (service && folder && state.repos?.[service] !== folder) writeJson(stateFile, { ...state, repos: { ...state.repos, [service]: folder } });
  }

  const sample = r => ({ at: r.at, version: r.version, text: mask([r.message, r.stack && !r.message.includes(r.stack) && r.stack].filter(Boolean).join('\n')).slice(0, 8000) });
  const versionsOf = g => [...new Set(g.rows.map(r => r.version).filter(Boolean))].reverse();
  const together = (a, b) => [...a.filter(v => !b.includes(v)), ...b].slice(-20);

  function facts(g, days, recent) {
    return { service: g.service, title: mask(g.title), days: [...days, ...recent].slice(-RULES.historyDays), today: recent.at(-1)?.[1] ?? 0, busiest: busiest(days),
      lastAt: g.rows[0].at, samples: g.rows.slice(0, RULES.samples).map(sample) };
  }

  /** What a look means for an error that is kept already; null: nothing to save. */
  function update(e, g, seen, days, recent, at) {
    const versions = versionsOf(g);
    if (e.state === 'open') return { ...e, ...seen, versions: together(e.versions, versions) };
    const again = reason => ({ ...e, ...seen, state: 'open', reason, before: e.ticket?.key, ticket: undefined, hidden: undefined, doneAt: undefined, versions: together(e.versions, versions), shownAt: iso(at) });
    if (e.state === 'hidden') {
      if (dayOf(Date.parse(e.hidden.at)) === dayOf(at)) return seen.today > e.hidden.peak ? { ...e, hidden: { ...e.hidden, peak: seen.today } } : null;
      return judge(days, recent, e.hidden.peak || 1) ? again('louder') : null;
    }
    // A ticket that left the board counts as done, or the error would stay silent for good.
    const ticket = ticketOf(e.ticket.key)?.t;
    if (ticket && !isDone(ticket)) return { ...e, versions: together(e.versions, versions), doneAt: undefined };
    const later = versions.length ? versions.some(v => !e.versions.includes(v)) : e.doneAt && at - Date.parse(e.doneAt) > DAY;
    if (later) return again('back');
    return e.doneAt ? null : { ...e, doneAt: iso(at) };
  }

  async function lookAtLogs(state, to) {
    const from = Math.max(Date.parse(state.lookedAt ?? '') || to - DAY, to - RULES.historyDays * DAY);
    const { rows, total } = await client.recent({ from, to }), groups = groupRows(rows);
    const split = dayOf(from), before = { from: split - RULES.historyDays * DAY, to: split - 1 };
    const unknown = groups.filter(g => past.get(g.id)?.split !== split);
    (await client.counts(unknown, before)).forEach((days, i) => past.set(unknown[i].id, { split, days }));
    const since = await client.counts(groups, { from: split, to });
    const fresh = groups.filter((g, i) => !existsSync(file(g.id)) && judge(past.get(g.id).days, since[i]) === 'new');
    const services = [...new Set(fresh.map(g => g.service).filter(Boolean))];
    const history = await client.counts(services.map(service => ({ service, all: true })), before);
    const unseen = new Set(services.filter((_, i) => !busiest(history[i])));

    groups.forEach((g, i) => {
      const { days } = past.get(g.id), seen = facts(g, days, since[i]), kept = existsSync(file(g.id)) && readJson(file(g.id));
      if (kept) {
        const next = update(kept, g, seen, days, since[i], to);
        if (next) save(next);
        return;
      }
      const reason = judge(days, since[i]), e = { id: g.id, kind: 'log', state: 'open', reason, ...seen, versions: versionsOf(g), firstAt: g.rows.at(-1).at, shownAt: iso(to) };
      if (!reason) { quiet.set(g.id, e); return; }
      quiet.delete(g.id);
      save({ ...e, ...(reason === 'new' && unseen.has(g.service) && { noHistory: true }) });
    });
    return { read: rows.length, total };
  }

  /** An alert is there while it fires. One you called no problem stays hidden the next time. */
  async function lookAtAlerts(to) {
    const firing = await client.alerts(), ids = new Set(firing.map(a => `alert-${a.id}`));
    for (const a of firing) {
      const id = `alert-${a.id}`;
      if (!existsSync(file(id))) save({ id, kind: 'alert', state: 'open', reason: 'alert', service: a.service, title: mask(a.title).slice(0, 200), days: [], versions: [], today: 0, busiest: 0,
        samples: [{ at: a.at, version: '', text: mask([a.title, a.text].filter(Boolean).join('\n')).slice(0, 8000) }], firstAt: a.at, lastAt: iso(to), shownAt: iso(to) });
    }
    for (const e of all().filter(x => x.kind === 'alert' && x.state === 'open' && !ids.has(x.id))) rmSync(file(e.id));
  }

  async function lookOnce() {
    if (client !== logs()) {
      client = logs();
      past.clear();
      quiet.clear();
    }
    const to = now() - LATE_MS;
    try {
      const counted = await lookAtLogs(loadState(), to);
      // Alerting can be off in Grafana, and a cluster may have no kube-state-metrics: the logs still count.
      const alerts = await lookAtAlerts(to).then(() => null, e => e.message);
      for (const e of all().filter(x => x.kind === 'log' && x.state === 'open')) {
        if (to - Date.parse(e.restoredAt ?? e.lastAt) > RULES.goneDays * DAY) { rmSync(file(e.id)); continue; }
        const restarts = await client.restarts(e.service, to).catch(() => null), kept = readJson(file(e.id)); // you may have decided on it meanwhile
        if (kept?.state === 'open' && JSON.stringify(restarts) !== JSON.stringify(kept.restarts ?? null)) save({ ...kept, restarts });
      }
      writeJson(stateFile, { ...loadState(), lookedAt: iso(to) });
      failed = null;
      read = { ...counted, alerts };
    } catch (e) {
      failed = e.message;
      throw e;
    } finally { changed('errors', 0); }
  }
  const look = () => (looking ??= lookOnce().finally(() => { looking = null; }));

  const open = (rows = all()) => rows.flatMap(e => (e.state === 'open' ? [{ ...e, stale: dayOf(Date.parse(e.lastAt)) !== dayOf(now()) }] : [])).sort(byWorst);

  function view() {
    if (!on()) return { configured: false };
    const state = loadState(), rows = all();
    const brief = e => {
      const [run] = headless.list(runKey(e.id));
      return { ...e, repo: repoOf(e.service) ? folderOf(repoOf(e.service).path) : null,
        run: run ? { id: run.id, key: run.key, kind: run.kind, agent: run.agent, about: run.about, at: run.finishedAt, ok: run.ok, result: run.result, error: run.error, costUsd: run.costUsd, costUnknown: run.costUnknown, runUsd: run.runUsd, version: run.facts?.version ?? '', exact: run.facts?.exact } : null };
    };
    const line = ({ id, service, title, today, hidden }) => ({ id, service, title, today, at: hidden?.at });
    return { configured: true, ready: logs().configured(), lookedAt: state.lookedAt ?? null, failed: client === logs() ? failed : null, read, days: RULES.historyDays, repos: repoList().filter(r => r.path).map(r => folderOf(r.path)), errors: open(rows).map(brief),
      hidden: rows.filter(e => e.state === 'hidden').sort((a, b) => b.hidden.at.localeCompare(a.hidden.at)).map(line),
      loudest: [...quiet.values()].filter(e => dayOf(Date.parse(e.lastAt)) === dayOf(now())).sort((a, b) => b.today - a.today).slice(0, 10).map(line) };
  }

  /** What Today shows: the worst error, how many more there are, and when the newest came. */
  function due() {
    const errors = on() ? open() : [];
    return { count: errors.length, worst: errors[0] ?? null, since: errors.map(e => e.shownAt).sort().at(-1) ?? null };
  }

  function hide(id) {
    const e = find(id, 'open');
    return done(save({ ...e, state: 'hidden', hidden: { at: iso(now()), peak: Math.max(e.today, e.busiest) } }));
  }
  /** Back to the list: an error you hid, or one of the known ones that you want to look at after all. */
  function restore(id) {
    const known = quiet.get(id);
    if (known && !existsSync(file(id))) {
      quiet.delete(id);
      return done(save({ ...known, reason: 'picked', shownAt: iso(now()) }));
    }
    const { hidden, ...e } = find(id, 'hidden');
    return done(save({ ...e, state: 'open', restoredAt: iso(now()) }));
  }
  function done(e) {
    changed('errors', 0);
    return e;
  }

  /** `create(link)` makes the local work and calls link(key) with its key. */
  function promote(id, b, create) {
    const e = find(id, 'open');
    if (b.repos?.length === 1) remember(e.service, b.repos[0]);
    return create(key => done(save({ ...e, state: 'ticket', ticket: { key } })));
  }

  /** The commit of the version in the logs, else the base branch as of the last fetch. */
  async function codeOf(repo, version) {
    for (const ref of refsOf(version)) {
      const commit = await git(repo.path, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]).then(s => s.trim(), () => '');
      if (commit) return { commit, exact: true };
    }
    const scan = await (await scans()).map.get(normPath(repo.path))?.scan;
    const commit = scan?.baseRef && scan.branches.get(scan.baseRef.slice('origin/'.length))?.remote;
    if (!commit) throw httpError(409, `${folderOf(repo.path)} has no version ${version || 'in the logs'} and no base branch on origin to read. Fetch it first.`);
    return { commit, exact: false };
  }

  async function subject(id, chosen) {
    const e = find(id, 'open'), repo = repoOf(e.service, chosen || undefined);
    if (!repo) throw httpError(409, 'Choose the repository of this service first.');
    const version = e.versions.at(-1) ?? '', { commit, exact } = await codeOf(repo, version), folder = folderOf(repo.path), worktree = join(worktreeRoot(), `errors-${folder}`);
    const title = e.title.length > 80 ? `${e.title.slice(0, 79)}…` : e.title;
    return { e, repo, commit, worktree, t: { key: runKey(id), subject: { r: { name: folder, path: repo.path, state: { worktree, localSha: commit } },
      about: `Investigation of "${title}" at ${commit.slice(0, 7)}${exact ? '' : ' (base branch)'}`, url: null, facts: { version, exact },
      promptWith: async () => investigatePrompt(e, { repo: folder, version, exact, commits: await logEntries(repo.path, ['-n', '20', commit]) }) } } };
  }

  const draft = async (id, chosen) => headless.draft((await subject(id, chosen)).t, { kind: 'investigate' });

  async function investigate(b) {
    const { e, repo, commit, worktree, t } = await subject(b.id, b.repo);
    if (headless.active().some(r => normPath(r.cwd) === normPath(worktree))) throw httpError(409, `Another investigation is reading ${folderOf(repo.path)}. Wait for it.`);
    // --force: Git still lists the worktree when only its folder was deleted.
    await (existsSync(worktree) ? git(worktree, ['checkout', '--quiet', '--detach', commit]) : git(repo.path, ['worktree', 'add', '--quiet', '--force', '--detach', worktree, commit]));
    const started = await headless.start(t, { ...b, kind: 'investigate' });
    remember(e.service, repo.path);
    return started;
  }

  function stop(key, id) {
    if (!String(key).startsWith(runKey(''))) throw httpError(400, 'Not an investigation.');
    return headless.stop(key, id);
  }

  return { view, due, look, hide, restore, promote, draft, investigate, stop };
}
