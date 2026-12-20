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

export async function deployment(ci, repo, contains = includes) {
  const { name, path, state } = repo;
  const jobs = ci.repoJobsOf(basename(path), state.baseRef?.replace(/^origin\//, ''), state.origin);
  if (!jobs?.environment || !jobs.deploy) return null;
  const history = await ci.jobBuilds(jobs.deploy);
  const last = history.find(b => b.state === 'SUCCESS');
  const previous = history.filter(b => b.state === 'SUCCESS')[1]?.sha;
  let changes = null;
  if (valid(previous) && valid(last?.sha) && await contains(path, previous, last.sha)) {
    const commits = await logEntries(path, ['-n', '30', previous + '..' + last.sha]).catch(() => null);
    changes = commits?.map(c => ({ ...c, tickets: keysIn(c.subject).map(fullKey) })) ?? null;
  }
  return { owner: jobs.releaseOwner, changes, smokeReady: !!jobs.smoke && !!last && last === history[0], name, environment: jobs.environment, runningVersion: null,
    number: last?.number, sha: last?.sha, at: last?.at, artifact: last?.artifact,
    previous,
    included: last ? await contains(path, state.localSha, last.sha) : null };
}

export async function followJob(ci, events, { key, repo, kind, job, queued, environment, deploy }, wait = () => new Promise(resolve => setTimeout(resolve, 30000).unref())) {
  const queueId = /\/queue\/item\/(\d+)\/?$/.exec(queued)?.[1];
  if (!queueId || !job) return;
  for (let i = 0; i < 120; i++) {
    await wait();
    const build = (await ci.jobBuilds(job).catch(() => [])).find(b => String(b.queueId) === queueId);
    if (!build || build.state === 'RUNNING') continue;
    const data = { environment, deploy, kind, state: build.state, number: build.number };
    return events.append({ key, repo, data, kind: build.state === 'SUCCESS' ? 'release.passed' : 'release.failed',
      text: repo + ' ' + environment + ' ' + kind + ' #' + build.number + ' · ' + build.state });
  }
  return events.append({ key, repo, kind: 'release.unknown', text: repo + ' ' + kind + ' result unknown after two hours.' });
}

export function createDeployments({ ci: provider, events, ticketRepos, runCiJob, httpError }) {
  return {
    async list(t) {
      const rows = await Promise.all((await ticketRepos(t)).map(r => deployment(provider(), r)));
      const releases = await events.read({ key: t.key, kinds: ['release.passed', 'release.failed'] });
      for (const r of rows.filter(Boolean)) {
        r.smoke = releases.find(e => e.repo === r.name && e.data?.kind === 'smoke' &&
          e.data.environment === r.environment && e.data.deploy === r.number)?.data.state;
      }
      return { rows: rows.filter(Boolean) };
    },
    async start(t, r, kind, b) {
      const ci = provider(), jobs = ci.repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin);
      if (kind === 'smoke') {
        if (!jobs?.smoke || !jobs.environment || !jobs.deploy || !b.deploy) throw httpError(409, 'Configure smoke and check deployments first.');
        const latest = (await ci.jobBuilds(jobs.deploy))[0];
        if (latest?.state !== 'SUCCESS' || latest.number !== b.deploy || jobs.smoke !== b.job || jobs.environment !== b.environment)
          throw httpError(409, 'Deployment or job changed. Check deployments again.');
      }
      const result = await runCiJob(r, kind);
      if (jobs?.environment && kind !== 'artifact') {
        followJob(ci, events, { key: t.key, repo: r.name, kind, job: jobs[kind], queued: result.queued,
          environment: jobs.environment, deploy: b.deploy }).catch(e => console.warn('[release]', e.message));
      }
      return result;
    },
  };
}
