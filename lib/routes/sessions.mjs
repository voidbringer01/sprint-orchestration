import { fileURLToPath } from 'node:url';
import { hookConfig } from '../agents/events.mjs';
import { sumUsage } from '../sessions.mjs';

export default app => {
  const { agents, HQ, allSessions, changed, clip, contextPack, headless, hooks, httpError, isDone, ciFailures, lastBuild, num, openPrComments, sessionFolders, sessionPresets, sessionsByKey, sprintDay, sprintSince, threadText, ticketRepos, ticketUsageOf, wikiViews } = app;
  async function resume({ b, sprint, t }) {
    const id = String(b.id ?? '');
    if (!/^(?:(?:codex|copilot):)?[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
    const list = t ? sessionsByKey(sprint).get(num(t.key)) ?? [] : allSessions(sprint);
    const s = list.find(x => x.id === id);
    if (!s) throw httpError(409, 'Session no longer linked. Reload first.');
    return agents.resume(s, b.confirmUnknown === true);
  }
  return [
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
          return { key: t.key, title: t.plan?.title || t.title, done: isDone(t), sessions: list.length, usage: of(list), runs: runsOf(r => r.key === t.key) };
        }),
        other: (list => ({ sessions: list.length, usage: of(list), runs: runsOf(r => !onBoard.has(r.key)) }))(sessions.filter(s => !s.keys.some(k => k.onBoard))),
        sessions: sessions.map(s => ({ id: s.id, title: s.title, firstPrompt: s.firstPrompt, keys: s.keys, cwd: s.cwd, lastAt: s.lastAt, state: s.state, usage: s.usage })),
      };
    } },
    { method: 'GET', path: '/api/session', scope: 'ticket', handler: async ({ q, n, sprint, t }) => {
      const thread = q.get('comment') ? await threadText(q.get('repo'), q.get('pr'), q.get('comment')) : null;
      const [options, folders, repos] = await Promise.all([agents.options(t.key), sessionFolders(t), ticketRepos(t)]);
      // The copies are written here and not on start: a prompt that is copied instead of started names them too.
      const [jf, pc, pages] = await Promise.all([ciFailures(repos), openPrComments(repos), wikiViews.copies(n, t.key)]);
      const context = await contextPack.write(t, repos, pages);
      const presets = sessionPresets(t, repos, lastBuild(sessionsByKey(sprint).get(num(t.key)) ?? []), jf, pc, pages.files, thread);
      const sessions = [...allSessions(sprint), ...headless.writers()];
      for (const folder of folders) {
        const busy = agents.conflict(sessions, folder.path, t.key);
        if (busy) folder.conflict = { id: busy.id, agent: busy.agent, title: busy.title, state: busy.state };
      }
      return { ...options, hq: HQ, folders, presets, pages, context, prompt: presets[0].prompt, usage: ticketUsageOf(t, sprint) };
    } },
    { method: 'POST', path: '/api/sessions/resume', scope: 'sprint', handler: resume },
    { method: 'POST', path: '/api/session', scope: 'ticket', audit: ({ result }) => 'Started ' + result.agent + ' in ' + result.folder, handler: async ({ b, t, sprint }) => {
      const folders = await sessionFolders(t);
      const folder = b.path === undefined ? folders[Number(b.folder)] : folders.find(f => f.path === b.path);
      if (!folder) throw httpError(400, 'Unknown folder. Reopen the session dialog.');
      const preset = b.task === 'handoff' ? { label: 'Handoff' } : sessionPresets(t, [], null, [], [], []).find(p => p.id === (b.task ?? 'implement'));
      if (!preset) throw httpError(400, 'Unknown task.');
      return agents.start(b, t.key, folder.path, preset.label, () => [...allSessions(sprint), ...headless.writers()]);
    } },
    { method: 'GET', path: '/api/run', scope: 'ticket', handler: async ({ q, sprint, t }) => {
      return headless.draft(t, Object.fromEntries(q), sprint);
    } },
    { method: 'GET', path: '/api/runs/dashboard', scope: 'none', handler: () => headless.dashboard() },
    { method: 'GET', path: '/api/runs', scope: 'ticket', handler: async ({ t }) => {
      return { runs: headless.list(t.key) };
    } },
    { method: 'POST', path: '/api/run', scope: 'ticket', audit: ({ result }) => `Started in the background: ${result.about}`, handler: async ({ b, sprint, t }) => {
      return headless.start(t, b, sprint);
    } },
    { method: 'POST', path: '/api/run/stop', scope: 'ticket', anySprint: true, audit: ({ result }) => `Stopped background run: ${result.about}`, handler: async ({ b, t }) => {
      return headless.stop(t.key, b.id);
    } },
    { method: 'POST', path: '/api/session/resume', scope: 'ticket', handler: resume },
  ];
};
