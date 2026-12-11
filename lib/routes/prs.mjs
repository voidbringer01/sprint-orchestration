import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default app => {
  const { REVIEWS, REVIEW_KINDS, decide, httpError, isDone, loadReview, prList, readJsonOr, reviewFile, reviewJobs, reviewName, runReviewScript, startReview, ticketRepos, withRemotes } = app;
  return [
    { method: 'GET', path: '/api/prs', scope: 'sprint', handler: async ({ sprint }) => {
      return prList(sprint);
    } },
    { method: 'GET', path: '/api/prs/review', scope: 'sprint', handler: async ({ q }) => {
      const name = reviewName(q.get('repo'), q.get('id'));
      const review = loadReview(name);
      if (!review) return { error: `No review of ${name} yet.` };
      return { meta: { ...readJsonOr(join(REVIEWS, `${name}.meta.json`)), reviewedAt: review.reviewedAt }, review, job: reviewJobs.get(name) ?? null };
    } },
    { method: 'GET', path: '/api/prwatch', scope: 'sprint', handler: async ({ sprint }) => {
      const out = [];
      for (const t of sprint.tickets.filter(x => !isDone(x))) {
        const repos = await ticketRepos(t);
        const remotes = await withRemotes(repos, false);
        remotes.forEach((rm, i) => {
          const p = rm?.status?.prs?.[0];
          if (p) out.push({ key: t.key, repo: repos[i].name, id: p.id, url: p.url, state: p.state, comments: p.comments,
            changesRequested: p.changesRequested.length, approvals: p.approvals.length });
        });
      }
      return out;
    } },
    { method: 'POST', path: '/api/prs/review', scope: 'sprint', audit: ({ b }) => `Started a review of ${b.repo} #${b.id}`, handler: async ({ b }) => {
      return startReview(String(b.repo ?? ''), b.id);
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
