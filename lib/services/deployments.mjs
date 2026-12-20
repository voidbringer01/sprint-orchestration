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
