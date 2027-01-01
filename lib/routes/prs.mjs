import { join } from 'node:path';

export default app => {
  const { REVIEWS, agents, createPr, decide, mergeInfo, mergePr, postReview, prChanges, prDraft, prFile, prList, prRead, prText, readJsonOr, removeReviews, replyTo, reviewComment, reviewName, reviewNow, savePrText, startReview } = app;
  return [
    { method: 'GET', path: '/api/prs/insights', scope: 'sprint', handler: ({ q }) => app.prInsights(q.get('repo'), q.get('id')) },
    { method: 'GET', path: '/api/prs', scope: 'sprint', handler: async ({ sprint }) => {
      return prList(sprint);
    } },
    { method: 'GET', path: '/api/prs/changes', scope: 'sprint', handler: async ({ q, sprint }) => {
      const d = await prChanges(sprint, q.get('repo'), q.get('id'), { scope: q.get('scope') ?? undefined, fresh: q.get('fresh') === '1' });
      if (!d.configured || !app.findings.remindersOn()) return d;
      try { d.reminders = await app.findings.reminders(q.get('repo'), d.files.map(f => f.path), () => app.treeAt(q.get('repo'), d.pr.destination)); }
      catch (e) { d.problems.push(`Could not check the review reminders: ${e.message}`); }
      return d;
    } },
    { method: 'GET', path: '/api/prs/changes/file', scope: 'sprint', handler: ({ q }) => prFile(q.get('repo'), q.get('id'), { scope: q.get('scope') ?? undefined, path: q.get('path') }) },
    { method: 'POST', path: '/api/prs/changes/read', scope: 'sprint', handler: ({ b }) => prRead(String(b.repo ?? ''), b.id, b) },
    { method: 'POST', path: '/api/prs/reply', scope: 'sprint', audit: ({ b }) => `Replied to a comment on ${b.repo} #${b.id}`, handler: async ({ b }) => {
      return replyTo(String(b.repo ?? ''), b.id, b);
    } },
    { method: 'GET', path: '/api/prs/review', scope: 'sprint', handler: async ({ q, sprint }) => {
      const name = reviewName(q.get('repo'), q.get('id'));
      const review = await reviewNow(sprint, q.get('repo'), q.get('id'));
      if (!review && readJsonOr(join(REVIEWS, `${name}.meta.json`))?.paired) return { pending: true };
      if (!review) return { error: `No review of ${name} yet.` };
      return { meta: { ...readJsonOr(join(REVIEWS, `${name}.meta.json`)), reviewedAt: review.reviewedAt }, review, comment: reviewComment(name) };
    } },
    { method: 'POST', path: '/api/prs/review', scope: 'sprint', audit: ({ b }) => `Started a review of ${b.repo} #${b.id}`, handler: async ({ b, sprint }) => {
      await agents.requireAgent(b.agent); // before the review that is there goes away
      return startReview(sprint, String(b.repo ?? ''), b.id, b.agent, b.paired === true, b.example);
    } },
    { method: 'GET', path: '/api/prs/security', scope: 'sprint', feature: 'securityreview', handler: ({ q, sprint }) => app.securityReviews.draft(sprint, q.get('repo'), q.get('pr')) },
    { method: 'POST', path: '/api/prs/security', scope: 'sprint', feature: 'securityreview', audit: ({ result }) => `Started in the background: ${result.about}`, handler: ({ b, sprint }) => app.securityReviews.start(sprint, b) },
    { method: 'POST', path: '/api/prs/security/stop', scope: 'none', audit: ({ result }) => `Stopped background run: ${result.about}`, handler: ({ b }) => app.securityReviews.stop(b.key, b.id) },
    { method: 'POST', path: '/api/prs/cleanup', scope: 'sprint', audit: ({ result }) => `Removed review worktrees: ${result.results.map(r => `${r.name} ${r.ok ? 'done' : 'failed'}`).join(', ') || 'none'}`, handler: async ({ b, sprint }) => {
      return removeReviews(sprint, b.names);
    } },
    { method: 'GET', path: '/api/prs/create', scope: 'ticket', handler: async ({ q, t }) => {
      return prDraft(t, q.get('repo'), q.get('to'));
    } },
    { method: 'POST', path: '/api/prs/create', scope: 'ticket', audit: ({ result: r }) => `Created ${r.repo} #${r.id} (${r.from} → ${r.to})`, handler: async ({ b, t }) => {
      return createPr(t, b);
    } },
    { method: 'GET', path: '/api/prs/text', scope: 'ticket', anySprint: true, handler: ({ q, t }) => prText(t, q.get('repo')) },
    { method: 'POST', path: '/api/prs/text', scope: 'ticket', anySprint: true, audit: ({ result: r }) => `Saved the PR text of ${r.repo} to ${r.file}`, handler: ({ b, t }) => savePrText(t, b) },
    { method: 'GET', path: '/api/prs/merge', scope: 'sprint', handler: async ({ q }) => {
      return mergeInfo(q.get('repo'), Number(q.get('id')));
    } },
    { method: 'POST', path: '/api/prs/merge', scope: 'sprint', audit: ({ result: r }) => `${r.state === 'QUEUED' ? 'Queued the merge of' : 'Merged'} ${r.repo} #${r.id} into ${r.to}${r.strategy ? ` (${r.strategy})` : ''}`, handler: async ({ b }) => {
      return mergePr(String(b.repo ?? ''), Number(b.id), b);
    } },
    { method: 'POST', path: '/api/prs/decide', scope: 'sprint', audit: ({ b }) => `${b.repo} #${b.id}: ${b.decision}`, handler: async ({ b }) => {
      return decide(String(b.repo ?? ''), Number(b.id), String(b.decision ?? ''), b.commit);
    } },
    { method: 'POST', path: '/api/prs/post', scope: 'sprint', audit: ({ b }) => `Posted the review of ${b.repo} #${b.id}`, handler: async ({ b }) => {
      return postReview(String(b.repo ?? ''), b.id, b.text);
    } },
  ];
};
