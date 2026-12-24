// The CI builds HQ has seen: the last one of each ticket branch, and the jobs HQ started. Every look at the branches feeds it
// (remote.mjs); the scheduler job `running` asks again soon, but only for builds that run or are due.
import { keysIn } from '../keys.mjs';
import { fullKey } from '../project.mjs';

const EVERY_MS = 30_000, DUE_MS = 10 * 60_000, QUEUED_MS = 2 * 60 * 60_000;
const running = e => e.build?.state === 'RUNNING';

export function createBuilds({ ci, changed, now = Date.now }) {
  const seen = new Map(); // job url, or job url + queue id → { id, job, repo, key, branch | kind, sha, queueId, until, build, endedAt }

  function keep(e, last) {
    if (running(e) && last?.url === e.build.url && last.state !== 'RUNNING') e.endedAt = new Date(now()).toISOString();
    else if (last?.url !== e.build?.url) e.endedAt = null;
    e.build = last?.none ? null : last;
  }

  /** What a look at a ticket branch found. A pushed commit without a build yet means one is due. */
  function note({ job, repo, branch, sha }, last) {
    if (!last || last.error) return;
    const old = seen.get(job), e = old ?? { id: job, job, until: last.none ? now() + DUE_MS : 0 };
    if (old && old.sha !== sha) e.until = now() + DUE_MS;
    Object.assign(e, { site: ci().url, repo, branch, sha, key: keysIn(branch).map(fullKey)[0] });
    keep(e, last);
    seen.set(job, e);
  }

  /** HQ asked for a new build of this branch job. */
  function expect(job) {
    const e = seen.get(job);
    if (e) e.until = now() + DUE_MS;
  }

  /** HQ started an artifact, deploy or smoke job. Without a queue id its build cannot be told from others. */
  function started({ key, repo, kind, job, queueId }) {
    if (!job || !queueId) return;
    const id = `${job}#${queueId}`;
    seen.set(id, { id, job, key, repo, kind, queueId, site: ci().url, until: now() + QUEUED_MS, build: null });
    changed();
  }

  const mine = () => (ci().configured() ? [...seen.values()].filter(e => e.site === ci().url) : []);
  const queued = e => !!e.queueId && !e.build && e.until > now();
  const due = e => running(e) || queued(e) || (!e.queueId && e.until > now() && (!e.build || e.build.sha !== e.sha));

  async function ask(e) {
    const last = e.queueId ? (await ci().jobBuilds(e.job, { fresh: true })).find(b => String(b.queueId) === e.queueId)
      : await ci().lastBuild(e.job, { fresh: true, sha: e.sha });
    if (last?.error) throw new Error(last.error);
    if (!last) return false;
    const before = [e.build?.url, e.build?.state].join();
    keep(e, last);
    return before !== [e.build?.url, e.build?.state].join();
  }

  async function run() {
    const answers = await Promise.allSettled(mine().filter(due).map(ask));
    if (answers.some(a => a.value)) changed();
    if (answers.length && answers.every(a => a.status === 'rejected')) throw answers[0].reason;
  }

  return { note, expect, started,
    list: () => mine().filter(e => e.build || queued(e)).map(e => ({ ...e, failed: !!e.build && ci().isFailed(e.build.state) })),
    job: { id: 'running', label: 'Running builds', service: 'ci', everyMs: () => EVERY_MS, enabled: () => mine().some(due), run } };
}
