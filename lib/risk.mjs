export const RISK_LIMITS = { review: 2, idle: 3, sprintEnd: 2 };

const CI_KINDS = ['ci.failed', 'ci.stopped', 'ci.passed', 'ci.running'];
const PR_KINDS = ['pr.changes', 'pr.approved', 'pr.opened'];
export const RISK_KINDS = ['hq.ticket.status', ...CI_KINDS, ...PR_KINDS];

const QUESTIONS = { label: 'Answer the questions', tab: 'questions' };

// shortcut: weekends only, no holidays; add a holiday list if Mondays after a holiday flag false alarms.
export function workdays(from, to) {
  const day = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  let n = 0;
  for (const d = day(from), end = day(to); d < end;) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() % 6) n++;
  }
  return n;
}

export function risksOf(f, { now = new Date(), events = [], sessionsLastAt = null, sprintEnd = null, limits = RISK_LIMITS } = {}) {
  if (f.done) return [];
  // The newest event of the kinds tells whether the logged episode is the current one; if it closed one, the age is unknown.
  const since = (kinds, opens, repo) => {
    const e = events.find(x => kinds.includes(x.kind) && (!repo || x.repo === repo));
    return e && opens(e) ? e.at : null;
  };
  const out = [];
  const add = (reason, text, at, next) => out.push({ reason, text, since: at, next });

  if (f.status === 'blocked')
    add('blocked', 'Blocked', since(['hq.ticket.status'], e => /→ blocked$/.test(e.text ?? '')), f.openQuestions ? QUESTIONS : { label: 'Open the plan', tab: 'plan' });
  for (const r of f.repos) {
    const p = r.pr?.state === 'OPEN' ? r.pr : null;
    if (['FAILED', 'STOPPED'].includes(r.ci))
      add('ci', `${r.name}: CI ${r.ci.toLowerCase()}`, since(CI_KINDS, e => ['ci.failed', 'ci.stopped'].includes(e.kind), r.name), { label: 'Fix the build', tab: 'repos' });
    if (p?.changes) add('changes', `${r.name}: changes requested`, since(PR_KINDS, e => e.kind === 'pr.changes', r.name), { label: 'Answer the review', tab: 'repos' });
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
  const ended = sprintEnd && new Date(now) > new Date(`${sprintEnd}T23:59:59.999`);
  if (sprintEnd && !ended && f.repos.length && workdays(now, `${sprintEnd}T00:00`) <= limits.sprintEnd
    && !f.repos.some(r => ['OPEN', 'MERGED'].includes(r.pr?.state)))
    add('sprintEnd', `Sprint ends ${sprintEnd}, no pull request yet`, null, { label: 'Open the PRs', tab: 'repos' });
  return out;
}
