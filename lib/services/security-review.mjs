// Security reviews of pull requests: a background run in the review checkout of the PR. The one of a ticket's branch is an ordinary run of the
// ticket. A run counts against the ticket of the PR's branch, or against the PR itself when HQ knows no ticket for it.
import { repoDiff } from '../git.mjs';
import { securityPrompt } from '../prompts.mjs';
import { isPrKey } from '../run-rules.mjs';

export function createSecurityReviews({ on, prs, headless, httpError }) {
  async function subject(sprint, repo, id) {
    if (!on()) throw httpError(409, 'Security reviews are turned off in Settings.');
    const { pr, ticket, path, commit, worktree } = await prs.fetchHead(sprint, repo, id);
    const t = sprint.tickets.find(x => x.key === ticket) ?? { key: prs.reviewName(repo, pr.id), title: pr.title };
    const baseRef = `origin/${pr.destination}`, r = { name: repo, path, state: { branch: pr.source, baseRef, localSha: commit, worktree } };
    return { commit, t: { ...t, subject: { r, pr: pr.id, about: `Security review of ${repo} #${pr.id} at ${commit.slice(0, 7)}`, url: pr.url,
      promptWith: async () => securityPrompt(t, r, { diff: await repoDiff({ path, baseRef }, { ref: commit }) }) } } };
  }

  async function draft(sprint, repo, id) {
    const { t } = await subject(sprint, repo, id);
    return { ...await headless.draft(t, { kind: 'security' }, sprint), key: t.key };
  }

  async function start(sprint, b) {
    const { t, commit } = await subject(sprint, String(b.repo ?? ''), b.pr);
    await prs.checkOut(b.repo, b.pr, commit);
    return headless.start(t, { ...b, kind: 'security' }, sprint);
  }

  function stop(key, id) {
    if (!isPrKey(key)) throw httpError(400, 'Not a run of a pull request.');
    return headless.stop(key, id);
  }

  /** The newest finished run about a PR, whichever ticket HQ knew for it then. */
  function newest(repo, id, ticket) {
    if (!on()) return null;
    const runs = [ticket, prs.reviewName(repo, id)].flatMap(key => (key ? headless.list(key) : []));
    return runs.filter(r => r.kind === 'security' && r.ok && r.review && r.repo === repo && r.pr === Number(id)).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))[0] ?? null;
  }

  return { draft, start, stop, newest };
}
