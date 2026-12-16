import { state, tHref, kn, kanban as kanbanNow } from './core.js';
import { isOn } from '../../shell/features.js';
import { board } from './board.js';
import { linked, ticket } from './ticket.js';
import { questionsPage, standupPage, reviewPage, sessionsPage, syncPage, reposPage, usagePage } from './pages.js';
import { prsPage } from './prs.js';
import { agentsPage } from './agents.js';
import { init, fetchNow, rescanNow } from './live.js';
import { sessionDialog, newSprintDialog, addTicketDialog, commitDialog } from './dialogs.js';

let palette = { tickets: [], questions: [], repos: [], aliases: [] };
const kanban = ctx => ctx.settings?.instance?.method === 'kanban';
const short = s => String(s ?? 'planned').split(/\s+[—–-]\s+/)[0].trim();
const fmt = iso => new Date(`${iso}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });

function context() {
  if (kanbanNow()) return state.n ? 'Kanban board' : 'No board';
  const dates = String(palette.title ?? '').match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  const parts = [state.n ? `Sprint ${state.n}` : 'No sprint'];
  if (dates.length >= 2) {
    parts.push(`${fmt(dates[0])} – ${fmt(dates[1])}`);
    const left = Math.ceil((new Date(`${dates[1]}T23:59:59`) - Date.now()) / 86_400_000);
    parts.push(left > 0 ? `${left} day${left > 1 ? 's' : ''} left` : 'ended');
  }
  return parts.join(' · ');
}

export default {
  id: 'sprint',
  title: 'Sprint',
  icon: 'sprint',
  context,
  init,
  async menu(ctx) {
    palette = await ctx.api(`/api/palette?sprint=${state.n ?? ''}`).catch(() => palette);
    const open = palette.questions.length;
    return [
      { label: 'Sprint', items: [
        { label: 'Board', href: '#/sprint', count: palette.tickets.length || null },
        { label: 'Questions', href: '#/sprint/questions', count: open || null, warn: open > 0 },
        { label: 'Pull requests', href: '#/sprint/prs' },
        { label: 'Standup', href: '#/sprint/standup' },
        { label: kanban(ctx) ? 'Delivered' : 'Sprint review', href: '#/sprint/review' },
        { label: 'Repos', href: '#/sprint/repos' },
        ...(isOn(ctx.settings, 'claude') || isOn(ctx.settings, 'codex')) ? [{ label: 'Agents', href: '#/sprint/agents' }, { label: 'Sessions', href: '#/sprint/sessions' }] : [],
        ...isOn(ctx.settings, 'claude') ? [{ label: 'Claude usage', href: '#/sprint/usage' }] : [],
        { label: 'Sync', href: '#/sprint/sync' },
      ] },
      { label: 'My tickets', items: palette.tickets.map(t => ({ label: `${kn(t.key)} ${t.title}`, href: `#/sprint/t/${kn(t.key)}`, count: short(t.status) })) },
    ];
  },
  pages: { board, t: ticket, linked, questions: questionsPage, prs: prsPage, standup: standupPage, review: reviewPage, repos: reposPage, agents: agentsPage, sessions: sessionsPage, sync: syncPage, usage: usagePage },
  pageTitles: { board: 'Board', t: 'Ticket', questions: 'Questions', prs: 'Pull requests', standup: 'Standup', review: 'Sprint review', repos: 'Repos', agents: 'Agents', sessions: 'Sessions', sync: 'Sync', usage: 'Claude usage' },
  commands(ctx) {
    const go = hash => () => ctx.go(hash);
    return [
      ...palette.tickets.flatMap(t => [
        ...[['Timeline', 'timeline'], ['Changes', 'changes'], ['Repos', 'repos'], ['Sessions', 'sessions']].map(([v, tab]) =>
          ({ label: `${t.key} · ${v}`, hint: t.title, run: go(tHref(t.key, tab)) })),
        ...(isOn(ctx.settings, 'claude') || isOn(ctx.settings, 'codex')) ? [{ label: `Start session · ${t.key}`, hint: t.title, run: () => sessionDialog({ key: t.key }) }] : [],
      ]),
      ...kanban(ctx) ? [{ label: 'Add tickets to the board', run: () => addTicketDialog() }]
        : [{ label: 'Plan next sprint', run: () => newSprintDialog() }, { label: 'Add tickets to this sprint (scope change)', run: () => addTicketDialog() }],
      { label: 'Fetch all now', hint: 'git fetch, every repo', run: () => fetchNow() },
      { label: 'Rescan local git now', hint: 'also re-asks Bitbucket and Jenkins', run: () => rescanNow() },
      { label: 'Commit plans…', hint: 'changed plan files in the HQ repo', run: () => commitDialog() },
      ...(palette.aliases ?? []).map(a => ({ label: a.label, hint: a.hint, run: go(tHref(a.key, a.tab)) })),
      ...palette.questions.map(q => ({ label: q.text.replace(/[*`]/g, ''), hint: `${q.key}${q.who ? ` · ${q.who}` : ''}`, run: go(tHref(q.key, 'questions')) })),
      ...palette.repos.map(r => ({ label: `Repo ${r}`, run: () => { state.filters.repos = r; state.filters.reposAll = true; ctx.go('#/sprint/repos'); } })),
    ];
  },
};
