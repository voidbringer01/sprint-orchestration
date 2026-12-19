// What belongs to a ticket, in one answer: its plan files, branches and worktrees, PRs, CI builds, deploy jobs, Claude
// sessions, the notes that mention it and its wiki pages. Built from the services that already know each part; nothing is stored.
import { basename } from 'node:path';
import { keyNum } from '../project.mjs';

export function createLinks({ ticketRepos, withRemotes, sessionsByKey, ci, notesFor, pagesFor }) {
  /** full = also the APIs for merged branches (the ticket page); remote = false asks no outside service (no PRs, builds). */
  async function linksOf(sprint, t, { full = false, remote = true } = {}) {
    const repos = await ticketRepos(t);
    const remotes = remote ? await withRemotes(repos, full) : [];
    const withBranch = repos.map((r, i) => ({ r, rm: remotes[i] })).filter(x => x.r.state.branch);
    const deploys = repos.flatMap(r => {
      const job = ci().repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin)?.deploy;
      return job ? [{ repo: r.name, job }] : [];
    });
    return {
      key: t.key,
      plan: { path: t.planPath ?? null, testPlan: t.testPlanPath ?? null, release: t.releasePath ?? null },
      repos: withBranch.map(({ r }) => ({ name: r.name, branch: r.state.branch, worktree: r.state.worktree ?? null, stage: r.state.stage })),
      prs: withBranch.flatMap(({ r, rm }) => (rm?.status?.prs ?? []).map(p => ({ repo: r.name, id: p.id, state: p.state, url: p.url }))),
      builds: withBranch.flatMap(({ r, rm }) => (rm?.jenkins ? [{ repo: r.name, job: rm.jenkins.job, state: rm.jenkins.last?.state ?? null, url: rm.jenkins.last?.url ?? rm.jenkins.job }] : [])),
      deploys,
      sessions: (sessionsByKey(sprint).get(keyNum(t.key)) ?? []).map(s => ({ id: s.id, title: s.title || s.firstPrompt?.split('\n')[0] || s.id, state: s.state })),
      notes: await notesFor(t.key),
      pages: pagesFor(sprint.n, t.key),
    };
  }

  return { linksOf };
}
