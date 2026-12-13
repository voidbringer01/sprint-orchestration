// Work log suggestions for a day and posting them to the tracker. The rules are in lib/worklog.mjs.
import { suggestWorklog } from '../worklog.mjs';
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

  async function commitsOf(sprint, start, end) {
    const out = [];
    await Promise.all(sprint.tickets.map(async t => {
      for (const r of await ticketRepos(t)) {
        // A branch whose tip is older than the day has nothing in it: no git process for it.
        if (!r.state.ref || Date.parse(r.state.lastCommit?.date) < start) continue;
        for (const c of await myCommits(r.path, r.state, start.toISOString(), end.toISOString()).catch(() => []))
          out.push({ key: t.key, at: Math.floor(Date.parse(c.date) / MINUTE), subject: c.subject });
      }
    }));
    return out;
  }

  /** The rows for a day (YYYY-MM-DD, local time) of the sprint's tickets; time on other tickets is only named. */
  async function draft(sprint, day) {
    const s = support();
    if (!s.supported) return { ...s, day };
    const [start, end] = dayBounds(day);
    const [sessions, commits] = await Promise.all([sessionsSince(start.getTime()), commitsOf(sprint, start, end)]);
    const input = { from: start.getTime() / MINUTE, to: end.getTime() / MINUTE, commits,
      sessions: sessions.map(x => ({ keys: [...sessionKeys(x, hq).keys()].map(fullKey), minutes: x.minutes, prompts: x.prompts })) };
    const onBoard = new Map(sprint.tickets.map(t => [t.key, t]));
    const keys = suggestWorklog(input).rows.map(r => r.key).filter(k => onBoard.has(k));
    const logged = {}, errors = {};
    await Promise.all(keys.map(async key => {
      try { logged[key] = (await tracker().worklogs(key, start.toISOString(), end.toISOString())).reduce((a, w) => a + w.seconds, 0); }
      catch (e) { errors[key] = e.message; }
    }));
    const { rows, small } = suggestWorklog({ ...input, logged });
    return { ...s, day,
      rows: rows.filter(r => onBoard.has(r.key)).map(r => ({ ...r, title: onBoard.get(r.key).plan?.title || onBoard.get(r.key).title, error: errors[r.key] ?? null })),
      small: small.filter(r => onBoard.has(r.key)),
      offBoard: [...rows, ...small].filter(r => !onBoard.has(r.key)).map(r => ({ key: r.key, seconds: r.seconds })) };
  }

  /** One entry; the same start and duration already among my entries of that day means it is there (a retry, a second page). */
  async function log(t, b) {
    const s = support();
    if (!s.configured) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
    if (!s.supported) throw httpError(409, `${s.name} cannot log work from HQ.`);
    const started = Date.parse(b.started ?? ''), seconds = Number(b.seconds), comment = String(b.comment ?? '').trim();
    if (Number.isNaN(started) || started > Date.now()) throw httpError(400, 'started must be a time that is not in the future.');
    if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86_400) throw httpError(400, 'seconds must be a whole number from 60 to 86400.');
    if (comment.length > 2000) throw httpError(400, 'The comment is too long (2000 characters max).');
    const at = new Date(started).toISOString(), day = new Date(started).toLocaleDateString('sv-SE'), [start, end] = dayBounds(day);
    const tr = tracker(), url = tr.browseUrl(t.key);
    if ((await tr.worklogs(t.key, start.toISOString(), end.toISOString())).some(w => w.started === at && w.seconds === seconds))
      return { ok: true, already: true, day, seconds, url };
    await tr.addWorklog(t.key, { started: at, seconds, comment });
    return { ok: true, day, seconds, url };
  }

  return { draft, log };
}
