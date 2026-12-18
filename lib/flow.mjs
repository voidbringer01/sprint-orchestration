import { movedTo, percentile } from './risk.mjs';

export const FLOW_KINDS = ['hq.ticket.status', 'ticket.status', 'pr.opened', 'pr.commented', 'pr.changes', 'pr.approved', 'pr.merged'];
const REVIEWED = ['pr.commented', 'pr.changes', 'pr.approved'];
const DAY = 864e5;

// shortcut: weekends only, no holidays, like workdays() in risk.mjs.
export function workTime(from, to) {
  let ms = 0;
  for (let t = Date.parse(from), end = Date.parse(to); t < end;) {
    const next = new Date(t);
    next.setHours(24, 0, 0, 0);
    if (new Date(t).getDay() % 6) ms += Math.min(next.getTime(), end) - t;
    t = next.getTime();
  }
  return Math.round(ms / DAY * 10) / 10;
}

const fresh = started => ({ started, prOpened: null, firstReview: null, merged: null, done: null });

export function ticketFlows(events) {
  const out = new Map();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!e.key) continue;
    const f = out.get(e.key);
    if (e.kind.startsWith('pr.')) {
      if (!f || f.done) continue;
      if (e.kind === 'pr.opened') f.prOpened ??= e.at;
      else if (REVIEWED.includes(e.kind) && f.prOpened) f.firstReview ??= e.at;
      else if (e.kind === 'pr.merged') f.merged = e.at;
      continue;
    }
    const to = movedTo(e);
    if (to === 'inprogress' && (!f || f.done)) out.set(e.key, fresh(e.at));
    else if (to === 'done' && f && !f.done) f.done = e.at;
  }
  return out;
}

export function phasesOf(f, now) {
  const end = f.done ?? now;
  const reviewEnd = f.merged ?? end;
  const p = { working: workTime(f.started, f.prOpened ?? end) };
  if (f.prOpened) p.pickup = workTime(f.prOpened, f.firstReview ?? reviewEnd);
  if (f.firstReview) p.review = workTime(f.firstReview, reviewEnd);
  const biggest = Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  return { ...p, [f.done ? 'cycle' : 'age']: workTime(f.started, end), biggest: { phase: biggest[0], days: biggest[1] } };
}

const median = xs => (xs.length ? percentile(xs, 0.5) : null);

export function flowReport({ sprints, current, flows, now = new Date().toISOString() }) {
  const rows = sprints.map(s => {
    const done = s.tickets.map(t => flows.get(t.key)).filter(f => f?.done).map(f => phasesOf(f, now));
    const of = k => median(done.map(m => m[k]).filter(x => x != null));
    return { n: s.n, title: s.title, tickets: s.tickets.length, done: done.length,
      median: { working: of('working'), pickup: of('pickup'), review: of('review'), cycle: of('cycle') } };
  });
  const tickets = current.tickets.filter(t => flows.has(t.key))
    .map(t => ({ key: t.key, title: t.title, started: flows.get(t.key).started, ...phasesOf(flows.get(t.key), now) }))
    .sort((a, b) => (b.cycle ?? b.age) - (a.cycle ?? a.age));
  return { sprints: rows, tickets, unmeasured: current.tickets.filter(t => !flows.has(t.key)).map(t => t.key) };
}
