// The scheduler's jobs for the outside services: the tracker's sprint, open PRs, and the PRs and CI builds of ticket
// branches. Each asks past the caches, so pages find the new answers there, and calls changed() only when one differs.
import { isDone } from '../checks.mjs';

// The adapters' cache time: a longer wait would let open pages ask the services in between.
const EVERY_MS = 5 * 60_000;

export function createPolls({ verify, currentSprint, codeHost, ci, trackerConfigured, trackerDrift, prList, ticketRepos, withRemotes, changed }) {
  /**
   * Compares a job's answers, [[name, answer | { error }]], with its last ones. An error is never a change. The job has
   * failed when none of `answers` came through; `extra` ones do not count for that. A first answer is a change, because
   * open pages may show an older one.
   */
  function comparer() {
    const seen = new Map();
    return (answers, extra = []) => {
      let news = false;
      for (const [name, answer] of [...answers, ...extra].filter(([, a]) => !a.error)) {
        const json = JSON.stringify(answer);
        news ||= seen.get(name) !== json;
        seen.set(name, json);
      }
      if (news) changed();
      if (answers.length && answers.every(([, a]) => a.error)) throw new Error(answers[0][1].error);
    };
  }
  const compare = { tracker: comparer(), prs: comparer(), builds: comparer() };

  const trackerSprint = async sprint => compare.tracker([['sprint', await trackerDrift(sprint, { fresh: true })]]);

  async function openPrs(sprint) {
    const d = await prList(sprint, { fresh: true });
    const failed = new Map(d.errors.map(e => [e.repo, e]));
    compare.prs(
      d.repos.map(repo => [repo, failed.get(repo) ?? d.prs.filter(p => p.repo === repo).map(({ jenkins, review, job, ...pr }) => pr)]),
      d.prs.filter(p => p.jenkins?.last).map(p => [`ci ${p.name}`, p.jenkins.last]));
  }

  async function branchBuilds(sprint) {
    const host = [], builds = [];
    await Promise.all(sprint.tickets.filter(t => !isDone(t)).map(async t => {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, false, { fresh: true });
      await verify?.(t.key, repos, remotes);
      remotes.forEach((rm, i) => {
        const name = `${repos[i].name} ${repos[i].state.branch}`, status = rm?.status;
        if (status) host.push([name, status.buildsError ? { error: status.buildsError } : status]);
        if (rm?.jenkins?.last) builds.push([`ci ${name}`, rm.jenkins.last]);
      });
    }));
    if (host.length) compare.builds(host, builds); else compare.builds(builds);
  }

  const job = (id, label, service, enabled, poll) => ({ id, label, service, enabled, everyMs: () => EVERY_MS,
    run: async () => { const sprint = currentSprint(); if (sprint) await poll(sprint); } });
  return [
    job('tracker', 'Tracker comparison', 'tracker', trackerConfigured, trackerSprint),
    job('prs', 'Open pull requests', 'code-host', () => codeHost().configured(), openPrs),
    job('builds', 'Branch PRs and builds', 'code-host', () => codeHost().configured() || ci().configured(), branchBuilds),
  ];
}
