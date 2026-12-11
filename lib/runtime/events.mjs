// The event log: what HQ saw happen and what it did, one JSON line per event in <dir>/YYYY-MM.jsonl. A record, not a
// source of truth: plans, git and the services stay that.
import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MONTH_FILE = /^\d{4}-\d{2}\.jsonl$/;

export function createEventLog({ dir, now = () => new Date() }) {
  const listeners = new Set();
  let queue = Promise.resolve();

  /** Writes one event ({ kind, text, key?, repo?, url?, ref?, data? }; `at` defaults to now) and tells the listeners. */
  function append(ev) {
    if (!/^[a-z][\w.-]*$/.test(ev?.kind ?? '')) return Promise.reject(new Error(`Not an event kind: ${ev?.kind}`));
    const event = { at: now().toISOString(), ...ev };
    const write = async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, `${event.at.slice(0, 7)}.jsonl`), JSON.stringify(event) + '\n');
      for (const fn of listeners) try { fn(event); } catch (e) { console.warn(`[events] listener: ${e.message}`); }
      return event;
    };
    const done = queue.then(write);
    queue = done.catch(() => {});
    return done;
  }

  /** Events newest first, optionally since an ISO time, for one ticket key, of some kinds, at most `limit`. */
  async function read({ since = '', key = null, kinds = null, limit = 500 } = {}) {
    await queue;
    const files = (await readdir(dir).catch(() => [])).filter(f => MONTH_FILE.test(f) && f.slice(0, 7) >= since.slice(0, 7)).sort().reverse();
    const out = [];
    for (const f of files) {
      const lines = (await readFile(join(dir, f), 'utf8')).split('\n').reverse();
      for (const line of lines) {
        let ev;
        try { ev = JSON.parse(line); } catch { continue; } // a crash mid-write leaves a partial last line
        if (since && ev.at < since) continue;
        if (key && ev.key !== key) continue;
        if (kinds && !kinds.includes(ev.kind)) continue;
        out.push(ev);
      }
      if (out.length >= limit) break; // older month files hold only older events
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }

  /** Calls fn with each new event; returns the function that stops it. */
  function on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { append, read, on };
}
