// The sprint review: gathers what each ticket reached, and has an agent reword the lines to say.
import { basename, join } from 'node:path';
import { commitsSince } from '../git.mjs';
import { sprintDir } from '../project.mjs';
import { reviewTalkPrompt } from '../prompts.mjs';
import { goalOf, reviewMarkdown, reviewTalk } from '../review.mjs';
import { talkFacts } from '../standup.mjs';
import { wordingOf } from './standup.mjs';

// Runs are kept per ticket; the review's have this instead of a ticket key.
const RUNS = 'sprint-review';
const CI = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
  SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };

export function createSprintReview({ hq, headless, ticketRepos, withRemotes }) {
  async function gather(sprint) {
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, true);
      return {
        key: t.key, title: t.plan?.title || t.title, typeSp: t.typeSp, status: t.plan?.status ?? t.status,
        goal: goalOf(t),
        openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
        repos: await Promise.all(repos.map(async (r, i) => {
          const rm = remotes[i], p = rm?.status?.prs?.[0], last = rm?.jenkins?.last, b = rm?.status?.builds?.[0];
          const ci = last?.number ? { provider: last.workflow ? 'GitHub Actions' : 'Jenkins', label: `#${last.number}`, state: CI[last.state] ?? last.state, url: last.url }
            : b ? { provider: 'CI', label: `${String(b.name || 'build').split('/').pop()}${b.on === 'merge' ? ' (after merge)' : ''}`, state: CI[b.state] ?? b.state, url: b.url } : null;
          return {
            name: r.name, stage: r.state.stage, ci,
            pr: p ? { id: p.id, title: p.title, state: p.state, url: p.url } : null,
            commits: r.state.ref ? await commitsSince(r.path, r.state.ref, r.state.baseRef, '1970-01-02T00:00:00Z').catch(() => []) : [],
          };
        })),
      };
    }));
    const [name, dates] = sprint.title.split(/\s+—\s+/);
    return { facts: { sprint: name, dates, tickets }, talk: reviewTalk(tickets), about: `Sprint review ${name}` };
  }

  async function view(sprint) {
    const { facts, talk, about } = await gather(sprint);
    return { markdown: reviewMarkdown(facts), talk, ...wordingOf(headless.list(RUNS), about, talk) };
  }

  async function subject(sprint) {
    const { talk, about } = await gather(sprint), dir = join(hq, sprintDir(sprint.n));
    return { key: RUNS, subject: { r: { name: basename(dir), path: dir, state: { worktree: dir } }, about, url: null, facts: talkFacts(talk), promptWith: () => reviewTalkPrompt(talk) } };
  }

  return {
    view,
    draft: async sprint => headless.draft(await subject(sprint), { kind: 'standup' }, sprint),
    start: async (sprint, b) => headless.start(await subject(sprint), { ...b, kind: 'standup' }, sprint),
    stop: id => headless.stop(RUNS, id),
  };
}
