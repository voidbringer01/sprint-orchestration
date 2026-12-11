// CI port: the jobs configured per repo folder, their builds, and why a build failed. Build states are SUCCESS | FAILURE |
// UNSTABLE | ABORTED | RUNNING; test/contracts/ci.contract.mjs checks an adapter against the shapes. Add a vendor to CI_SERVERS.
import { createJenkins } from './jenkins.mjs';

export const CI_PORT = ['name', 'url', 'configured', 'clearCache', 'stats', 'check', 'isFailed', 'failureSummary', 'branchJob',
  'repoJobsOf', 'lastBuild', 'jobBuilds', 'buildFailure', 'runJob'];

export const CI_SERVERS = { jenkins: { label: 'Jenkins', create: createJenkins } };

/** The adapter for `type`, or null for an unknown type. */
export function createCi({ type = 'jenkins', ...config } = {}) {
  return CI_SERVERS[type]?.create(config) ?? null;
}
