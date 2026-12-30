// Production errors: from log lines to the few errors worth showing. Pure; services/prod-errors.mjs asks Grafana and keeps them.
import { createHash } from 'node:crypto';

export const DAY = 864e5;
/** few: fewer are no error yet. loudTimes: how often the busiest day before, and loudMin at least. */
export const RULES = { few: 3, loudTimes: 3, loudMin: 50, historyDays: 14, goneDays: 7, samples: 3 };

const GAP = '<…>';
/** At most max characters, without half a word at the end: the logs cannot be searched for that. */
const cut = (text, max) => (text.length > max ? text.slice(0, max).replace(/\s+\S*$/, '') : text);
const bad = message => Object.assign(new Error(message), { status: 400 });
const parsed = text => { try { return JSON.parse(text); } catch { return null; } };

/** The address of a Grafana Explore page → { url, uid, type, query }, `query` being the first query as Grafana wrote it; throws what to fix. */
export function parseExplore(link) {
  const url = URL.parse(String(link ?? '').trim()), path = /^(.*)\/(explore|goto\/[^/]+)\/?$/.exec(url?.pathname ?? '');
  if (!/^https?:$/.test(url?.protocol ?? '') || !path || url.username || url.password) throw bad('Copy the whole address of a Grafana Explore page.');
  const pane = Object.values(parsed(url.searchParams.get('panes')) ?? {})[0] ?? parsed(url.searchParams.get('left'));
  if (!pane) throw bad('This is a short link, which does not hold the query. Open it and copy the address from the browser.');
  const query = pane.queries?.[0], source = query?.datasource;
  const uid = source?.uid ?? (typeof source === 'string' ? source : pane.datasource);
  if (!query || typeof uid !== 'string') throw bad('The Explore page has no query yet. Run one there, then copy the address again.');
  return { url: url.origin + path[1], uid, type: source?.type ?? null, query };
}

/** A log message with what differs from line to line taken out, so that all lines of one error read the same. */
export function pattern(message) {
  const line = String(message ?? '').split(/\r?\n/).find(l => l.trim())?.trim() ?? '';
  return cut(line, 500).replace(/(?<![\p{L}\d])(["'`])(?:(?!\1).){1,200}\1(?![\p{L}\d])/gu, GAP)
    .split(/\s+/).map(word => (/[\d@]/.test(word) ? word.replace(/^([([{]*).*?([)\]},.;:!?]*)$/, `$1${GAP}$2`) : word)).join(' ')
    .replace(/<…>(?:[\s,;]*<…>)+/g, GAP);
}

/** The longest fixed parts of a pattern: what to search the older logs for. They end at spaces, where every text analyzer splits. */
const phrasesOf = text => text.split(GAP).map(x => x.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')).filter(x => /\p{L}{2}/u.test(x))
  .sort((a, b) => b.length - a.length).slice(0, 3).map(x => cut(x, 200));

const exceptionOf = text => /(?:[\w$]+\.)*[\w$]*(?:Exception|Error|Throwable)\b/.exec(String(text ?? ''))?.[0] ?? '';

/** Which error a line belongs to. `exception` is only set when the message alone has too few words to search for. */
export function groupOf({ service = '', message, stack }) {
  const text = pattern(message), type = exceptionOf(stack) || exceptionOf(message), phrases = phrasesOf(text);
  const words = phrases.join(' ').split(/\s+/).filter(Boolean).length, short = type.split('.').at(-1);
  const id = createHash('sha256').update(JSON.stringify([service, type, text])).digest('hex').slice(0, 16);
  return { id, service, title: (short && !text.includes(short) ? [short, text].filter(Boolean).join(': ') : text || 'Error without a message').slice(0, 200),
    phrases, exception: words < 2 ? type : '' };
}

/** The lines as errors, each with its newest lines first, as they came. */
export function groupRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    const g = groupOf(row);
    if (!groups.has(g.id)) groups.set(g.id, { ...g, rows: [] });
    groups.get(g.id).rows.push(row);
  }
  return [...groups.values()];
}

const total = days => days.reduce((sum, [, n]) => sum + n, 0);
export const busiest = days => Math.max(0, ...days.map(([, n]) => n));

/** 'new', 'louder' or null, from the counts per day before the look and since; `peak` is the day on which you hid it. */
export function judge(past, recent, peak = 0) {
  if (total(past) < RULES.few && !peak) return total(past) + total(recent) >= RULES.few ? 'new' : null;
  const today = recent.at(-1)?.[1] ?? 0;
  return today >= RULES.loudMin && today >= RULES.loudTimes * Math.max(peak, busiest(past)) ? 'louder' : null;
}

const MASKS = [
  [/\beyJ[\w-]{10,}\.[\w-]+(?:\.[\w-]*)?/g, '[token]'],
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 [token]'],
  [/\b((?:[\w-]*(?:password|passwd|secret|token|api[-_]?key)|authorization)["']?\s*[:=]\s*)(?!\[token\]|(?:bearer|basic) )("[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1[token]'],
  [/(:\/\/)[^\s/:@]+:[^\s/@]+@/g, '$1[token]@'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]'],
  [/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, '[iban]'],
  [/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g, '[ip]'],
  [/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])/gi, '[ip]'],
  [/(?<![\w+])\+\d[\d ()/-]{7,}\d/g, '[number]'],
  [/(?<![\w.-])\d(?:[ -]?\d){11,18}(?![\w-])/g, '[number]'],
  [/(?<![\w.-])\d{9,}(?![\w-])/g, '[number]'],
];
/** Log text without what looks like personal data or a credential. Names in free text stay: only a person can see those. */
export const mask = text => MASKS.reduce((s, [re, to]) => s.replace(re, to), String(text ?? ''));

const RANK = { alert: 0, back: 1 };
const linesToday = e => (e.stale ? 0 : e.today);
/** The errors to look at, the worst first: alerts, then what came back, then the most lines today. `stale`: its last line is not from today. */
export const byWorst = (a, b) => (RANK[a.reason] ?? 2) - (RANK[b.reason] ?? 2) || linesToday(b) - linesToday(a) || a.shownAt.localeCompare(b.shownAt);

const VERSION = /^[\w.+-]{1,200}$/;
/** The git names a version in the logs can stand for: its tag, or the commit at its end ("1.4.2-3f9c2ab"). */
export function refsOf(version) {
  if (!VERSION.test(version ?? '') || version.startsWith('-')) return [];
  const sha = /(?:^|[-_.+])([0-9a-f]{7,40})$/.exec(version)?.[1];
  return [`refs/tags/${version}`, `refs/tags/v${version}`, ...(sha && /\d/.test(sha) ? [sha] : [])];
}
