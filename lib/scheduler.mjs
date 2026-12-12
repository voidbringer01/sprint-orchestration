// Runs the jobs that keep HQ current, while a page is open. The server calls tick() every few seconds; a job runs when
// its time has come and no other job of the same service is running. Each failure in a row doubles its wait.
// job = { id, label, service, everyMs(), enabled(), run() }; run() tells the pages itself when something changed and
// rejects when the job failed.
const LONGEST_WAIT = 60 * 60_000;

export function createScheduler({ jobs, open, now = Date.now, random = Math.random, warn = console.warn }) {
  const fresh = () => ({ since: now(), early: random() * 0.1, failures: 0, running: false, failing: false, lastAt: null, lastError: null, lastErrorAt: null });
  const states = new Map(jobs.map(j => [j, fresh()]));

  /** The jitter only makes a job earlier, so what it loads is renewed before a cache of the same length runs out. */
  function nextAt(job) {
    const s = states.get(job), every = job.everyMs();
    return s.since + Math.min(every * 2 ** s.failures, Math.max(every, LONGEST_WAIT)) * (1 - s.early);
  }

  async function start(job) {
    const s = states.get(job);
    Object.assign(s, { since: now(), early: random() * 0.1, running: true });
    try {
      await job.run();
      Object.assign(s, { failures: 0, failing: false });
    } catch (e) {
      Object.assign(s, { failures: s.failures + 1, failing: true, lastError: e.message, lastErrorAt: now() });
      warn(`[${job.id}] ${e.message}`);
    }
    Object.assign(s, { running: false, lastAt: now() });
  }

  const busy = service => jobs.some(j => j.service === service && states.get(j).running);

  /** Starts what is due, the longest waiting first; resolves when those runs have ended. */
  async function tick() {
    if (!open()) return;
    const due = jobs.filter(j => j.enabled() && nextAt(j) <= now()).sort((a, b) => nextAt(a) - nextAt(b));
    await Promise.all(due.map(j => (busy(j.service) ? null : start(j))));
  }

  /** After a settings or token change: end the longer waits, so a job does not wait out a problem that may be fixed. */
  const reset = () => { for (const s of states.values()) s.failures = 0; };

  /** For the pages. `failing` = the last run failed; lastError stays after a success. */
  const status = () => jobs.map(j => {
    const { running, failing, lastAt, lastError, lastErrorAt } = states.get(j), enabled = j.enabled();
    return { id: j.id, label: j.label, enabled, running, failing, lastAt, nextAt: enabled ? nextAt(j) : null, lastError, lastErrorAt };
  });

  return { tick, reset, status };
}
