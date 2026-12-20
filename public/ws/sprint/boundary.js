// The values around a limit of an acceptance criterion: what to try. What should happen is a suggestion at most; a person confirms it.
const N = '(?<![\\d.,–-])(\\d+)(?![\\d.,–-]*\\d)(?!\\s*%)';
const DATE = '(\\d{4}-\\d{2}-\\d{2})';
const PAGE = new RegExp(`\\bpage size\\s*(?:of|is|:|=)?\\s*${N}|\\bpages of ${N}|${N}(?:\\s+\\w+)?\\s+(?:per|on each|on every|on a) page\\b`, 'gi');
const MOST = new RegExp(`\\b(?:at most|up to|no more than|maximum(?: of)?|max\\.?)\\s+${N}`, 'gi');
const LEAST = new RegExp(`\\b(?:at least|no (?:fewer|less) than|minimum(?: of)?|min\\.?)\\s+${N}`, 'gi');
const RANGE = new RegExp(`\\b${DATE}\\s*(?:(?:up )?(?:to|until|till|through)(?: and including)?|and|[–—-])\\s*${DATE}\\b`, 'gi');

/** The one limit a criterion states, for the dialog to start with; null when it states none or more than one, so the user is asked. */
export function readLimit(text) {
  const found = [];
  const rest = text.replace(/[*_`]/g, '').replace(PAGE, (_, a, b, c) => { found.push({ kind: 'page', size: a ?? b ?? c }); return ' '; });
  for (const m of rest.matchAll(MOST)) found.push({ kind: 'count', max: m[1] });
  for (const m of rest.matchAll(LEAST)) found.push({ kind: 'count', min: m[1] });
  for (const m of rest.matchAll(RANGE)) found.push({ kind: 'dates', from: m[1], to: m[2] });
  return found.length === 1 ? found[0] : null;
}

const whole = v => (/^\d{1,9}$/.test(v ?? '') ? Number(v) : null);
const around = (...limits) => [...new Set([0, 1, ...limits.flatMap(n => [n - 1, n, n + 1])])].filter(n => n >= 0).sort((a, b) => a - b);

function pageCases({ what, size }) {
  const p = whole(size);
  if (!p) return { error: 'Enter the page size: a whole number from 1.' };
  return { cases: around(p).map(n => ({
    name: `Number of ${what}: ${n}, page size ${p}`,
    suggested: !n ? '' : n <= p ? `1 page, ${n} on it` : `2 pages, ${p} on the first and 1 on the second`,
    ask: 'An empty page, a message, no pages at all?',
  })) };
}

function countCases({ what, min, max }) {
  const [lo, hi] = [whole(min), whole(max)];
  if ((min && lo == null) || (max && hi == null) || (lo == null && hi == null)) return { error: 'Enter the smallest or the largest number allowed, or both, as whole numbers.' };
  if (lo != null && hi != null && lo > hi) return { error: 'The smallest number allowed is larger than the largest.' };
  const limit = [lo != null && `at least ${lo}`, hi != null && `at most ${hi}`].filter(Boolean).join(' and ');
  return { cases: around(...[lo, hi].filter(n => n != null)).map(n => {
    const unsaid = !n && lo == null, allowed = n >= (lo ?? 0) && n <= (hi ?? n);
    return { name: `Number of ${what}: ${n}, ${limit}`, suggested: allowed && !unsaid ? 'Accepted' : '', ask: unsaid ? 'What happens with none?' : 'Not allowed, so what happens: refused, cut off, a message?' };
  }) };
}

// Calendar days, counted in UTC so that a clock change of this computer's time zone cannot move one.
const DAY = 86_400_000;
const day = t => new Date(t).toISOString().slice(0, 10);
const at = iso => Date.parse(`${iso}T00:00:00Z`);
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && !Number.isNaN(at(s)) && day(at(s)) === s;

function leapDay(from, last) {
  for (let y = Number(from.slice(0, 4)); y <= Number(last.slice(0, 4)); y++) {
    const d = `${String(y).padStart(4, '0')}-02-29`;
    if (isDay(d) && d > from && d < last) return d;
  }
  return null;
}

function dateCases({ what, from, to, end }) {
  if (!isDay(from) || !isDay(to)) return { error: 'Enter the first and the last date.' };
  if (!['included', 'not included'].includes(end)) return { error: 'Choose whether the last date belongs to the range.' };
  const last = end === 'included' ? to : day(at(to) - DAY);
  if (last < from) return { error: 'No day is left in this range.' };
  const leap = leapDay(from, last), range = `range ${from} to ${to}, last date ${end}`;
  return { cases: [
    [`${day(at(from) - DAY)} at 23:59`, false], [`${from} at 00:00`, true], ...(leap ? [[`${leap} (leap day)`, true]] : []), [`${last} at 23:59`, true], [`${day(at(last) + DAY)} at 00:00`, false],
  ].map(([when, inside]) => ({ name: `${what} dated ${when}, ${range}`, suggested: inside ? 'In the result' : 'Not in the result', ask: '' })) };
}

const KINDS = { page: pageCases, count: countCases, dates: dateCases };

/** { cases: [{ name, suggested, ask }] }, or { error } while the limit is not clear. `suggested` is empty when the limit does not say what should happen; `ask` then names the question. */
export function boundaryCases({ kind, ...limit }) {
  const what = String(limit.what ?? '').trim();
  if (!KINDS[kind]) return { error: 'Choose what the criterion limits.' };
  if (!what) return { error: 'Enter what is counted or dated.' };
  return KINDS[kind]({ ...limit, what });
}
