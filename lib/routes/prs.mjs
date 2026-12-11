import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { git } from '../git.mjs';
import { join } from 'node:path';

export default app => {
  const { REVIEWS, REVIEW_KINDS, codeHostClones, httpError, isDone, launchClaude, loadReview, prList, readJsonOr, reviewFile, reviewJobs, reviewName, root, runReviewScript, services, ticketRepos, withRemotes } = app;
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
    { method: 'POST', path: '/api/prs/review', scope: 'sprint', handler: async ({ b }) => {
      const repo = String(b.repo ?? ''), name = reviewName(repo, b.id);
      const clone = (await codeHostClones()).find(c => c.folder === repo);
      if (!clone) throw httpError(400, `${repo} is not a ${services.codeHost().name} clone in ${root()}.`);
      const pr = (await services.codeHost().openPrs(clone.ref)).find(p => String(p.id) === String(b.id));
      if (!pr) throw httpError(409, `${name} is not open (any more) — reload.`);
      const repoPath = join(root(), repo), wt = join(root(), '_worktrees', `review-${name}`), head = `origin/${pr.source}`;
      await git(repoPath, ['fetch', '--quiet', 'origin', `+refs/heads/${pr.source}:refs/remotes/${head}`, `+refs/heads/${pr.destination}:refs/remotes/origin/${pr.destination}`],
        { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 180_000 });
      await (existsSync(wt) ? git(wt, ['checkout', '--quiet', '--detach', head]) : git(repoPath, ['worktree', 'add', '--quiet', '--detach', wt, head]));
      const commit = (await git(repoPath, ['rev-parse', head])).trim();
      for (const f of [reviewFile(name), ...REVIEW_KINDS.map(k => reviewFile(name, k))]) rmSync(f, { force: true });
      writeFileSync(join(REVIEWS, `${name}.meta.json`), JSON.stringify({ repo, id: pr.id, title: pr.title, url: pr.url, author: pr.author.name,
        source: pr.source, destination: pr.destination, commit, rules: REVIEW_KINDS.join(' + ') }, null, 2));
      const about = `Bitbucket PR #${pr.id} of ${repo} (${pr.source} -> ${pr.destination}, ${pr.url}). This folder is a detached checkout of the PR head; the change is git diff origin/${pr.destination}...HEAD. Read-only review: change no code and post nothing to Bitbucket.`;
      const save = kind => `When the review is done, save it for Sprint HQ as UTF-8 JSON in ${reviewFile(name, kind)}, the only file you write. It is one JSON object (standard JSON, double quotes) with summary (the verdict in one or two sentences) and findings: an array, empty when nothing is wrong, of objects with file (repo-relative path), line (integer line in the new file, or null), severity (blocker, major or minor), category (one word: bug, security, tests, lean ...), issue (what is wrong, with the concrete case), suggested_fix and detected_pattern (a short-slug).`;
      await launchClaude(wt, `/ponytail-review ${about} ${save('ponytail-review')} Severity: Must fix = blocker, Should fix = major, Nice to have = minor.`, `${name} ponytail-review`);
      await launchClaude(wt, `Use the code-review skill to review ${about} ${save('code-review')} Severity: important = major (blocker if it breaks production, loses data or opens a security hole), pre_existing and nit = minor.`, `${name} code-review`);
      return { ok: true, folder: wt };
    } },
    { method: 'POST', path: '/api/prs/decide', scope: 'sprint', handler: async ({ b }) => {
      const repo = String(b.repo ?? ''), id = Number(b.id), decision = String(b.decision ?? '');
      const host = services.codeHost();
      if (!host.decisions.includes(decision) || !(id > 0) || !Number.isInteger(id)) throw httpError(400, 'Needs repo, id and a decision: approve, request-changes or decline.');
      const clone = (await codeHostClones()).find(c => c.folder === repo);
      if (!clone) throw httpError(400, `${repo} is not a ${services.codeHost().name} clone in ${root()}.`);
      await host.decidePr(clone.ref, id, decision).catch(e => { throw httpError(502, e.message); });
      return { ok: true };
    } },
    { method: 'POST', path: '/api/prs/post', scope: 'sprint', handler: async ({ b }) => {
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
