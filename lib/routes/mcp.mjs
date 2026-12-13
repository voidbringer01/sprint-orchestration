import { renderBuilds, renderPrComments, renderQuestions, renderTicket } from '../context.mjs';

const MAX_TEXT = 40_000;

export default app => {
  const { contextPack, mcpOn, ticketRepos } = app;
  const safely = fn => Promise.resolve().then(fn).catch(e => ({ error: e.message }));
  const READ = {
    ticket: async t => renderTicket(await safely(() => contextPack.ticket(t))).markdown,
    plan: t => t.md ?? 'No plan yet.',
    questions: async t => renderQuestions(await safely(() => contextPack.questions(t))).markdown,
    pr_comments: async t => renderPrComments(await safely(async () => contextPack.prComments(await ticketRepos(t)))).markdown,
    build_log: async t => renderBuilds(await safely(async () => contextPack.buildLog(await ticketRepos(t)))).markdown,
  };
  return [
    { method: 'GET', path: '/api/mcp/read', scope: 'ticket', handler: async ({ q, t }) => {
      if (!mcpOn()) return { configured: false, text: 'HQ tools are turned off in Settings.' };
      const read = READ[q.get('part')];
      if (!read) return { error: `part must be one of ${Object.keys(READ).join(', ')}.` };
      return { text: (await read(t)).slice(0, MAX_TEXT) };
    } },
  ];
};
