import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hookConfig } from '../agents/events.mjs';
import { sumUsage } from '../sessions.mjs';
import { logEntries, normPath, worktreeNow } from '../git.mjs';
import { boardConfig } from '../project.mjs';
import { wipAdvice } from '../unblock.mjs';
import { capacityNote } from '../capacity.mjs';
import { withStale } from '../requirements.mjs';
import { jobRows } from '../services/jobs.mjs';

export async function sessionTarget(repos, path, inspect = worktreeNow) {
  const r = repos.find(x => x.state.worktree && normPath(x.state.worktree) === normPath(path));
  if (!r) return null;
  const { checkedBranch, localSha, dirty } = await inspect(r.state);
  if (!checkedBranch || checkedBranch !== r.state.branch) return null;
  return { path: r.state.worktree, branch: checkedBranch, head: localSha, dirty };
}

export function sessionFacts(repos, notes, failed) {
  const lines = [
    ...repos.filter(r => r.state.localSha).map(r => r.name + ' · ' + r.state.branch + ' · ' + r.state.localSha),
    ...repos.flatMap(r => (r.recent ?? []).map(c => r.name + ' · ' + c.hash + ' · ' + c.subject)),
    ...notes.flatMap(r => r.entries.map(e => r.repo + ' · ' + e.decision)),
    ...failed.map(f => 'Failed · ' + f.split('\n')[0]),
  ];
  return lines.map(text => ({ text, hash: createHash('sha256').update(text).digest('hex') }));
}

export default app => {
  async function facts(t, repos, failed) {
    try {
      const history = await Promise.all(repos.map(async r => {
        if (!/^[a-f0-9]{40}$/i.test(r.state.localSha)) return r;
        const recent = await logEntries(r.path, ['-n', '20', r.state.localSha]).catch(() => []);
        return { ...r, recent };
      }));
      return sessionFacts(history, await app.decisions.list(t), failed);
    } catch { return null; }
  }
  const { agents, HQ, allSessions, changed, clip, contextPack, featureOn, fetchJob, headless, hooks, httpError, isDone, ciFailures, lastBuild, num, openPrComments, sessionFolders, sessionPresets, sessionsByKey, sprintDay, sprintSince, threadText, ticketRepos, ticketResults, ticketUsageOf, wikiViews, calendar, capacity } = app;
  /** The picked findings of a review run as prompt text; what does not fit stays readable in the run's file. */
  function findingsText(key, id, picked) {
    const run = headless.list(key).find(r => r.id === id), all = run?.review?.findings ?? [];
    const texts = String(picked ?? '').split(',').filter(i => /^\d+$/.test(i) && all[i]).map(i => {
      const f = all[i];
      return `[${f.severity}] ${f.file}${f.line == null ? '' : `:${f.line}`}: ${clip(f.issue, 600)}${f.suggested_fix ? ` Fix: ${clip(f.suggested_fix, 400)}` : ''}`.replace(/\s+/g, ' ');
    });
    if (!texts.length) throw httpError(409, 'Those findings are gone: open the review again.');
    let shown = texts.length;
    while (shown > 1 && texts.slice(0, shown).join(' || ').length > 4500) shown--;
    return `${run.repo}, ${run.about}. ${texts.slice(0, shown).join(' || ')}${shown < texts.length ? ` || (${texts.length - shown} more: read the last of "review.findings" in runs/${id}.json in ${HQ})` : ''}`;
  }
  async function resume({ b, sprint, t }) {
    const id = String(b.id ?? '');
    if (!/^(?:(?:codex|copilot):)?[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
    const list = t ? sessionsByKey(sprint).get(num(t.key)) ?? [] : allSessions(sprint);
    const s = list.find(x => x.id === id);
    if (!s) throw httpError(409, 'Session no longer linked. Reload first.');
    async function validateTarget() {
      if (!t || typeof b.guidance !== 'string' || b.guidance.length > 4000 || !b.guidance.trim() || b.guidance.includes('\0') ||
          !b.destination || b.destination !== (s.agent === 'claude' ? s.id : s.native)) throw httpError(409, 'Check the session and guidance again.');
      await checkTarget(t, s.cwd, b.target);
      const latest = sessionsByKey(sprint).get(num(t.key))?.find(x => x.id === id);
      if (!latest || latest.agent !== s.agent || latest.native !== s.native || latest.cwd !== s.cwd ||
          latest.state !== s.state || latest.active) throw httpError(409, 'Session changed. Review the destination again.');
      const busy = agents.conflict([...allSessions(sprint), ...headless.writers()].filter(x => x.id !== s.id), s.cwd, t.key);
      if (busy && busy.id !== s.id) throw httpError(409, 'Another writer may be using this folder.');
    }
    if (!b.guidance) return agents.resume(s, b.confirmUnknown === true);
    await validateTarget();
    return agents.resume({ ...s, key: t.key }, b.confirmUnknown === true, b.guidance, validateTarget);
  }
  async function checkTarget(t, path, expected) {
    const current = await sessionTarget(await ticketRepos(t), path);
    if (!current || current.path !== expected?.path || current.head !== expected.head ||
        current.branch !== expected.branch || current.dirty !== expected.dirty)
      throw httpError(409, 'Worktree or branch changed. Review the destination again.');
    return current;
  }
  const jobs = sprint => ({ jobs: jobRows({ fetch: fetchJob(), runs: headless.dashboard().runs, sessions: sprint ? allSessions(sprint) : [], tasks: app.tasks.latest(), builds: app.builds.list(), tickets: sprint?.tickets ?? [] }) });
  return [
    { method: 'GET', path: '/api/jobs', scope: 'sprint', noSprint: () => jobs(null), handler: ({ sprint }) => jobs(sprint) },
    { method: 'GET', path: '/api/session/target', scope: 'ticket', handler: async ({ q, t }) => {
      const target = await sessionTarget(await ticketRepos(t), q.get('path') ?? '');
      if (!target) throw httpError(409, 'Select a ticket worktree on its expected branch.');
      return target;
    } },
    { method: 'GET', path: '/api/agents', scope: 'none', handler: async () => ({ ...await agents.options(), codexHooks: hookConfig(fileURLToPath(new URL('../../scripts/codex-hook.mjs', import.meta.url))) }) },
    { method: 'POST', path: '/api/agents/login', scope: 'none', handler: () => agents.login() },
    { method: 'GET', path: '/api/attention', scope: 'sprint', handler: async ({ sprint }) => {
      const byKey = sessionsByKey(sprint);
      return sprint.tickets.filter(t => !isDone(t)).flatMap(t => (byKey.get(num(t.key)) ?? []).map(s => ({
        agent: s.agent, key: t.key, id: s.id, title: clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 80), state: s.state, live: s.live,
        pendingTool: s.pendingTool, lastBuild: s.lastBuild, lastAt: s.lastAt,
      })));
    } },
    { method: 'POST', path: '/api/hooks', scope: 'none', handler: async ({ b }) => {
      const result = hooks.receive(b);
      if (result.state) changed('sessions', 0);
      return result;
    } },
    { method: 'GET', path: '/api/hooks', scope: 'none', handler: async () => hooks.status() },
    { method: 'POST', path: '/api/hooks/install', scope: 'none', audit: () => 'Turned on live session state (Claude Code hooks)', handler: async () => hooks.install() },
    { method: 'GET', path: '/api/sessions', scope: 'sprint', noSprint: () => ({ sessions: [] }), handler: async ({ sprint }) => {
      return { sessions: allSessions(sprint), since: new Date(sprintSince(sprint)).toISOString() };
    } },
    { method: 'GET', path: '/api/usage', scope: 'sprint', handler: async ({ sprint }) => {
      const sessions = allSessions(sprint).filter(s => s.tokens.total);
      const of = list => sumUsage(list.map(s => s.usage));
      const costs = headless.costs(sprintDay(sprint)), onBoard = new Set(sprint.tickets.map(t => t.key));
      const runsOf = match => {
        const days = {};
        for (const r of costs.filter(match)) days[r.day] = (days[r.day] ?? 0) + r.usd;
        return days;
      };
      return {
        since: sprintDay(sprint), usage: of(sessions), runs: runsOf(() => true),
        tickets: sprint.tickets.map(t => {
          const list = sessions.filter(s => s.keys.some(k => k.key === t.key));
          const { usd, budgetUsd, level } = ticketUsageOf(t, sprint);
          return { key: t.key, title: t.plan?.title || t.title, done: isDone(t), budget: { usd, budgetUsd, level }, sessions: list.length, usage: of(list), runs: runsOf(r => r.key === t.key) };
        }),
        other: (list => ({ sessions: list.length, usage: of(list), runs: runsOf(r => !onBoard.has(r.key)) }))(sessions.filter(s => !s.keys.some(k => k.onBoard))),
        sessions: sessions.map(s => ({ id: s.id, title: s.title, firstPrompt: s.firstPrompt, keys: s.keys, cwd: s.cwd, lastAt: s.lastAt, state: s.state, usage: s.usage })),
      };
    } },
    { method: 'GET', path: '/api/usage/results', scope: 'sprint', handler: ({ sprint }) => ticketResults(sprint) },
    { method: 'GET', path: '/api/session', scope: 'ticket', handler: async ({ q, n, sprint, t }) => {
      const thread = q.get('comment') ? await threadText(q.get('repo'), q.get('pr'), q.get('comment')) : null;
      const findings = q.get('run') ? findingsText(t.key, q.get('run'), q.get('findings')) : null;
      const [options, folders, repos, meeting] = await Promise.all([agents.options(t.key), sessionFolders(t), ticketRepos(t), calendar.nextMeeting()]);
      // The copies are written here and not on start: a prompt that is copied instead of started names them too.
      const [jf, pc, pages] = await Promise.all([ciFailures(repos), openPrComments(repos), wikiViews.copies(n, t.key)]);
      const reviewOf = q.get('review') && repos[Number(q.get('review'))]?.name;
      const context = await contextPack.write(t, repos, pages, reviewOf);
      const presets = sessionPresets(t, repos, lastBuild(sessionsByKey(sprint).get(num(t.key)) ?? []), jf, pc, pages.files, thread, findings);
      const review = featureOn('reviewcap') ? capacityNote(await capacity.of(sprint), t.key) : undefined;
      const sessions = [...allSessions(sprint), ...headless.writers()];
      for (const folder of folders) {
        const busy = agents.conflict(sessions, folder.path, t.key);
        if (busy) folder.conflict = { id: busy.id, agent: busy.agent, title: busy.title, state: busy.state, claim: busy.claim };
      }
      return { snapshot: await facts(t, repos, jf), ...options, hq: HQ, folders, presets: presets.filter(p => p.id !== 'reviewnotes' || reviewOf), pages, context, prompt: presets[0].prompt, usage: ticketUsageOf(t, sprint),
        ...featureOn('wipwarn') && { wip: wipAdvice(sprint.tickets, t.key, boardConfig()) }, ...featureOn('reviewcap') && { review }, ...meeting && { meeting } };
    } },
    { method: 'GET', path: '/api/session/delta', scope: 'ticket', handler: async ({ t }) => {
      const repos = await ticketRepos(t);
      return { snapshot: await facts(t, repos, await ciFailures(repos)) };
    } },
    { method: 'POST', path: '/api/sessions/resume', scope: 'sprint', handler: resume },
    { method: 'POST', path: '/api/session', scope: 'ticket', audit: ({ b, result }) => 'Started ' + result.agent + ' in ' + result.folder + (b.incident === true ? ' · incident: started past the work in progress limit' : ''), handler: async ({ b, t, sprint }) => {
      const folders = await sessionFolders(t);
      const folder = b.path === undefined ? folders[Number(b.folder)] : folders.find(f => f.path === b.path);
      if (!folder) throw httpError(400, 'Unknown folder. Reopen the session dialog.');
      const validateTarget = b.target ? () => checkTarget(t, folder.path, b.target) : undefined;
      const preset = b.task === 'handoff' ? { label: 'Handoff' } : sessionPresets(t, [], null, [], [], []).find(p => p.id === (b.task ?? 'implement'));
      if (!preset) throw httpError(400, 'Unknown task.');
      const start = () => agents.start(b, t.key, folder.path, preset.label, () => [...allSessions(sprint), ...headless.writers()], validateTarget);
      if (!b.review) return start();
      // The version the notes are about is kept before the agent can change it; the notes count as sent once the session runs.
      const round = await app.reviews.hold(t, b.review);
      try {
        const started = await start();
        round.use();
        return started;
      } finally { round.drop(); }
    } },
    { method: 'GET', path: '/api/delegation', scope: 'ticket', handler: ({ t }) => app.delegation.view(t) },
    { method: 'POST', path: '/api/delegation/preview', scope: 'ticket', handler: ({ t, sprint, b }) => app.delegation.preview(t, sprint, b) },
    { method: 'POST', path: '/api/delegation', scope: 'ticket', audit: ({ b }) => 'Delegated work · ' + b.action,
      handler: ({ t, sprint, b }) => app.delegation.act(t, sprint, b) },
    { method: 'GET', path: '/api/competition', scope: 'ticket', handler: ({ t }) => app.competition.view(t) ?? {} },
    { method: 'POST', path: '/api/competition/preview', scope: 'ticket', handler: ({ t, sprint, b }) => app.competition.preview(t, sprint, b) },
    { method: 'POST', path: '/api/competition', scope: 'ticket', audit: ({ b, result }) => 'Competition ' + result.id + ' · ' + b.action,
      handler: ({ t, sprint, b }) => app.competition.act(t, sprint, b) },
    { method: 'GET', path: '/api/run', scope: 'ticket', handler: async ({ q, sprint, t }) => {
      return headless.draft(t, Object.fromEntries(q), sprint);
    } },
    { method: 'GET', path: '/api/runs/dashboard', scope: 'none', handler: () => headless.dashboard() },
    { method: 'GET', path: '/api/runs', scope: 'ticket', handler: async ({ t }) => {
      const runs = headless.list(t.key), repos = runs.some(r => r.review?.requirements) ? await ticketRepos(t) : [];
      return { runs: runs.map(r => (r.review ? { ...r, review: withStale(r.review, { commit: r.commit, head: repos.find(x => x.name === r.repo)?.state.localSha, t }) } : r)) };
    } },
    { method: 'POST', path: '/api/run', scope: 'ticket', audit: ({ result }) => `Started in the background: ${result.about}`, handler: async ({ b, sprint, t }) => {
      return headless.start(t, b, sprint);
    } },
    { method: 'POST', path: '/api/run/recheck', scope: 'ticket', handler: ({ b, t }) => headless.recheck(t, b.id, b.confirmSha) },
    { method: 'POST', path: '/api/run/stop', scope: 'ticket', anySprint: true, audit: ({ result }) => `Stopped background run: ${result.about}`, handler: async ({ b, t }) => {
      return headless.stop(t.key, b.id);
    } },
    { method: 'POST', path: '/api/session/resume', scope: 'ticket', handler: resume },
  ];
};
