// Which server events pop up as notifications on the sprint page, and how. Pure, so node tests it.

const NOTIFY = {
  'session.waiting': { tab: 'sessions' },
  'session.approval': { tab: 'sessions' },
  'agent.run.done': { tab: 'sessions', tone: 'ok' },
  'agent.run.failed': { tab: 'sessions', tone: 'error' },
  'standup.ready': { href: '#/sprint/standup', tone: 'ok' },
  'standup.failed': { href: '#/sprint/standup', tone: 'error' },
  'sprint-review.ready': { href: '#/sprint/review', tone: 'ok' },
  'sprint-review.failed': { href: '#/sprint/review', tone: 'error' },
  'investigate.ready': { href: '#/sprint/findings', tone: 'ok' },
  'investigate.failed': { href: '#/sprint/findings', tone: 'error' },
  'security.ready': { href: '#/sprint/prs', tone: 'ok' },
  'security.failed': { href: '#/sprint/prs', tone: 'error' },
  'guide.ready': { href: '#/sprint/repos', tone: 'ok' },
  'guide.failed': { href: '#/sprint/repos', tone: 'error' },
  'claude.run.verified': { tab: 'sessions', tone: 'ok' },
  'claude.run.unverified': { tab: 'sessions', tone: 'error' },
  'pipeline.stopped': { tab: 'next', tone: 'error', body: 'Resume it from the ticket' },
  'pipeline.skipped': { tab: 'next' },
  'claude.run.done': { tab: 'sessions', tone: 'ok' },
  'claude.run.failed': { tab: 'sessions', tone: 'error' },
  'local.build.passed': { tab: 'sessions', tone: 'ok' },
  'local.build.failed': { tab: 'sessions', tone: 'error' },
  'release.passed': { tab: 'repos', tone: 'ok' },
  'release.failed': { tab: 'repos', tone: 'error' },
  'release.unknown': { tab: 'repos' },
  'ci.failed': { tab: 'repos', tone: 'error' },
  'pr.commented': { tab: 'repos', body: 'Address PR comments starts a session with them' },
  'pr.changes': { tab: 'repos', tone: 'error' },
  'pr.approved': { tab: 'repos', tone: 'ok' },
  'pr.merged': { tab: 'repos', tone: 'ok', body: 'Clean up its worktree from the Repos tab' },
  'pr.declined': { tab: 'repos', tone: 'error' },
  'ticket.status': { tab: 'next' },
  'sprint.ready': { href: '#/sprint', body: 'Pick it in the sprint list of the Sprint menu.' },
  'fetch.done': { href: '#/sprint/sync', tone: 'ok' },
  'fetch.failed': { href: '#/sprint/sync', tone: 'error' },
};

export const NOTIFY_KINDS = Object.keys(NOTIFY);

/** { title, body, href, tone } for an event worth a notification, else null. ticketHref(key, tab) builds ticket links. */
export function notification(ev, ticketHref) {
  const n = NOTIFY[ev?.kind];
  if (!n) return null;
  return {
    title: ev.key ? `${ev.key} · ${ev.text}` : ev.text,
    body: n.body ?? '',
    href: n.href ? [n.href, ev.error ?? ev.page].filter(Boolean).join('/') : (ev.key ? ticketHref(ev.key, n.tab) : ''),
    tone: n.tone ?? '',
  };
}

/** One notification for what happened while no HQ page was open; null when nothing did. */
export function awaySummary(events) {
  const worth = events.filter(e => NOTIFY[e.kind]);
  if (!worth.length) return null;
  const shown = worth.slice(0, 3).map(e => (e.key ? `${e.key}: ${e.text}` : e.text));
  return {
    title: `${worth.length} thing${worth.length > 1 ? 's' : ''} happened while you were away`,
    body: shown.join(' · ') + (worth.length > 3 ? ` · +${worth.length - 3} more on Today` : ''),
    href: '#/today',
    tone: worth.some(e => NOTIFY[e.kind].tone === 'error') ? 'error' : '',
  };
}
