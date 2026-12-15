import { existsSync } from 'node:fs';
import { sumUsage } from '../sessions.mjs';

export default app => {
  const { CLAUDE, HQ, allSessions, changed, clip, contextPack, headless, hooks, httpError, isDone, ciFailures, lastBuild, launchClaude, num, openPrComments, openTerminal, sessionFolders, sessionPresets, sessionsByKey, sprintDay, sprintSince, threadText, ticketRepos, ticketUsageOf, which, wikiViews } = app;
  return [
    { method: 'GET', path: '/api/attention', scope: 'sprint', handler: async ({ sprint }) => {
      const byKey = sessionsByKey(sprint);
      return sprint.tickets.filter(t => !isDone(t)).flatMap(t => (byKey.get(num(t.key)) ?? []).map(s => ({
        key: t.key, id: s.id, title: clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 80), state: s.state, live: s.live,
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
      return {
        since: sprintDay(sprint), usage: of(sessions),
        tickets: sprint.tickets.map(t => {
          const list = sessions.filter(s => s.keys.some(k => k.key === t.key));
          return { key: t.key, title: t.plan?.title || t.title, done: isDone(t), sessions: list.length, usage: of(list) };
        }),
        other: (list => ({ sessions: list.length, usage: of(list) }))(sessions.filter(s => !s.keys.some(k => k.onBoard))),
        sessions: sessions.map(s => ({ id: s.id, title: s.title, firstPrompt: s.firstPrompt, keys: s.keys, cwd: s.cwd, lastAt: s.lastAt, state: s.state, usage: s.usage })),
      };
    } },
    { method: 'GET', path: '/api/session', scope: 'ticket', handler: async ({ q, n, sprint, t }) => {
      const thread = q.get('comment') ? await threadText(q.get('repo'), q.get('pr'), q.get('comment')) : null;
      const [cli, folders, repos] = await Promise.all([which(CLAUDE), sessionFolders(t), ticketRepos(t)]);
      // The copies are written here and not on start: a prompt that is copied instead of started names them too.
      const [jf, pc, pages] = await Promise.all([ciFailures(repos), openPrComments(repos), wikiViews.copies(n, t.key)]);
      const context = await contextPack.write(t, repos, pages);
      const presets = sessionPresets(t, repos, lastBuild(sessionsByKey(sprint).get(num(t.key)) ?? []), jf, pc, pages.files, thread);
      return { cli, hq: HQ, folders, presets, pages, context, prompt: presets[0].prompt, usage: ticketUsageOf(t, sprint) };
    } },
    { method: 'POST', path: '/api/sessions/resume', scope: 'sprint', handler: async ({ b, sprint }) => {
      const id = String(b.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
      const s = allSessions(sprint).find(x => x.id === id);
      if (!s) throw httpError(409, 'Session not found (any more) — reload.');
      if (s.state === 'working') throw httpError(409, 'That session is working right now — resume it once it is waiting.');
      if (!s.cwd || !existsSync(s.cwd)) throw httpError(409, `Its folder is gone: ${s.cwd}`);
      await openTerminal(s.cwd, `${s.keys[0]?.key ?? 'Claude'} (resumed)`, ['-Resume', id]);
      return { ok: true, cwd: s.cwd };
    } },
    { method: 'POST', path: '/api/session', scope: 'ticket', audit: ({ result }) => `Started a Claude session in ${result.folder}`, handler: async ({ b, t }) => {
      const folder = (await sessionFolders(t))[Number(b.folder)];
      if (!folder) throw httpError(400, 'Unknown folder.');
      await launchClaude(folder.path, b.prompt, t.key);
      return { ok: true, folder: folder.path };
    } },
    { method: 'GET', path: '/api/run', scope: 'ticket', handler: async ({ q, t }) => {
      return headless.draft(t, Object.fromEntries(q));
    } },
    { method: 'GET', path: '/api/runs', scope: 'ticket', handler: async ({ t }) => {
      return { runs: headless.list(t.key) };
    } },
    { method: 'POST', path: '/api/run', scope: 'ticket', audit: ({ result }) => `Started in the background: ${result.about}`, handler: async ({ b, t }) => {
      return headless.start(t, b);
    } },
    { method: 'POST', path: '/api/run/stop', scope: 'ticket', audit: ({ result }) => `Stopped background run: ${result.about}`, handler: async ({ b, t }) => {
      return headless.stop(t.key, b.id);
    } },
    { method: 'POST', path: '/api/session/resume', scope: 'ticket', handler: async ({ b, sprint, t }) => {
      const id = String(b.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
      const s = (sessionsByKey(sprint).get(num(t.key)) ?? []).find(x => x.id === id);
      if (!s) throw httpError(409, 'That session is not linked to this ticket (any more) — reload.');
      if (s.state === 'working') throw httpError(409, 'That session is working right now — resume it once it is waiting.');
      if (!s.cwd || !existsSync(s.cwd)) throw httpError(409, `Its folder is gone: ${s.cwd}`);
      await openTerminal(s.cwd, `${t.key} (resumed)`, ['-Resume', id]);
      return { ok: true, cwd: s.cwd };
    } },
  ];
};
