// The standup of a sprint: gathers what changed since a day, and has an agent reword the lines to say.
import { basename, join } from 'node:path';
import { STANDUP_KINDS, TALK_KINDS, answeredSince, lastWorkday, reworded, standupMarkdown, standupTalk, talkFacts } from '../standup.mjs';
import { commitsSince, filesAt } from '../git.mjs';
import { groupByPerson, parsePlan } from '../parse.mjs';
import { keyNum, sprintDir } from '../project.mjs';
import { standupPrompt } from '../prompts.mjs';

// Runs are kept per ticket; the standup's have this instead of a ticket key.
const RUNS = 'standup';

/** The agent's wording of the lines, when a run made one, and the newest run. */
export function wordingOf(all, about, talk) {
  const runs = all.filter(r => r.about === about), written = runs.find(r => r.ok && r.talk), [last] = runs;
  return {
    reworded: written ? { ...reworded(talk, written), agent: written.agent, model: written.model, at: written.finishedAt } : null,
    run: last ? { id: last.id, about, running: !last.finishedAt, error: last.ok ? null : last.error } : null };
}

export function createStandup({ hq, events, headless, lastBuild, sessionsByKey, ticketRepos }) {
  async function gather(sprint, asked) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked ?? '') ? asked : lastWorkday().toLocaleDateString('sv-SE');
    const since = new Date(`${day}T00:00:00`); // local midnight
    const iso = since.toISOString();
    const byKey = sessionsByKey(sprint);
    const withPlan = sprint.tickets.filter(t => t.md);
    // A review or a failed CI from before the day still decides what comes next.
    const earlier = new Date(since - 14 * 864e5).toISOString();
    const logged = (await events.read({ since: earlier, kinds: TALK_KINDS, limit: 2000 })).reverse();
    const plansThen = new Map((await filesAt(hq, withPlan.map(t => t.planPath), iso)).map((md, i) => [withPlan[i], md]));
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t), before = plansThen.get(t) ?? null;
      // A branch whose tip is older than the day has nothing since: no git process for it.
      const commits = (await Promise.all(repos.filter(r => r.state.ref && !(Date.parse(r.state.lastCommit?.date) < since)).map(async r =>
        ({ repo: r.name, subjects: await commitsSince(r.path, r.state.ref, r.state.baseRef, iso).catch(() => []) }))))
        .filter(c => c.subjects.length);
      const ss = (byKey.get(keyNum(t.key)) ?? []).filter(s => s.lastAt >= iso);
      const own = logged.filter(e => e.key === t.key);
      return {
        key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status,
        statusBefore: before == null ? null : parsePlan(before).status,
        commits, answered: (t.plan?.questions ?? []).filter(x => answeredSince(x, day)).map(x => x.text),
        sessions: ss.map(s => ({ agent: s.agent, title: s.title, state: s.state })), build: lastBuild(ss),
        logged: own.filter(e => e.at >= iso && STANDUP_KINDS.includes(e.kind)).map(e => e.text), events: own,
      };
    }));
    const people = groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map(x => ({ ...x, key: t.key }))))
      .filter(g => g.person !== 'Unassigned' && /^\p{Lu}/u.test(g.person))
      .map(g => { const open = g.questions.filter(x => x.open); return { person: g.person, open: open.length, keys: [...new Set(open.map(x => x.key))] }; });
    const facts = { sprint: sprint.title.split(/\s+—\s+/)[0], since, now: new Date(), tickets, people };
    return { day, facts, talk: standupTalk(facts), about: `Standup ${facts.sprint} · ${facts.now.toLocaleDateString('sv-SE')} · since ${day}` };
  }

  /** The page: HQ's lines, the agent's wording of them when there is one for this day, and the newest run. */
  async function view(sprint, asked) {
    const { day, facts, talk, about } = await gather(sprint, asked);
    return { since: day, markdown: standupMarkdown(facts), talk, ...wordingOf(headless.list(RUNS), about, talk) };
  }

  async function subject(sprint, asked) {
    const { talk, about } = await gather(sprint, asked), dir = join(hq, sprintDir(sprint.n));
    return { key: RUNS, subject: { r: { name: basename(dir), path: dir, state: { worktree: dir } }, about, url: null, facts: talkFacts(talk), promptWith: () => standupPrompt(talk) } };
  }

  return {
    view,
    draft: async (sprint, asked) => headless.draft(await subject(sprint, asked), { kind: 'standup' }, sprint),
    start: async (sprint, b) => headless.start(await subject(sprint, b.since), { ...b, kind: 'standup' }, sprint),
    stop: id => headless.stop(RUNS, id),
  };
}
