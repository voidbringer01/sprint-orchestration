// Work log suggestions for a day and posting them to the tracker. The rules are in lib/worklog.mjs.
import { isLocalKey } from '../project.mjs';
import { checkSource } from './issue-import.mjs';
import { COMMENT_MAX, suggestWorklog } from '../worklog.mjs';
import { sessionKeys } from '../sessions.mjs';
import { myCommits } from '../git.mjs';
import { fullKey } from '../project.mjs';

const MINUTE = 60_000;
const dayBounds = day => { const start = new Date(`${day}T00:00:00`), end = new Date(start); end.setDate(end.getDate() + 1); return [start, end]; };

/** sessionsSince(ms) → transcripts active since then, [] when Claude sessions are off. */
export function createWorklog({ hq, sessionsSince, ticketRepos, tracker, trackerName, trackerConfigured, httpError }) {
  const support = () => {
    if (!trackerConfigured()) return { configured: false, supported: false, name: trackerName() };
    return { configured: true, supported: !!tracker().capabilities.worklog, name: tracker().name };
  };

  /** A commit on several tickets' branches (a branch cut from another ticket's) belongs to the one with the fewest commits over the base. */
  async function commitsOf(sprint, start, end) {
    const out = new Map();
    await Promise.all(sprint.tickets.map(async t => {
      for (const r of await ticketRepos(t)) {
        // A branch whose tip is older than the day has nothing in it: no git process for it.
        if (!r.state.ref || Date.parse(r.state.lastCommit?.date) < start) continue;
        const ahead = r.state.ahead ?? 0;
        for (const c of await myCommits(r.path, r.state, start.toISOString(), end.toISOString()).catch(() => [])) {
          const had = out.get(c.hash);
          if (!had || ahead < had.ahead) out.set(c.hash, { key: t.key, at: Math.floor(Date.parse(c.date) / MINUTE), subject: c.subject, ahead });
        }
      }
    }));
    return [...out.values()];
  }

  /** The rows for a day (YYYY-MM-DD, local time) of the sprint's tickets; time on other tickets is only named. */
  async function draft(sprint, day) {
    const s = support();
    if (!s.supported) return { ...s, day };
    const [start, end] = dayBounds(day);
    const [sessions, commits] = await Promise.all([sessionsSince(start.getTime()), commitsOf(sprint, start, end)]);
    const input = { from: start.getTime() / MINUTE, to: end.getTime() / MINUTE, commits,
      sessions: sessions.map(x => ({ keys: x.keys ?? [...sessionKeys(x, hq).keys()].map(fullKey), minutes: x.minutes, prompts: x.prompts })) };
    const onBoard = new Map(sprint.tickets.filter(t => !isLocalKey(t.key)).map(t => [t.key, t]));
    const keys = suggestWorklog(input).rows.map(r => r.key).filter(k => onBoard.has(k));
    const logged = {}, errors = {};
    await Promise.all(keys.map(async key => {
      try { checkSource(tracker(), onBoard.get(key)); logged[key] = (await tracker().worklogs(key, start.toISOString(), end.toISOString())).reduce((a, w) => a + w.seconds, 0); }
      catch (e) { errors[key] = e.message; }
    }));
    const { rows, small } = suggestWorklog({ ...input, logged });
    return { ...s, day,
      rows: rows.filter(r => onBoard.has(r.key)).map(r => ({ ...r, title: onBoard.get(r.key).plan?.title || onBoard.get(r.key).title, error: errors[r.key] ?? null })),
      small: small.filter(r => onBoard.has(r.key)),
      offBoard: [...rows, ...small].values().filter(r => !onBoard.has(r.key)).map(r => ({ key: r.key, seconds: r.seconds })).toArray() };
  }

  /** One entry. `logged` is what the dialog showed as logged that day: when the tracker has more now, this row is only
   *  the difference (a retry after a timeout, a second page); anything else changed is refused. */
  async function log(t, b) {
    const s = support();
    if (!s.configured) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
    if (!s.supported) throw httpError(409, `${s.name} cannot log work from HQ.`);
    const started = Date.parse(b.started ?? ''), seconds = Number(b.seconds), comment = String(b.comment ?? '').trim();
    if (Number.isNaN(started) || started > Date.now()) throw httpError(400, 'started must be a time that is not in the future.');
    if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86_400) throw httpError(400, 'seconds must be a whole number from 60 to 86400.');
    if (comment.length > COMMENT_MAX) throw httpError(400, `The comment is too long (${COMMENT_MAX} characters max).`);
    const shown = Number(b.logged ?? 0);
    if (!Number.isInteger(shown) || shown < 0) throw httpError(400, 'logged must be a whole number of seconds.');
    const at = new Date(started).toISOString(), day = new Date(started).toLocaleDateString('sv-SE'), [start, end] = dayBounds(day);
    checkSource(tracker(), t);
    const tr = tracker(), url = tr.browseUrl(t.key);
    const mine = await tr.worklogs(t.key, start.toISOString(), end.toISOString());
    const now = mine.reduce((a, w) => a + w.seconds, 0);
    if (now !== shown) {
      if (now - shown === seconds && mine.some(w => w.started === at && w.seconds === seconds)) return { ok: true, already: true, day, seconds, url };
      throw httpError(409, `Your ${s.name} entries on ${t.key} for ${day} changed since the dialog opened: open it again.`);
    }
    await tr.addWorklog(t.key, { started: at, seconds, comment });
    return { ok: true, day, seconds, url };
  }

  return { draft, log };
}
