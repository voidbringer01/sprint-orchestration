// Issue tracker port: one tracker per profile. Issue categories are todo | inprogress | done | null; dates YYYY-MM-DD;
// test/contracts/tracker.contract.mjs checks an adapter against the shapes. Add a vendor to TRACKERS.
// issue(key) also has `description`: a string in the tracker's own markup, '' when there is none.
// With capabilities.repositoryIssues, repository identifies the source and repositoryIssues({ mine, lookup, fresh })
// returns [{ number, title, labels, assignees }] for open issues or one explicit reference.
// Optional, with capabilities.inbox true: mentions(project, since, { fresh }) → comments that mention me since that ISO time,
// newest first: [{ id, key, title, text, by, url, at }], `at` an ISO time.
// Optional, with capabilities.create true: issueTypes(project) → [{ id, name, subtask }], and
// createIssue({ project, type, parent, summary, description }) → { key, url }: `type` is an id, `parent` the key for a sub-task type
// and null for the others, `description` Markdown.
// Optional, with capabilities.kanban true: kanban(project, { doneDays, keys, fresh }) → { board: { id, name }, issues } with the issues
// assigned to me on the project's Kanban board: every one not done, and the done ones that changed in the last doneDays (0: all)
// or are in keys (the local board's open tickets, so one done long ago is found, not reported missing).
// Optional, with capabilities.worklog true: worklogs(key, from, to) → my work log entries that started in [from, to), ISO
// times, never cached: [{ id, started, seconds }], `started` an ISO time; addWorklog(key, { started, seconds, comment }),
// comment in Markdown, may be empty.
import { createGithub } from './github.mjs';
import { createJira } from './jira.mjs';

export const TRACKER_PORT = ['name', 'capabilities', 'stats', 'configured', 'check', 'browseUrl', 'clearCache', 'me', 'issue', 'comments'];

// sprints and writes default to enabled for existing adapters. markdown opts into rendered ticket details.
export const TRACKERS = { jira: { label: 'Jira', create: createJira }, github: { label: 'GitHub Issues', create: createGithub } };

/** The adapter for `type`, or null for an unknown type. */
export function createTracker({ type = 'jira', url, user, token, board } = {}) {
  return TRACKERS[type]?.create({ url, user, token, board }) ?? null;
}

const STATUS_RANK = { planned: 0, 'in progress': 1, blocked: 1, pr: 2, done: 3 };
const boardWord = s => String(s ?? '').toLowerCase().split(/\s+[—–-]\s+/)[0].trim();

/**
 * Board vs the tracker's active sprint or Kanban board: tickets missing on either side, and statuses that disagree in a way
 * worth fixing. On a Kanban board a done ticket on one side only has just aged out of the other.
 */
export function driftOf(boardTickets, sprint, name = 'the tracker', { kanban = false } = {}) {
  const onBoard = new Map(boardTickets.map(t => [t.key, t]));
  const inTracker = new Map(sprint.issues.map(i => [i.key, i]));
  const status = boardTickets.flatMap(t => {
    const g = inTracker.get(t.key);
    if (!g) return [];
    const rank = STATUS_RANK[boardWord(t.status)];
    const hint = g.category === 'done' && rank !== 3 ? `done in ${name}, not on the board`
      : g.category === 'todo' && rank >= 1 ? `work started, ${name} still to do`
      : g.category === 'inprogress' && rank === 0 ? `in progress in ${name}, planned on the board` : null;
    return [{ key: t.key, board: boardWord(t.status), tracker: g.status, category: g.category, hint }];
  });
  return {
    missing: sprint.issues.filter(i => !onBoard.has(i.key) && !i.subtask && !(kanban && i.category === 'done')),
    extra: boardTickets.filter(t => !inTracker.has(t.key) && !(kanban && STATUS_RANK[boardWord(t.status)] === 3)).map(t => ({ key: t.key, title: t.title })),
    status,
  };
}
