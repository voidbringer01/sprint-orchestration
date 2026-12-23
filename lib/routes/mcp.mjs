import { writeFileSync } from 'node:fs';
import { capText, renderBuilds, renderPrComments, renderQuestions, renderReviewNotes, renderTicket } from '../context.mjs';
import { addQuestion } from '../edit.mjs';

const MAX_TEXT = 40_000;

export default app => {
  const { contextPack, findings, httpError, mcpOn, ticketRepos, today } = app;
  const safely = fn => Promise.resolve().then(fn).catch(e => ({ error: e.message }));
  const READ = {
    ticket: async t => renderTicket(await safely(() => contextPack.ticket(t))).markdown,
    plan: t => t.md ?? 'No plan yet.',
    questions: async t => renderQuestions(await safely(() => contextPack.questions(t))).markdown,
    pr_comments: async t => renderPrComments(await safely(async () => contextPack.prComments(await ticketRepos(t)))).markdown,
    build_log: async t => renderBuilds(await safely(async () => contextPack.buildLog(await ticketRepos(t)))).markdown,
    review_notes: async t => renderReviewNotes(await safely(() => contextPack.reviewNotes(t))).markdown,
  };
  return [
    { method: 'GET', path: '/api/mcp/read', scope: 'ticket', anySprint: true, handler: async ({ q, t }) => {
      if (!mcpOn()) return { configured: false, text: 'HQ tools are turned off in Settings.' };
      const part = q.get('part'), read = READ[part];
      if (!read) return { error: `part must be one of ${Object.keys(READ).join(', ')}.` };
      return { text: capText(await read(t), MAX_TEXT, part === 'plan' ? `\`${t.planPath}\`` : null) };
    } },
    // No HQ dialog: the agent asks the user before the tool call, and the line lands in a git-tracked plan file.
    { method: 'POST', path: '/api/mcp/question', scope: 'ticket', anySprint: true, audit: ({ b }) => `An agent asked: ${String(b.text).slice(0, 80)}`, handler: async ({ b, t, planPath }) => {
      if (!mcpOn()) throw httpError(409, 'HQ tools are turned off in Settings.');
      if (!t.md) throw httpError(400, `${t.key} has no plan file yet.`);
      writeFileSync(planPath, addQuestion(t.md, b.text, today()));
      return { ok: true, key: t.key, plan: t.planPath };
    } },
    // No HQ dialog either: it only writes HQ's own findings folder, and the user decides there what becomes of it.
    { method: 'POST', path: '/api/mcp/finding', scope: 'ticket', anySprint: true, audit: ({ b }) => `An agent saved a finding: ${String(b.title).slice(0, 80)}`, handler: ({ b, t }) => {
      if (!mcpOn()) throw httpError(409, 'HQ tools are turned off in Settings.');
      const { finding, repeat } = findings.report(b, { by: 'agent', id: String(b.session ?? '').slice(0, 64) || null, key: t.key });
      const stands = { open: 'It waits for the user.', dismissed: `The user dismissed it: ${finding.reason}`, promoted: `It is local work ${finding.draft?.key} now.` }[finding.state];
      return { text: `${repeat ? 'Already in the findings inbox; your report was added to it.' : 'Saved to the findings inbox.'} ${stands} Do not work on it in ${t.key}.` };
    } },
  ];
};
