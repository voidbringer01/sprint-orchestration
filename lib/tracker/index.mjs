// Issue tracker port: one tracker per profile. Issue categories are todo | inprogress | done | null; dates YYYY-MM-DD;
// test/contracts/tracker.contract.mjs checks an adapter against the shapes. Add a vendor to TRACKERS.
// issue(key) also has `description`: a string in the tracker's own markup, '' when there is none.
// With capabilities.linkedIssues, compare only persisted source links via issue(key, { fresh }).
// Writes require that same link and a confirmed target URL. A client that awaits a preflight
// calls current() before sending addComment(key, text, current) or transition(key, id, current).
// Open issues have category null, closed issues have category done and may have a closureReason.
// With capabilities.repositoryIssues, repository identifies the source and repositoryIssues({ mine, lookup, fresh })
// returns [{ number, title, labels, assignees }] for open issues or one explicit reference.
// Optional, with capabilities.inbox true: mentions(project, since, { fresh }) → comments that mention me since that ISO time,
// newest first: [{ id, key, title, text, by, url, at }], `at` an ISO time.
// Optional, with capabilities.create true: issueTypes(project) → [{ id, name, subtask }], and
// With capabilities.product, search(text, project) → [{ key, summary, status, ... }] and
// delivery(key) → { status, sprint } (null when unscheduled). Product supports labels on creation.
// createIssue({ project, type, parent, summary, description, labels }) → { key, url }: `type` is an id, `parent` the key for a sub-task type
// and null for the others, `description` Markdown. Sub-task support is optional. Repository trackers
// also return number for local import and check current() before sending a queued creation request.
// Optional, with capabilities.kanban true: kanban(project, { doneDays, keys, fresh }) → { board: { id, name }, issues } with the issues
// assigned to me on the project's Kanban board: every one not done, and the done ones that changed in the last doneDays (0: all)
// or are in keys (the local board's open tickets, so one done long ago is found, not reported missing).
// Optional, with capabilities.worklog true: worklogs(key, from, to) → my work log entries that started in [from, to), ISO
// times, never cached: [{ id, started, seconds }], `started` an ISO time; addWorklog(key, { started, seconds, comment }),
// comment in Markdown, may be empty.
import { createGithub, githubRepository } from './github.mjs';
import { createJira } from './jira.mjs';

export const TRACKER_PORT = ['name', 'capabilities', 'stats', 'configured', 'check', 'browseUrl', 'clearCache', 'me', 'issue', 'comments'];

// sprints and writes default to enabled for existing adapters. markdown opts into rendered ticket details.
export const DEFAULT_TRACKER = 'jira';
export const TRACKERS = {
  jira: {
    label: 'Jira', create: createJira,
    fields: [
      { path: 'tracker.url', type: 'text', label: 'URL', placeholder: 'https://tracker.example.com' },
      { path: 'tracker.user', type: 'text', label: 'Account email', placeholder: 'leave empty for a tracker that needs only a token', help: 'Jira Cloud: the email of your Atlassian account. Jira Data Center: empty for a personal access token.' },
      { path: 'tracker.board', type: 'number', label: 'Board id', placeholder: 'empty: the project\'s first scrum or Kanban board', help: 'Jira: the number in the board URL (…/boards/42).' },
    ],
    secret: { name: 'TRACKER_TOKEN', label: 'API token', help: 'Jira Cloud: id.atlassian.com → Security → API tokens. Jira Data Center: Profile → Personal Access Tokens.' } },
  github: {
    label: 'GitHub Issues', create: createGithub,
    validateUrl: url => githubRepository(url) ? null : 'Enter a repository URL like https://github.com/owner/repo without the .git suffix.',
    text: 'Read linked issues and optionally post comments, close or reopen them.',
    fields: [{ path: 'tracker.url', type: 'text', label: 'Repository URL', placeholder: 'https://github.com/owner/repo' },
      { path: 'tracker.access', type: 'select', label: 'Issue access', options: [['read', 'Read only'], ['write', 'Read and write']] }],
    secret: { name: 'GITHUB_ISSUES_TOKEN', label: 'GitHub token',
      help: 'Limit a fine-grained token to this repository. Choose Issues read access by default or Issues read and write for posting comments and changing state.' },
  },
};

export const trackerTokenName = type => TRACKERS[type]?.secret?.name ?? TRACKERS[DEFAULT_TRACKER].secret.name;
export const trackerTokens = () => [...new Set(Object.keys(TRACKERS).map(trackerTokenName))];

// Workspace adapters without form metadata retain the original tracker fields and token.
export const trackerForms = () => Object.entries(TRACKERS).map(([id, t]) => ({
  id, label: t.label, text: t.text, fields: t.fields ?? TRACKERS[DEFAULT_TRACKER].fields,
  secret: t.secret ?? TRACKERS[DEFAULT_TRACKER].secret,
}));

/** The adapter for `type`, or null for an unknown type. */
export function createTracker({ type = DEFAULT_TRACKER, url, user, token, board, access } = {}) {
  return TRACKERS[type]?.create({ url, user, token, board, access }) ?? null;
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
