// Work log suggestions for one day: time per ticket from Claude sessions and commits. Pure; times are whole minutes since 1970.
// Why these rules and numbers: docs/plan-work-log.md.

export const GAP_MINUTES = 10;
export const AFTER_PROMPT_MINUTES = 30;
export const BEFORE_COMMIT_MINUTES = 30;
export const COMMENT_MAX = 2000;
const STEP_SECONDS = 15 * 60;

/** `- subject` lines; past COMMENT_MAX the last ones become "- … and N more". */
function commitList(subjects) {
  const lines = [...new Set(subjects)].map(s => `- ${s}`);
  for (let n = lines.length; n >= 0; n--) {
    const text = [...lines.slice(0, n), ...(n < lines.length ? [`- … and ${lines.length - n} more`] : [])].join('\n');
    if (text.length <= COMMENT_MAX) return text;
  }
  return '';
}

/** Minutes of a session that count as work: a line in that minute or in a gap of at most 10 minutes, and a prompt at most 30 minutes before. */
export function workedMinutes({ minutes, prompts }) {
  const lines = [...minutes].sort((a, b) => a - b), asked = [...prompts].sort((a, b) => a - b);
  const out = [];
  let next = 0, lastPrompt = -Infinity;
  lines.forEach((m, i) => {
    const from = i && m - lines[i - 1] <= GAP_MINUTES ? lines[i - 1] + 1 : m;
    for (let x = from; x <= m; x++) {
      while (next < asked.length && asked[next] <= x) lastPrompt = asked[next++];
      if (x - lastPrompt <= AFTER_PROMPT_MINUTES) out.push(x);
    }
  });
  return out;
}

const iso = minute => new Date(minute * 60_000).toISOString();

/**
 * Day [from, to) → { rows: [{ key, from, to, seconds, summary, logged }], small: [{ key, seconds, logged }] }, rows by start.
 * sessions: [{ keys, minutes, prompts }]; commits: [{ key, at, subject }]; logged: { key: seconds already in the tracker }.
 * A minute that several tickets share is split between them. A row suggests what is not logged yet, starting after it;
 * `small` has the tickets whose rest rounds to nothing.
 */
export function suggestWorklog({ from, to, sessions = [], commits = [], logged = {} }) {
  const owners = new Map();
  const own = (minute, key) => { if (minute >= from && minute < to) (owners.get(minute) ?? owners.set(minute, new Set()).get(minute)).add(key); };
  for (const s of sessions) for (const m of workedMinutes(s)) for (const key of s.keys) own(m, key);
  for (const c of commits) for (let m = c.at - BEFORE_COMMIT_MINUTES + 1; m <= c.at; m++) own(m, c.key);

  const byKey = new Map();
  for (const [minute, keys] of owners) for (const key of keys) {
    const t = byKey.get(key) ?? byKey.set(key, { key, first: minute, last: minute, seconds: 0 }).get(key);
    t.seconds += 60 / keys.size;
    t.first = Math.min(t.first, minute);
    t.last = Math.max(t.last, minute);
  }
  const rows = [], small = [];
  for (const t of byKey.values()) {
    const done = logged[t.key] ?? 0;
    const seconds = Math.round((t.seconds - done) / STEP_SECONDS) * STEP_SECONDS;
    if (seconds <= 0) { small.push({ key: t.key, seconds: Math.round(t.seconds), logged: done }); continue; }
    const subjects = commits.filter(c => c.key === t.key && c.at >= from && c.at < to).sort((a, b) => a.at - b.at).map(c => c.subject);
    rows.push({ key: t.key, from: new Date((t.first * 60 + done) * 1000).toISOString(), to: iso(t.last + 1), seconds,
      summary: commitList(subjects), logged: done });
  }
  return { rows: rows.sort((a, b) => a.from.localeCompare(b.from)), small };
}
