import { state, tHref, kanban as kanbanNow, menuTickets, recentTickets } from './core.js';
import { agentsOn, isOn } from '../../shell/features.js';
import { board } from './board.js';
import { linked, ticket } from './ticket.js';
import { questionsPage, flowPage, syncPage, reposPage } from './pages.js';
import { standupPage } from './standup.js';
import { experimentsPage, reviewPage } from './sprint-review.js';
import { prsPage } from './prs.js';
import { findingsPage, newFindingDialog } from './findings.js';
import { init, fetchNow, rescanNow } from './live.js';
import { sessionDialog, newWorkDialog, newSprintDialog, addTicketDialog, commitDialog } from './dialogs.js';

let palette = { tickets: [], questions: [], repos: [], aliases: [] };
const kanban = ctx => ctx.settings?.instance?.method === 'kanban';
const fmt = iso => new Date(`${iso}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });
const DAY = 86_400_000;
const sprintDates = () => (String(palette.title ?? '').match(/\d{4}-\d{2}-\d{2}/g) ?? []).slice(0, 2);

function context() {
  if (kanbanNow()) return state.n ? 'Kanban board' : 'No board';
  if (!state.n) return 'No sprint';
  const [from, to] = sprintDates();
  if (!to) return '';
  const left = Math.ceil((new Date(`${to}T23:59:59`) - Date.now()) / DAY);
  return `${fmt(from)} – ${fmt(to)} · ${left > 0 ? `${left} day${left > 1 ? 's' : ''} left` : 'ended'}`;
}

function progress() {
  const [from, to] = sprintDates();
  if (kanbanNow() || !to) return null;
  const start = new Date(`${from}T00:00:00`), end = new Date(`${to}T00:00:00`).getTime() + DAY;
  return Math.min(1, Math.max(0, (Date.now() - start) / (end - start)));
}

export default {
  id: 'sprint',
  title: 'Sprint',
  icon: 'sprint',
  context,
  progress,
  init,
  async menu(ctx) {
    palette = await ctx.api(`/api/palette?sprint=${state.n ?? ''}`).catch(() => palette);
    const open = palette.questions.length;
    const tickets = menuTickets(palette.tickets);
    return [
      { label: 'Overview', items: [
        { label: 'Board', href: '#/sprint', icon: 'board', count: palette.tickets.length || null },
        { label: 'Questions', href: '#/sprint/questions', icon: 'question', count: open || null, warn: open > 0 },
        { label: 'Pull requests', href: '#/sprint/prs', icon: 'pr' },
        ...palette.findings == null ? [] : [{ label: 'Findings', href: '#/sprint/findings', icon: 'search', count: palette.findings || null }],
      ] },
      { label: 'My tickets', fold: true, items: tickets.open },
      ...tickets.done.length ? [{ label: 'Done', fold: true, closed: true, count: tickets.done.length, items: tickets.done }] : [],
      { label: kanban(ctx) ? 'Board tools' : 'Sprint tools', items: [
        { label: 'Standup', href: '#/sprint/standup', icon: 'standup' },
        { label: kanban(ctx) ? 'Delivered' : 'Sprint review', href: '#/sprint/review', icon: 'review' },
        { label: 'Flow', href: '#/sprint/flow', icon: 'history' },
        { label: 'Repositories', href: '#/sprint/repos', icon: 'repo' },
        ...['releaseanalysis', 'versionlookup'].some(id => isOn(ctx.settings, id)) ? [{ label: 'Experimental', href: '#/sprint/experiments', icon: 'experiment' }] : [],
      ] },
    ];
  },
  pages: { board, t: ticket, linked, questions: questionsPage, prs: prsPage, findings: findingsPage, standup: standupPage, review: reviewPage, flow: flowPage, experiments: experimentsPage, repos: reposPage, sync: syncPage },
  pageTitles: { board: 'Board', t: 'Ticket', questions: 'Questions', prs: 'Pull requests', findings: 'Findings', standup: 'Standup', review: 'Sprint review', flow: 'Flow', experiments: 'Experimental', repos: 'Repositories', sync: 'Sync' },
  commands(ctx) {
    const go = hash => () => ctx.go(hash);
    return [
      ...recentTickets().flatMap(key => {
        const t = palette.tickets.find(x => x.key === key), here = `${location.hash}/`.startsWith(tHref(key, ''));
        return t && !here ? [{ label: `${key} · ${t.title}`, recent: true, run: go(tHref(key)) }] : [];
      }),
      ...palette.tickets.flatMap(t => [
        ...[['Plan', 'plan'], ['Timeline', 'timeline'], ['Changes', 'changes'], ['Repos', 'repos'], ['Sessions', 'sessions']].map(([v, tab]) =>
          ({ label: `${t.key} · ${v}`, hint: t.title, run: go(tHref(t.key, tab)) })),
        ...agentsOn(ctx.settings) ? [{ label: `Start session · ${t.key}`, hint: t.title, run: () => sessionDialog({ key: t.key }) }] : [],
      ]),
      { label: 'New work', run: newWorkDialog },
      ...palette.findings == null ? [] : [{ label: 'Save a finding', hint: 'a problem outside the active ticket', run: newFindingDialog }],
      ...kanban(ctx) ? [{ label: 'Add tickets to the board', run: () => addTicketDialog() }]
        : [{ label: 'Plan next sprint', run: () => newSprintDialog() }, { label: 'Add tickets to this sprint (scope change)', run: () => addTicketDialog() }],
      { label: 'Fetch all now', hint: 'git fetch, every repo', run: () => fetchNow() },
      { label: 'Rescan local git now', hint: 'also re-asks the code host and CI', run: () => rescanNow() },
      { label: 'Commit plans…', hint: 'changed plan files in the HQ repo', run: () => commitDialog() },
      ...(palette.aliases ?? []).map(a => ({ label: a.label, hint: a.hint, run: go(tHref(a.key, a.tab)) })),
      ...palette.questions.map(q => ({ label: q.text.replace(/[*`]/g, ''), hint: `${q.key}${q.who ? ` · ${q.who}` : ''}`, run: go(tHref(q.key, 'questions')) })),
      ...palette.repos.map(r => ({ label: `Repo ${r}`, run: () => { state.filters.repos = r; state.filters.reposAll = true; ctx.go('#/sprint/repos'); } })),
    ];
  },
};
