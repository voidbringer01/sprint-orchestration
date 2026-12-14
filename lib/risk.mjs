// Why a ticket is stuck: its workflow facts → reasons, each with since when (when HQ knows) and the ticket tab that
// unblocks it. Pure. Limits are working days (Mon–Fri).

export const RISK_LIMITS = { review: 2, idle: 3, sprintEnd: 2 };

const STATUS_KINDS = ['ticket.status', 'hq.ticket.status', 'hq.tracker.transition'];
const CI_KINDS = ['ci.failed', 'ci.stopped'];
export const RISK_KINDS = [...STATUS_KINDS, ...CI_KINDS, 'pr.changes'];

const QUESTIONS = { label: 'Answer the questions', tab: 'questions' };

// shortcut: weekends only, no holidays; add a holiday list if Mondays after a holiday flag false alarms.
/** Whole Mon–Fri days from the day of `from` to the day of `to`; 0 when `to` is not later. */
export function workdays(from, to) {
  const day = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  let n = 0;
  for (const d = day(from), end = day(to); d < end;) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() % 6) n++;
  }
  return n;
}

/**
 * facts: factsOf() of lib/workflow.mjs; events: this ticket's logged events, newest first; sprintEnd: YYYY-MM-DD.
 * → [{ reason, text, since: ISO | null, next: { label, tab } }]
 */
export function risksOf(f, { now = new Date(), events = [], sessionsLastAt = null, sprintEnd = null, limits = RISK_LIMITS } = {}) {
  if (f.done) return [];
  const newest = (kinds, repo) => events.find(e => kinds.includes(e.kind) && (!repo || e.repo === repo))?.at ?? null;
  const out = [];
  const add = (reason, text, since, next) => out.push({ reason, text, since, next });

  if (f.status === 'blocked') add('blocked', 'Blocked', newest(STATUS_KINDS), f.openQuestions ? QUESTIONS : { label: 'Open the plan', tab: 'plan' });
  for (const r of f.repos) {
    const p = r.pr?.state === 'OPEN' ? r.pr : null;
    if (['FAILED', 'STOPPED'].includes(r.ci)) add('ci', `${r.name}: CI ${r.ci.toLowerCase()}`, newest(CI_KINDS, r.name), { label: 'Fix the build', tab: 'repos' });
    if (p?.changes) add('changes', `${r.name}: changes requested`, newest(['pr.changes'], r.name), { label: 'Answer the review', tab: 'repos' });
    else if (p && !p.approvals && !p.comments && p.created && workdays(p.created, now) >= limits.review)
      add('review', `${r.name}: PR not reviewed yet`, p.created, { label: 'Ask for a review', tab: 'repos' });
  }
  if (f.openQuestions) add('question', `${f.openQuestions} open question${f.openQuestions === 1 ? '' : 's'}`, null, QUESTIONS);
  if (f.status === 'in progress') {
    const times = [sessionsLastAt, ...f.repos.map(r => r.lastCommit)].filter(Boolean);
    const last = times.length ? new Date(Math.max(...times.map(t => Date.parse(t)))).toISOString() : null;
    if (!last) add('idle', 'In progress, no commit or session yet', null, { label: 'Continue the work', tab: 'plan' });
    else if (workdays(last, now) >= limits.idle) add('idle', 'No commit or session lately', last, { label: 'Continue the work', tab: 'plan' });
  }
  if (sprintEnd && workdays(now, `${sprintEnd}T00:00`) <= limits.sprintEnd && !f.repos.some(r => ['OPEN', 'MERGED'].includes(r.pr?.state)))
    add('sprintEnd', `Sprint ends ${sprintEnd}, no pull request yet`, null, { label: 'Open the PRs', tab: 'repos' });
  return out;
}
