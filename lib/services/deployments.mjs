import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { keysIn } from '../keys.mjs';
import { fullKey } from '../project.mjs';
import { git, logEntries } from '../git.mjs';

const valid = sha => /^[a-f0-9]{40}$/i.test(sha);
async function includes(path, tip, deployed) {
  if (!valid(tip) || !valid(deployed)) return null;
  try {
    await git(path, ['merge-base', '--is-ancestor', tip, deployed]);
    return true;
  } catch (e) { return e.code === 1 ? false : null; }
}

const jobsFor = (ci, r) => ci.repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin);

async function environments(ci, r) {
  const jobs = jobsFor(ci, r);
  if (!jobs) return [];
  const mappings = [jobs, ...(jobs.environments ?? [])];
  const rows = [];
  for (const job of mappings) {
    const row = await deployment(ci, r, includes, { releaseOwner: jobs.releaseOwner, ...job });
    if (row) rows.push(row);
  }
  return rows;
}

export async function deployment(ci, repo, contains = includes, jobs = jobsFor(ci, repo)) {
  const { name, path, state } = repo;

  if (!jobs?.environment || !jobs.deploy) return null;
  const history = await ci.jobBuilds(jobs.deploy);
  const last = history.find(b => b.state === 'SUCCESS');
  const previous = history.filter(b => b.state === 'SUCCESS')[1]?.sha;
  let changes = null;
  if (valid(previous) && valid(last?.sha) && await contains(path, previous, last.sha)) {
    const commits = await logEntries(path, ['-n', '30', previous + '..' + last.sha]).catch(() => null);
    changes = commits?.map(c => ({ ...c, tickets: keysIn(c.subject).map(fullKey) })) ?? null;
  }
  return { smokeTarget: smokeTarget(jobs, last, path), owner: jobs.releaseOwner, changes, smokeReady: !!jobs.smoke && !!last && last === history[0], name, environment: jobs.environment, runningVersion: null,
    number: last?.number, sha: last?.sha, at: last?.at, artifact: last?.artifact,
    previous,
    included: last ? await contains(path, state.localSha ?? state.remoteSha, last.sha) : null };
}

const jobId = job => createHash('sha256').update(job).digest('hex');
function smokeTarget(jobs, build, path) {
  if (!jobs.smoke || !build) return null;
  return jobId(JSON.stringify([path, jobs.environment, jobs.deploy, jobs.smoke, jobs.smokeConfig,
    build.number, build.sha, build.at, build.artifact]));
}

const queueOf = queued => /\/queue\/item\/(\d+)\/?$/.exec(queued)?.[1];
const reportError = e => console.warn('[release]', e.message);

export async function followJob(ci, events, { key, repo, kind, job, queued, environment, deploy, ref, attempts = 120 }, wait = () => new Promise(resolve => setTimeout(resolve, 30000).unref())) {
  const queueId = queueOf(queued);
  if (!queueId || !job) return;
  for (let i = 0; i < attempts; i++) {
    await wait();
    const build = (await ci.jobBuilds(job).catch(() => [])).find(b => String(b.queueId) === queueId);
    if (!build || build.state === 'RUNNING') continue;
    const data = { environment, deploy, kind, state: build.state, number: build.number };
    return events.append({ key, repo, ref, data, kind: build.state === 'SUCCESS' ? 'release.passed' : 'release.failed',
      text: repo + ' ' + environment + ' ' + kind + ' #' + build.number + ' · ' + build.state });
  }
  return events.append({ key, repo, ref, kind: 'release.unknown', text: repo + ' ' + kind + ' result unknown after two hours.' });
}

export function createDeployments({ ci: provider, events, ticketRepos, runCiJob, httpError, started = () => {} }) {
  return {
    async resume(ticketFor, wait) {
      const recent = await events.read({ kinds: ['release.queued', 'release.passed', 'release.failed', 'release.unknown'] });
      const closed = new Set(recent.filter(e => e.kind !== 'release.queued').map(e => e.ref));
      for (const e of recent) {
        if (e.kind !== 'release.queued' || !e.ref || closed.has(e.ref)) continue;
        closed.add(e.ref);
        const { environment, deploy, kind, queue, jobHash } = e.data;
        const attempts = Math.min(120, Math.ceil((Date.parse(e.at) + 7200000 - Date.now()) / 30000));
        const t = ticketFor(e.key);
        const r = t && (await ticketRepos(t)).find(row => row.name === e.repo);
        const ci = provider(), jobs = r && jobsFor(ci, r);
        if (!(attempts > 0) || !['deploy', 'smoke'].includes(kind) || !jobs?.[kind] ||
            jobs.environment !== environment || jobId(jobs[kind]) !== jobHash || !/^\d+$/.test(queue)) {
          await events.append({ key: e.key, repo: e.repo, ref: e.ref, kind: 'release.unknown', text: 'Tracking expired or configuration changed. Check Jenkins.' });
          continue;
        }
        followJob(ci, events, { key: e.key, repo: e.repo, ref: e.ref, kind, job: jobs[kind],
          queued: '/queue/item/' + queue, environment, deploy, attempts }, wait).catch(reportError);
      }
    },
    async overview(sprint) {
      const services = new Map(), rows = [], ci = provider();
      for (const t of sprint.tickets) {
        for (const r of await ticketRepos(t)) {
          if (!services.has(r.path)) services.set(r.path, { r, tips: [] });
          services.get(r.path).tips.push({ key: t.key, tip: r.state.localSha ?? r.state.remoteSha });
        }
      }
      for (const { r, tips } of services.values()) {
        for (const receipt of await environments(ci, r)) {
          const tickets = await Promise.all(tips.map(async ({ key, tip }) => ({ key, included: await includes(r.path, tip, receipt.sha) })));
          rows.push({ name: r.name, environment: receipt.environment, sha: receipt.sha, artifact: receipt.artifact, number: receipt.number, tickets });
        }
      }
      return { rows };
    },
    async list(t) {
      const rows = (await Promise.all((await ticketRepos(t)).map(r => environments(provider(), r)))).flat();
      const releases = await events.read({ key: t.key, kinds: ['release.queued', 'release.passed', 'release.failed', 'release.unknown'] });
      for (const r of rows) {
        const requested = r.smokeTarget && releases.find(e => e.kind === 'release.queued' && e.repo === r.name &&
          e.data?.kind === 'smoke' && e.data.target === r.smokeTarget);
        if (requested) {
          const result = releases.find(e => e.ref === requested.ref && e.kind !== 'release.queued');
          r.smoke = result ? result.data?.state ?? 'Unknown' : 'Queued';
        }
      }
      return { rows };
    },
    async start(t, r, kind, b) {
      const ci = provider(), jobs = ci.repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin);
      if (kind === 'smoke') {
        if (!jobs?.smoke || !jobs.environment || !jobs.deploy || !b.deploy) throw httpError(409, 'Configure smoke and check deployments first.');
        const latest = (await ci.jobBuilds(jobs.deploy))[0];
        if (latest?.state !== 'SUCCESS' || latest.number !== b.deploy || smokeTarget(jobs, latest, r.path) !== b.target || jobs.smoke !== b.job || jobs.environment !== b.environment)
          throw httpError(409, 'Deployment or job changed. Check deployments again.');
      }
      if (kind === 'smoke') {
        const current = jobsFor(provider(), r);
        if (current?.smoke !== jobs.smoke || current.deploy !== jobs.deploy || current.smokeConfig !== jobs.smokeConfig ||
            current.environment !== jobs.environment) throw httpError(409, 'Smoke settings changed. Check deployments again.');
      }
      const result = await runCiJob(r, kind);
      started({ key: t.key, repo: r.name, kind, job: jobs?.[kind], queueId: queueOf(result.queued) });
      if (jobs?.environment && kind !== 'artifact') {
        const ref = randomUUID(), queue = queueOf(result.queued);
        const record = { key: t.key, repo: r.name, ref };
        const data = { environment: jobs.environment, kind, queue, jobHash: jobId(jobs[kind]) };
        if (kind === 'smoke') Object.assign(data, { deploy: b.deploy, target: b.target });
        await events.append({ ...record, kind: 'release.queued', text: r.name + ' ' + kind + ' queued', data }).catch(reportError);
        if (!queue) {
          await events.append({ ...record, kind: 'release.unknown', text: 'Jenkins accepted the job without a queue ID. Check it manually.' }).catch(reportError);
          return result;
        }
        followJob(ci, events, { ...record, kind, job: jobs[kind], queued: result.queued,
          environment: jobs.environment, deploy: b.deploy }).catch(reportError);
      }
      return result;
    },
  };
}
