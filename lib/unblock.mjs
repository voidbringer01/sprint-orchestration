// What answering a question frees: the tickets downstream of its ticket along the "Blocked by" lines of the plans,
// which ticket to start next, which one could move instead at the work in progress limit, and the last useful day of each blocker (pure).
import { isDone, statusWord } from './checks.mjs';
import { keysIn } from './keys.mjs';
import { fullKey } from './project.mjs';

/** "- **Blocked by:** DEMO-12, DEMO-13" at the top of a plan → ['DEMO-12', 'DEMO-13']. */
export const blockedBy = plan => keysIn(Object.entries(plan?.fields ?? {}).find(([k]) => /^blocked by$/i.test(k))?.[1]).map(fullKey);

/** Tickets with plans → for each key, the tickets whose plans say it blocks them. */
export function blockGraph(tickets) {
  const blocks = new Map();
  for (const t of tickets) for (const b of blockedBy(t.plan)) blocks.set(b, [...(blocks.get(b) ?? []), t.key]);
  return blocks;
}

/** The distinct tickets `key` blocks, directly or through others, and each cycle met on the way as [A, B, …, A]. */
export function unblocks(blocks, key) {
  const seen = new Set(), path = [], cycles = [];
  const walk = k => {
    seen.add(k);
    path.push(k);
    for (const next of blocks.get(k) ?? []) {
      const at = path.indexOf(next);
      if (at >= 0) cycles.push([...path.slice(at), next]);
      else if (!seen.has(next)) walk(next);
    }
    path.pop();
  };
  walk(key);
  seen.delete(key);
  return { unblocks: [...seen], cycles };
}

const RANK = { blocker: 0, highest: 0, critical: 1, high: 1, major: 2, medium: 2, minor: 3, low: 3, trivial: 4, lowest: 4 };
const rank = p => (p ? RANK[p.toLowerCase()] : Object.keys(RANK).length);
const working = t => ['in progress', 'pr'].includes(statusWord(t.plan?.status ?? t.status));

/** "- **Type / SP / Priority:** story / 2 / Low", or a field of its own named Priority → 'Low'; null without a priority word. */
export const priorityOf = plan => String(Object.entries(plan?.fields ?? {}).find(([k]) => /priority/i.test(k))?.[1] ?? '')
  .split('/').map(s => s.trim()).find(w => w.toLowerCase() in RANK) ?? null;

/**
 * What to start next. A ticket is ready when it is not done or in progress, is in no cycle, every ticket it waits for is done
 * and no repository it needs is unavailable (`unavailable`: key → reasons). Ready ones rank by priority, then by board order.
 * With `wipLimit` tickets in progress or in review (0: no limit) nothing is offered.
 */
export function nextTickets(tickets, { unavailable = {}, wipLimit = 0 } = {}) {
  const open = tickets.filter(t => !isDone(t)), byKey = new Map(tickets.map(t => [t.key, t]));
  const blocks = blockGraph(open);
  const ready = [], skipped = [];
  for (const [order, t] of tickets.entries()) {
    if (isDone(t) || working(t)) continue;
    const title = t.plan?.title || t.title;
    const cycle = unblocks(blocks, t.key).cycles.find(c => c[0] === t.key);
    const waits = blockedBy(t.plan).filter(b => !byKey.has(b) || !isDone(byKey.get(b)));
    const reason = cycle ? `in a cycle: ${cycle.join(' → ')}`
      : waits.length ? `waits for ${waits.map(b => (byKey.has(b) ? b : `${b} (not on this board)`)).join(', ')}`
        : unavailable[t.key]?.length ? `repository unavailable: ${unavailable[t.key].join('; ')}`
          : statusWord(t.plan?.status ?? t.status) === 'blocked' ? 'its status is blocked' : null;
    if (reason) skipped.push({ key: t.key, title, reason, ...(cycle && { cycle }) });
    else ready.push({ key: t.key, title, priority: priorityOf(t.plan), order });
  }
  ready.sort((a, b) => rank(a.priority) - rank(b.priority) || a.order - b.order);
  for (const r of ready) {
    const ties = ready.flatMap(x => (x !== r && rank(x.priority) === rank(r.priority) ? [x.key] : []));
    r.why = `${r.priority ? `${r.priority} priority` : 'no priority in the plan'}${ties.length ? `; ties with ${ties.join(', ')}, so board order decides` : ''}`;
    delete r.order;
  }
  const wip = open.filter(working).length, full = wipLimit > 0 && wip >= wipLimit;
  return { next: full ? null : ready[0]?.key ?? null, wip, wipLimit, full, ready, skipped };
}

const inReview = t => statusWord(t.plan?.status ?? t.status) === 'pr';

/**
 * Starting `key` while `wipLimit` tickets are in progress or in review, or `reviewLimit` are in review (0: no limit): which
 * limits are reached, and the one ticket that could move instead, a ticket in review first, then board order. A ticket that
 * waits for an open blocker cannot move. Null when `key` is already in progress or in review, or no limit is reached.
 */
export function wipAdvice(tickets, key, { wipLimit = 0, reviewLimit = 0 } = {}) {
  const open = tickets.filter(t => !isDone(t)), byKey = new Map(tickets.map(t => [t.key, t]));
  if (open.some(t => t.key === key && working(t))) return null;
  const active = open.filter(working), review = active.filter(inReview);
  const over = [
    ...wipLimit > 0 && active.length >= wipLimit ? [`${active.length} of ${wipLimit} tickets in progress or in review`] : [],
    ...reviewLimit > 0 && review.length >= reviewLimit ? [`${review.length} of ${reviewLimit} in review`] : [],
  ];
  if (!over.length) return null;
  const free = t => blockedBy(t.plan).every(b => byKey.has(b) && isDone(byKey.get(b)));
  const t = [...review, ...active.filter(x => !inReview(x))].find(free);
  const move = t ? { key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status,
    why: inReview(t) ? 'its pull request waits for review: reviewing or merging it frees a place' : 'in progress: finishing it frees a place' } : null;
  return { over, move };
}

const field = (plan, name) => Object.entries(plan?.fields ?? {}).find(([k]) => name.test(k.trim()))?.[1].trim() ?? '';
const DAYS = /^(\d+)(?:\s*[-–]\s*(\d+))?\s*(?:d|days?|working days?)?$/i;

/** "- **Estimate:** 2-3 days" (working days) → { low: 2, high: 3 }; "3 days" → { low: 3, high: 3 }; null without one in days. */
export function estimateOf(plan) {
  const m = DAYS.exec(field(plan, /^estimate$/i));
  if (!m) return null;
  const [low, high] = [Number(m[1]), Number(m[2] ?? m[1])].sort((a, b) => a - b);
  return { low, high };
}

/** "- **Buffer:** 1 day" → 1 working day; 0 without the line. */
export const bufferOf = plan => estimateOf({ fields: { estimate: field(plan, /^buffer$/i) } })?.high ?? 0;

/** "- **Needed by:** 2026-12-18" → '2026-12-18'; null without a date. */
export const neededByOf = plan => /\d{4}-\d{2}-\d{2}/.exec(field(plan, /^needed by$/i))?.[0] ?? null;

export function workdaysBefore(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  for (let left = n; left > 0;) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() % 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Working back from each open ticket's date (its "Needed by" line, else `release`) along the "Blocked by" lines: the last useful
 * day of every open blocker, as a range. A blocker must be done the dependent's estimate (high, then low) plus its buffer, in working
 * days, before the dependent's date; the earliest of its dependents wins. A dependent without an estimate is named in `missing`, never
 * guessed; tickets in a cycle get no date and carry the cycle. `late`: `today` is past the latest day; `at risk`: past the earliest.
 */
export function deadlines(tickets, { release = null, today = null } = {}) {
  const done = new Set(tickets.filter(isDone).map(t => t.key)), open = tickets.filter(t => !isDone(t));
  const byKey = new Map(open.map(t => [t.key, t])), blocks = blockGraph(open);
  const cycles = new Map([...blocks.keys()].flatMap(k => unblocks(blocks, k).cycles.filter(c => c.includes(k)).slice(0, 1).map(c => [k, c])));
  const memo = new Map();
  const need = k => {
    if (memo.has(k)) return memo.get(k);
    const own = byKey.has(k) ? neededByOf(byKey.get(k).plan) ?? release : null;
    const r = { earliest: own, latest: own, via: null, derived: false, missing: new Set(), cycle: null };
    for (const d of blocks.get(k) ?? []) {
      if (cycles.has(d)) { r.cycle ??= cycles.get(d); continue; }
      const up = need(d), est = estimateOf(byKey.get(d).plan), buffer = bufferOf(byKey.get(d).plan);
      up.missing.forEach(m => r.missing.add(m));
      r.cycle ??= up.cycle;
      if (!est) { r.missing.add(d); continue; }
      if (!up.earliest) continue;
      const earliest = workdaysBefore(up.earliest, est.high + buffer), latest = workdaysBefore(up.latest, est.low + buffer);
      r.derived = true;
      if (!r.earliest || earliest < r.earliest) Object.assign(r, { earliest, via: { key: d, date: up.earliest, estimate: est, buffer } });
      if (!r.latest || latest < r.latest) r.latest = latest;
    }
    memo.set(k, r);
    return r;
  };
  const row = k => {
    const t = byKey.get(k), cycle = cycles.get(k) ?? null, r = cycle ? null : need(k);
    const last = r?.derived ? { earliest: r.earliest, latest: r.latest } : null;
    const risk = last && today ? (today > last.latest ? 'late' : today > last.earliest ? 'at risk' : null) : null;
    return { key: k, title: t ? t.plan?.title || t.title : null, blocks: blocks.get(k), last, via: last ? r.via : null, risk,
      missing: r ? [...r.missing] : [], cycle: cycle ?? r?.cycle ?? null };
  };
  const rows = [...blocks.keys()].flatMap(k => (done.has(k) ? [] : [row(k)]));
  rows.sort((a, b) => (a.last?.earliest ?? '9').localeCompare(b.last?.earliest ?? '9') || a.key.localeCompare(b.key));
  return { release, today, rows };
}
