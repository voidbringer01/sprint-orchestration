// A ticket branch on the code host and in CI, per repo, in the shapes the board and ticket page show. Gets the ports
// as getters, so it always talks to the clients built from the current settings.
import { basename } from 'node:path';

export function createRemote({ codeHost, ci, httpError, noteBuild = () => {} }) {
  /**
   * Code host links for a pushed ticket branch; with a token also its PRs and commit statuses, and its CI job's last build.
   * withMerged=false skips the APIs for merged branches (the board: saves calls, the ticket view has them).
   * fresh = ask the services now instead of answering from their caches.
   */
  async function remoteOf(st, withMerged = true, folder = null, fresh = false) {
    const host = codeHost(), build = ci();
    const ref = host.repoOf(st.origin);
    if (!ref || !st.branch || !st.hasRemote) return null;
    const ask = withMerged || st.stage !== 'merged';
    const job = build.branchJob(folder ?? ref.name, st.branch, st.origin);
    const [status, last] = await Promise.all([ask ? host.branchStatus(ref, st.branch, st.remoteSha, { fresh }) : null, job && ask ? build.lastBuild(job, { fresh, sha: st.remoteSha }) : null]);
    return { links: host.branchLinks(ref, st.branch), status, jenkins: job ? { job, last } : null };
  }

  /** One CI state per repo, in the code host's words: the branch's own CI build first, else the code host's commit statuses. */
  const J2B = { SUCCESS: 'SUCCESSFUL', FAILURE: 'FAILED', UNSTABLE: 'FAILED', ABORTED: 'STOPPED', RUNNING: 'INPROGRESS' };
  const ciState = rm => J2B[rm?.jenkins?.last?.state] ?? rm?.status?.builds?.[0]?.state ?? null;

  /** Remote status per repo; a merged PR also marks the stage merged (squash merges hide that from git). */
  async function withRemotes(repos, withMerged, { fresh = false } = {}) {
    const remotes = await Promise.all(repos.map(r => remoteOf(r.state, withMerged, basename(r.path), fresh)));
    remotes.forEach((rm, i) => {
      const { branch, remoteSha: sha } = repos[i].state;
      if (rm?.jenkins) noteBuild({ job: rm.jenkins.job, repo: repos[i].name, branch, sha }, rm.jenkins.last);
      if (rm?.status?.prs?.[0]?.state === 'MERGED' && repos[i].state.stage !== 'merged') Object.assign(repos[i].state, { stage: 'merged', mergedBy: 'pr' });
    });
    return remotes;
  }

  /**
   * The unresolved review comments of each repo's open PR: [{ repo, id, url, title, comments: [{ author, text, path, line, reply }] }];
   * { repo, error } for a repo whose PR or comments could not be read.
   */
  async function prCommentsOf(repos) {
    const out = await Promise.all(repos.map(async r => {
      const rm = await remoteOf(r.state, true, basename(r.path));
      if (rm?.status?.error) return { repo: r.name, error: rm.status.error };
      const pr = rm?.status?.prs?.[0];
      const ref = codeHost().repoOf(r.state.origin);
      if (!pr || pr.state !== 'OPEN' || !pr.comments || !ref) return null;
      let cs;
      try { cs = await codeHost().prComments(ref, pr.id); } catch (e) { return { repo: r.name, error: e.message }; }
      if (!cs?.length) return null;
      return { repo: r.name, id: pr.id, url: pr.url, title: pr.title ?? '',
        comments: cs.map(({ author, text, path, line, reply }) => ({ author, text, path: path ?? null, line: line ?? null, reply: !!reply })) };
    }));
    return out.filter(Boolean);
  }

  /** Prompt text with the unresolved review comments of each repo's open PR (capped to fit the prompt). */
  async function openPrComments(repos) {
    return (await prCommentsOf(repos)).filter(pr => !pr.error).map(pr => {
      const cs = pr.comments;
      const lines = cs.map(c => `${c.path ? `[${c.path}${c.line ? `:${c.line}` : ''}] ` : ''}${c.reply ? '(reply) ' : ''}${c.author}: ${c.text.replace(/\s+/g, ' ').slice(0, 400)}`);
      return `${pr.repo} PR #${pr.id} (${pr.url}), ${cs.length} open comment${cs.length > 1 ? 's' : ''}: ${lines.join(' || ')}`.slice(0, 2500);
    });
  }

  /** One prompt line per repo whose branch build fails on CI (stage, tests, log errors). */
  async function ciFailures(repos) {
    const out = await Promise.all(repos.map(async r => {
      const last = (await remoteOf(r.state, true, basename(r.path)))?.jenkins?.last;
      const build = ci();
      if (!last?.url || !build.isFailed(last.state)) return null;
      return build.failureSummary(r.name, last, await build.buildFailure(last.url).catch(() => null));
    }));
    return out.filter(Boolean);
  }

  /** The last CI build of a repo's ticket branch, and why it failed. */
  async function ciDetail(r) {
    const { job, last = null } = (await remoteOf(r.state, true, basename(r.path), true))?.jenkins ?? {};
    const build = ci();
    return { job, last, failure: last?.url && build.isFailed(last.state) ? await build.buildFailure(last.url) : null };
  }

  /** Queues a repo's artifact or deploy job for its base branch. */
  async function runCiJob(r, kind) {
    const base = r.state.baseRef?.replace(/^origin\//, '');
    if (!base) throw httpError(409, `${r.name} has no origin base branch — fetch first.`);
    return { ...await ci().runJob(basename(r.path), kind, base, r.state.origin), repo: r.name, branch: base };
  }

  return { remoteOf, ciState, withRemotes, prCommentsOf, openPrComments, ciFailures, ciDetail, runCiJob };
}
