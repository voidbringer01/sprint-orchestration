// The issue tracker as the sprint pages use it: its sprints, board drift, a ticket's status and comments.
import { createIssueImport, checkSource } from './issue-import.mjs';
import { driftOf } from '../tracker/index.mjs';
import { boardConfig, isLocalKey, isKanban, keyNum, projectKey } from '../project.mjs';
import { isDone } from '../checks.mjs';

// A repository backlog has no sprint membership or progress semantics. Only compare
// tickets explicitly linked by intake, regardless of assignment or board mode.
async function linkedDrift(tr, tickets, fresh) {
  const linked = tickets.filter(t => t.issueUrl);
  const results = await Promise.all(linked.map(async t => {
    const key = t.key;
    try {
      checkSource(tr, t);
      const issue = await tr.issue(key, { fresh });
      const done = isDone(t), closed = issue.category === 'done';
      const hint = closed === done ? null : closed ? 'Closed remotely, unfinished locally' : 'Open remotely, done locally';
      return { key, board: t.status, tracker: issue.status, category: issue.category, closureReason: issue.closureReason, hint };
    } catch (e) { return { key, error: e.message }; }
  }));
  const status = [], unavailable = [];
  for (const result of results) (result.error ? unavailable : status).push(result);
  return { configured: true, name: tr.name, kanban: isKanban(), linked: true,
    drift: { missing: [], extra: [], status, unavailable } };
}

export function createTrackerViews({ hq, tracker, trackerName, trackerConfigured, httpError }) {
  const notSetUp = () => httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');

  /** Active and future sprints from the tracker with my tickets, for the Plan next sprint dialog; [] when not set up. */
  const sprints = () => (trackerConfigured() && tracker().capabilities?.sprints !== false ? tracker().sprints(projectKey()).catch(e => ({ error: e.message })) : Promise.resolve([]));

  /** The board against the tracker's active sprint, or with the Kanban method its Kanban board. */
  async function drift(sprint, { fresh = false } = {}) {
    if (!trackerConfigured()) return { configured: false, name: trackerName() };
    const kanban = isKanban();
    const tickets = sprint.tickets.filter(t => !isLocalKey(t.key));
    if (tracker().capabilities?.linkedIssues) return linkedDrift(tracker(), tickets, fresh);
    if (tracker().capabilities?.sprints === false && !(kanban && tracker().capabilities.kanban)) return { configured: true, name: trackerName(), supported: false };
    if (kanban && !tracker().capabilities.kanban) return { configured: true, name: trackerName(), kanban, error: `${trackerName()} cannot read a Kanban board yet, so the board is not compared with it.` };
    try {
      const g = kanban ? await tracker().kanban(projectKey(), { doneDays: boardConfig().keepDoneDays, keys: tickets.filter(x => !isDone(x)).map(x => x.key), fresh }) : await tracker().activeSprint(projectKey(), { fresh });
      return { configured: true, name: trackerName(), kanban, sprint: g.sprint ?? null, board: g.board ?? null, browse: tracker().browseUrl(''),
        drift: driftOf(tickets.map(x => ({ key: x.key, title: x.plan?.title || x.title, status: x.status })), g, trackerName(), { kanban }) };
    } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
  }

  /** A ticket in the tracker: status, the transitions it offers now, and when HQ last posted release info or test results. */
  async function ticket(t, options = {}) {
    if (isLocalKey(t.key)) return { configured: false, local: true };
    if (!trackerConfigured()) return { configured: false, name: trackerName() };
    try {
      const tr = tracker();
      checkSource(tr, t);
      const writable = tr.capabilities?.writes !== false && (!tr.capabilities?.linkedIssues || !!t.issueUrl);
      const target = tr.capabilities?.linkedIssues ? tr.repository + '#' + keyNum(t.key) : undefined;
      const [i, comments, choices] = await Promise.all([tr.issue(t.key, options), tr.comments(t.key, options), writable ? tr.statusChoices(t.key) : []]);
      const posted = kind => comments.filter(c => c.text.includes(kind)).map(c => c.createdAt).sort().at(-1) ?? null;
      return { configured: true, name: tr.name, url: tr.browseUrl(t.key), ...i, choices, writable, target, comments: tr.capabilities?.markdown ? comments : undefined,
        posted: { release: posted('RELEASE INFO:'), tests: posted('Test results (HQ)') } };
    } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
  }

  function writeClient(t, targetUrl) {
    if (!trackerConfigured()) throw notSetUp();
    const tr = tracker();
    checkSource(tr, t);
    if (tr.capabilities?.writes === false) throw httpError(409, 'This tracker is read-only.');
    if (tr.capabilities?.linkedIssues && !t.issueUrl) throw httpError(409, 'Link this ticket before posting to the tracker.');
    if ((tr.capabilities?.linkedIssues || targetUrl) && targetUrl !== tr.browseUrl(t.key))
      throw httpError(409, 'The target changed. Reopen the ticket and confirm the destination.');
    return tr;
  }

  async function comment(t, raw, targetUrl) {
    const tr = writeClient(t, targetUrl);
    const text = String(raw ?? '').trim();
    if (!text || text.length > 20_000) throw httpError(400, 'Comment must be 1–20000 characters.');
    await tr.addComment(t.key, text, () => tracker() === tr);
    return { ok: true, url: tr.browseUrl(t.key) };
  }

  async function transition(t, toStatusId, targetUrl) {
    const tr = writeClient(t, targetUrl);
    const to = (await tr.statusChoices(t.key)).find(c => c.id === toStatusId);
    if (!to) throw httpError(400, 'Not a transition the workflow offers for this ticket now.');
    if (tracker() !== tr) throw httpError(409, 'Tracker settings changed. Reopen the ticket.');
    await tr.transition(t.key, to.id, () => tracker() === tr);
    return { ok: true, status: to.name };
  }

  /** Mentions for the current user since ISO date/time; supported: false when the tracker has no capabilities.inbox. */
  async function mentions(since, { fresh = false } = {}) {
    if (!trackerConfigured()) return { configured: false, name: trackerName(), mentions: [], supported: false };
    const tr = tracker();
    if (!tr.capabilities.inbox) return { configured: true, name: tr.name, mentions: [], supported: false };
    try { return { configured: true, name: tr.name, mentions: await tr.mentions(projectKey(), since, { fresh }), supported: true }; }
    catch (e) { return { configured: true, name: tr.name, mentions: [], supported: true, error: e.message }; }
  }

  const intake = createIssueImport({ hq, tracker, trackerConfigured, httpError });
  async function recoveryStatus(t) {
    if (isLocalKey(t.key)) return 'Local ticket';
    if (!trackerConfigured()) return 'Tracker not configured';
    const tr = tracker();
    checkSource(tr, t);
    const issue = await tr.issue(t.key, { fresh: true });
    return tr.name + ' · ' + (issue.status || 'unknown');
  }
  return { sprints, drift, ticket, comment, transition, mentions, intake, recoveryStatus };
}
