// Spaced repetition for learning tracks: turns an item's review log into a
// next-due date. Pure (no state, no I/O) so the Node tests load it directly.
import { todayStr, addDays, dayDiff } from './util.js';

export const RATINGS = ['again', 'hard', 'good', 'easy'];
export const RATING_LABELS = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };

export const CONFIG = {
  first: { again: 1, hard: 2, good: 3, easy: 7 },
  hardFactor: 1.2,
  goodFactor: 2.3,
  easyFactor: 3.5,
  maxInterval: 60,
  solidAt: 14,
};

// One entry per local day, oldest first. A later review on the same day
// replaces the earlier one, so correcting a rating does not compound.
function countedReviews(reviews) {
  const byDay = new Map();
  const valid = (Array.isArray(reviews) ? reviews : [])
    .filter((r) => r && RATINGS.includes(r.rating) && !Number.isNaN(Date.parse(r.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const r of valid) {
    const day = todayStr(new Date(r.at));
    byDay.set(day, { day, rating: r.rating });
  }
  return [...byDay.values()];
}

function nextInterval(previous, elapsed, rating) {
  if (previous === null) return CONFIG.first[rating];
  if (rating === 'again') return 1;
  // Early reviews use the days actually elapsed; late reviews get no bonus.
  const base = Math.min(previous, Math.max(1, elapsed));
  if (rating === 'hard') return Math.max(base + 1, Math.round(base * CONFIG.hardFactor));
  return Math.round(base * (rating === 'easy' ? CONFIG.easyFactor : CONFIG.goodFactor));
}

function run(counted) {
  let interval = null;
  let lastDay = null;
  for (const r of counted) {
    const elapsed = lastDay ? Math.max(0, dayDiff(r.day, lastDay)) : 0;
    interval = Math.min(CONFIG.maxInterval, nextInterval(interval, elapsed, r.rating));
    lastDay = r.day;
  }
  return { interval, lastDay };
}

export function schedule(reviews, today = todayStr()) {
  const counted = countedReviews(reviews);
  if (!counted.length) {
    return { state: 'new', intervalDays: 0, due: null, isDue: false, lastRating: null, lastDay: null, firstDay: null, reviewCount: 0 };
  }
  const { interval, lastDay } = run(counted);
  const due = addDays(lastDay, interval);
  return {
    state: interval >= CONFIG.solidAt ? 'solid' : 'learning',
    intervalDays: interval,
    due,
    isDue: dayDiff(due, today) <= 0,
    lastRating: counted.at(-1).rating,
    lastDay,
    firstDay: counted[0].day,
    reviewCount: counted.length,
  };
}

// The interval each rating would produce if given today.
export function previewIntervals(reviews, today = todayStr()) {
  const earlier = countedReviews(reviews).filter((r) => r.day !== today);
  const out = {};
  for (const rating of RATINGS) out[rating] = run([...earlier, { day: today, rating }]).interval;
  return out;
}

// ---- what to study ------------------------------------------------------------

const RATING_ORDER = { again: 0, hard: 1, good: 2, easy: 3 };

// Sections in option order, then list order inside a section; items without a section last.
export function planOrder(coll, items) {
  const options = coll.fields.find((f) => f.id === 'section')?.options || [];
  const rank = new Map(options.map((o, i) => [o.id, i]));
  const of = (item) => rank.get(item.values.section) ?? options.length;
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => of(a.item) - of(b.item) || a.i - b.i)
    .map((x) => x.item);
}

export function learnToday(coll, items, today = todayStr()) {
  const entries = planOrder(coll, items).map((item, order) => ({ item, order, s: schedule(item.reviews, today) }));
  const due = entries
    .filter((e) => e.s.isDue)
    .sort((a, b) => dayDiff(a.s.due, b.s.due) || RATING_ORDER[a.s.lastRating] - RATING_ORDER[b.s.lastRating] || a.order - b.order)
    .map((e) => e.item);
  // Items first studied today already used part of today's budget for new material.
  const startedToday = entries.filter((e) => e.s.firstDay === today).length;
  const budget = Math.max(0, (coll.learning?.newPerDay ?? 3) - startedToday);
  const fresh = entries
    .filter((e) => e.s.state === 'new')
    .slice(0, budget)
    .map((e) => e.item);
  return { due, fresh };
}

export function trackStats(items, today = todayStr()) {
  const stats = { total: items.length, studied: 0, solid: 0, due: 0 };
  for (const item of items) {
    const s = schedule(item.reviews, today);
    if (s.state !== 'new') stats.studied++;
    if (s.state === 'solid') stats.solid++;
    if (s.isDue) stats.due++;
  }
  return stats;
}
