import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default app => {
  const { REVIEWS, REVIEW_KINDS, createPr, decide, httpError, loadReview, mergeInfo, mergePr, prChanges, prDraft, prList, readJsonOr, replyTo, reviewFile, reviewJobs, reviewName, runReviewScript, startReview } = app;
  return [
    { method: 'GET', path: '/api/prs', scope: 'sprint', handler: async ({ sprint }) => {
      return prList(sprint);
    } },
    { method: 'GET', path: '/api/prs/changes', scope: 'sprint', handler: async ({ q, sprint }) => {
      return prChanges(sprint, q.get('repo'), q.get('id'), { fresh: q.get('fresh') === '1' });
    } },
    { method: 'POST', path: '/api/prs/reply', scope: 'sprint', audit: ({ b }) => `Replied to a comment on ${b.repo} #${b.id}`, handler: async ({ b }) => {
      return replyTo(String(b.repo ?? ''), b.id, b);
    } },
    { method: 'GET', path: '/api/prs/review', scope: 'sprint', handler: async ({ q }) => {
      const name = reviewName(q.get('repo'), q.get('id'));
      const review = loadReview(name);
      if (!review) return { error: `No review of ${name} yet.` };
      return { meta: { ...readJsonOr(join(REVIEWS, `${name}.meta.json`)), reviewedAt: review.reviewedAt }, review, job: reviewJobs.get(name) ?? null };
    } },
    { method: 'POST', path: '/api/prs/review', scope: 'sprint', audit: ({ b }) => `Started a review of ${b.repo} #${b.id}`, handler: async ({ b }) => {
      return startReview(String(b.repo ?? ''), b.id);
    } },
    { method: 'GET', path: '/api/prs/create', scope: 'ticket', handler: async ({ q, t }) => {
      return prDraft(t, q.get('repo'), q.get('to'));
    } },
    { method: 'POST', path: '/api/prs/create', scope: 'ticket', audit: ({ result: r }) => `Created ${r.repo} #${r.id} (${r.from} → ${r.to})`, handler: async ({ b, t }) => {
      return createPr(t, b);
    } },
    { method: 'GET', path: '/api/prs/merge', scope: 'sprint', handler: async ({ q }) => {
      return mergeInfo(q.get('repo'), Number(q.get('id')));
    } },
    { method: 'POST', path: '/api/prs/merge', scope: 'sprint', audit: ({ result: r }) => `${r.state === 'QUEUED' ? 'Queued the merge of' : 'Merged'} ${r.repo} #${r.id} into ${r.to}${r.strategy ? ` (${r.strategy})` : ''}`, handler: async ({ b }) => {
      return mergePr(String(b.repo ?? ''), Number(b.id), b);
    } },
    { method: 'POST', path: '/api/prs/decide', scope: 'sprint', audit: ({ b }) => `${b.repo} #${b.id}: ${b.decision}`, handler: async ({ b }) => {
      return decide(String(b.repo ?? ''), Number(b.id), String(b.decision ?? ''));
    } },
    { method: 'POST', path: '/api/prs/post', scope: 'sprint', audit: ({ b }) => `Posted the review of ${b.repo} #${b.id}`, handler: async ({ b }) => {
      const name = reviewName(String(b.repo ?? ''), b.id);
      const review = loadReview(name);
      if (!review) throw httpError(409, `No review of ${name} to post.`);
      // review-pr.ps1 -Post reads <name>.json: give it the merged findings of the review sessions.
      if (REVIEW_KINDS.some(k => existsSync(reviewFile(name, k)))) writeFileSync(reviewFile(name), JSON.stringify({ summary: review.summary, findings: review.findings }, null, 2));
      const run = await (await runReviewScript(String(b.repo), b.id, ['-Post', '-Yes'])).done;
      if (!run.ok) throw httpError(502, run.output.trim().split('\n').slice(-2).join(' ') || 'Posting failed.');
      return { ok: true, url: /Posted: (\S+)/.exec(run.output)?.[1] ?? null };
    } },
  ];
};
