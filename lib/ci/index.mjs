// CI port: the jobs configured per repo folder, their builds, and why a build failed.
// Branch jobs accept a third argument (origin URL or parsed repository ref). repoJobsOf and runJob
// accept the origin after the base branch. lastBuild can restrict status to the requested sha.
// States: SUCCESS | FAILURE | UNSTABLE | ABORTED | RUNNING; test/contracts/ci.contract.mjs checks an adapter against the shapes. Add a vendor to CI_SERVERS.
import { createGitHubActions } from './github-actions.mjs';
import { createJenkins } from './jenkins.mjs';

export const CI_PORT = ['name', 'url', 'configured', 'clearCache', 'stats', 'check', 'isFailed', 'failureSummary', 'branchJob',
  'repoJobsOf', 'lastBuild', 'jobBuilds', 'buildFailure', 'runJob'];

export const CI_SERVERS = { actions: { label: 'GitHub Actions', create: createGitHubActions }, jenkins: { label: 'Jenkins', create: createJenkins } };

/** The adapter for `type`, or null for an unknown type. */
export function createCi({ type = 'jenkins', ...config } = {}) {
  return CI_SERVERS[type]?.create(config) ?? null;
}
