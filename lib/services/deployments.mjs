import { basename } from 'node:path';
import { git } from '../git.mjs';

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
  return { name, environment: jobs.environment, runningVersion: null,
    number: last?.number, sha: last?.sha, at: last?.at, artifact: last?.artifact,
    previous: history.filter(b => b.state === 'SUCCESS')[1]?.sha,
    included: last ? await contains(path, state.localSha, last.sha) : null };
}
