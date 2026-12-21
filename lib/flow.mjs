import { movedTo, percentile } from './risk.mjs';
import { statusWord } from './checks.mjs';

const STATUS_KINDS = ['hq.ticket.status', 'ticket.status'];
export const FLOW_KINDS = [...STATUS_KINDS, 'pr.opened', 'pr.commented', 'pr.changes', 'pr.approved', 'pr.merged'];
export const WAIT_KINDS = ['hq.ticket.wait', 'hq.ticket.wait.end'];
export const WAIT_FOR = ['customer', 'decision', 'CI', 'review', 'other'];
export const NO_WAITS = { marked: [], blocked: [] };
const REVIEWED = ['pr.commented', 'pr.changes', 'pr.approved'];
const DAY = 864e5;

// shortcut: weekends only, no holidays, like workdays() in risk.mjs.
function workMs(from, to) {
  let ms = 0;
  for (let t = Date.parse(from), end = Date.parse(to); t < end;) {
    const next = new Date(t);
    next.setHours(24, 0, 0, 0);
    if (new Date(t).getDay() % 6) ms += Math.min(next.getTime(), end) - t;
    t = next.getTime();
  }
  return ms;
}

const toDays = ms => Math.round(ms / DAY * 10) / 10;
export const workTime = (from, to) => toDays(workMs(from, to));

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

export const waitLabel = w => (w.note ? `${w.for}: ${w.note}` : w.for);
export const openWait = list => (list.at(-1)?.to === null ? list.at(-1) : null);

export function ticketWaits(events) {
  const out = new Map();
  const of = key => out.get(key) ?? out.set(key, { marked: [], blocked: [] }).get(key);
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!e.key) continue;
    if (e.kind === 'hq.ticket.wait') {
      const w = of(e.key);
      if (!openWait(w.marked)) w.marked.push({ for: e.data?.for ?? 'other', note: e.data?.note ?? '', from: e.data?.since ?? e.at, to: null });
    } else if (e.kind === 'hq.ticket.wait.end') {
      const open = openWait(of(e.key).marked);
      if (open) open.to = e.data?.until ?? e.at;
    } else if (STATUS_KINDS.includes(e.kind)) {
      const w = of(e.key), open = openWait(w.blocked);
      const blocked = statusWord((e.text ?? '').split('→').pop().trim()) === 'blocked';
      if (blocked && !open) w.blocked.push({ from: e.at, to: null });
      else if (!blocked && open) open.to = e.at;
    }
  }
  return out;
}

// Each stretch goes to a marked wait first, then to "unknown" while blocked without a reason, then to the phase HQ knows.
function splitWaits(f, end, reviewEnd, waits) {
  const clip = t => (t < f.started ? f.started : t > end ? end : t);
  const spans = [...waits.marked.map(w => ({ label: waitLabel(w), w })), ...waits.blocked.map(w => ({ label: null, w }))]
    .map(({ label, w }) => ({ label, from: clip(w.from), to: clip(w.to ?? end) }));
  const cuts = [...new Set([f.started, end, f.prOpened, f.firstReview, reviewEnd, ...spans.flatMap(s => [s.from, s.to])].flatMap(t => (t ? [clip(t)] : [])))].sort();
  const phases = {}, reasons = new Map();
  let unknown = 0;
  for (let i = 1; i < cuts.length; i++) {
    const [a, b] = [cuts[i - 1], cuts[i]], ms = workMs(a, b), span = spans.find(s => s.from <= a && b <= s.to);
    if (span?.label) reasons.set(span.label, (reasons.get(span.label) ?? 0) + ms);
    else if (span) unknown += ms;
    else {
      const phase = a < (f.prOpened ?? end) ? 'working' : a < (f.firstReview ?? reviewEnd) ? 'pickup' : a < reviewEnd ? 'review' : null;
      if (phase) phases[phase] = (phases[phase] ?? 0) + ms;
    }
  }
  return { phases, waits: [...reasons].map(([reason, ms]) => ({ reason, days: toDays(ms) })), unknown: toDays(unknown) };
}

export function phasesOf(f, now, waits) {
  const end = f.done ?? now;
  const reviewEnd = f.merged ?? end;
  const p = { working: workTime(f.started, f.prOpened ?? end) };
  if (f.prOpened) p.pickup = workTime(f.prOpened, f.firstReview ?? reviewEnd);
  if (f.firstReview) p.review = workTime(f.firstReview, reviewEnd);
  const split = waits && splitWaits(f, end, reviewEnd, waits);
  if (split) for (const k of Object.keys(p)) p[k] = toDays(split.phases[k] ?? 0);
  const waited = split ? [...split.waits.map(w => [w.reason, w.days]), ['unknown', split.unknown]] : [];
  const biggest = [...Object.entries(p), ...waited].sort((a, b) => b[1] - a[1])[0];
  return { ...p, ...(split && { waits: split.waits, unknown: split.unknown }), [f.done ? 'cycle' : 'age']: workTime(f.started, end), biggest: { phase: biggest[0], days: biggest[1] } };
}

const median = xs => (xs.length ? percentile(xs, 0.5) : null);

export function flowReport({ sprints, current, flows, waits, now = new Date().toISOString() }) {
  const waitsOf = key => waits && (waits.get(key) ?? NO_WAITS);
  const rows = sprints.map(s => {
    const done = s.tickets.filter(t => flows.get(t.key)?.done).map(t => phasesOf(flows.get(t.key), now, waitsOf(t.key)));
    const of = k => median(done.map(m => m[k]).filter(x => x != null));
    return { n: s.n, title: s.title, tickets: s.tickets.length, done: done.length,
      median: { working: of('working'), pickup: of('pickup'), review: of('review'), cycle: of('cycle') } };
  });
  const tickets = current.tickets.filter(t => flows.has(t.key))
    .map(t => ({ key: t.key, title: t.title, started: flows.get(t.key).started, ...phasesOf(flows.get(t.key), now, waitsOf(t.key)) }))
    .sort((a, b) => (b.cycle ?? b.age) - (a.cycle ?? a.age));
  return { sprints: rows, tickets, unmeasured: current.tickets.filter(t => !flows.has(t.key)).map(t => t.key), ...(waits && { waits: true }) };
}
