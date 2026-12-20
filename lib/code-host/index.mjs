// Code host port: where ticket branches live, their pull requests, and the commit statuses CI reports there.
// Optional insights(ref, commit) returns quality reports with title, result, count and annotations.
// Repos are refs { owner, name } from repoOf(remote URL); every other method takes one back.
// prComments gives the comments of open threads only, each with its thread and a url; with { resolved: true }, those of
// resolved threads only. Shapes and states are the
// ones the page shows today (PR states OPEN | MERGED | DECLINED | SUPERSEDED, build states SUCCESSFUL | FAILED |
// INPROGRESS | STOPPED); test/contracts/code-host.contract.mjs checks an adapter against them. Add a vendor to CODE_HOSTS.
import { createBitbucket } from './bitbucket.mjs';
import { createGitHub } from './github.mjs';

export const CODE_HOST_PORT = ['name', 'configured', 'clearCache', 'stats', 'check', 'repoOf', 'branchLinks', 'branchStatus',
  'openPrs', 'prComments', 'prDiff', 'replyComment', 'addComment', 'prActivity', 'me', 'decisions', 'decidePr', 'defaultReviewers', 'createPr', 'mergeState', 'mergePr'];

export const CODE_HOSTS = { bitbucket: { label: 'Bitbucket', create: createBitbucket }, github: { label: 'GitHub', create: createGitHub } };

/** The adapter for `type`, or null for an unknown type. */
export function createCodeHost({ type = 'bitbucket', ...config } = {}) {
  return CODE_HOSTS[type]?.create(config) ?? null;
}
