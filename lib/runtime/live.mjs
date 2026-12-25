import { existsSync, watch } from 'node:fs';
import { join } from 'node:path';

const PLAN_FILE = /^(sprint-\d+|board|ref|templates)[\\/]|^(REPOS|CLAUDE|AGENTS)\.md$/;

/** Live updates: a watched file or a service says what changed → the observer looks again and the open pages are told (Server-Sent Events). */
export function createLive({ hq, roots, on, look, plansChanged, sessionsChanged }) {
  const listeners = new Set();
  const timers = new Map();
  // For the Sync page: last event sent per kind, and whether each folder watcher runs (sessions: one per agent's folder).
  const eventStats = {}, watchStats = {};

  function send(message, { skipBusy = false } = {}) {
    const packet = `data: ${JSON.stringify(message)}\n\n`;
    for (const res of listeners) if (!skipBusy || !res.writableNeedDrain) res.write(packet);
  }

  /** At most one event per kind per `ms`; a steady stream of writes (a running session) still gets through. */
  function changed(kind, ms) {
    if (kind === 'sessions') sessionsChanged();
    if (timers.has(kind)) {
      if (ms) return;
      clearTimeout(timers.get(kind));
    }
    timers.set(kind, setTimeout(() => {
      timers.delete(kind);
      eventStats[kind] = Date.now();
      if (!on()) return;
      if (kind === 'git' || kind === 'remote') look({ remote: true });
      else if (kind === 'sessions' || kind === 'plans') look();
      send({ kind });
    }, ms));
  }

  function watchDir(dir, match, kind, ms, onMatch) {
    const state = { dir, active: false, error: null };
    try {
      watch(dir, { recursive: true }, (_, f) => { if (f && match(String(f))) { onMatch?.(); changed(kind, ms); } })
        .on('error', e => Object.assign(state, { active: false, error: e.message })).unref();
      state.active = true;
    } catch (e) {
      state.error = e.message;
      console.warn(`Not watching ${dir} (${e.message}) — use Rescan.`);
    }
    return state;
  }

  const plansWatched = () => watchStats.plans?.active === true;
  /** Nothing to watch before the setup wizard made the workspace; it calls this again. */
  function watchPlans() {
    if (existsSync(hq) && !plansWatched()) watchStats.plans = watchDir(hq, f => PLAN_FILE.test(f), 'plans', 500, plansChanged);
  }

  function start() {
    watchPlans();
    const dirs = Object.values(roots).filter(dir => existsSync(dir));
    watchStats.sessions = (dirs.length ? dirs : [roots.claude]).map(dir => watchDir(dir, f => f.endsWith('.jsonl'), 'sessions', 5000));
    if (existsSync(join(hq, 'reviews'))) watchStats.reviews = watchDir(join(hq, 'reviews'), f => f.endsWith('.json'), 'reviews', 1000); // the review sessions and /review-pr write here
  }

  return { listeners, send, changed, start, watchPlans, plansWatched, status: () => ({ watchers: watchStats, events: eventStats, pages: listeners.size }) };
}
