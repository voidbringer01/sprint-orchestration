import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployment } from '../lib/services/deployments.mjs';

const repo = { name: 'api', path: 'api', state: { localSha: 'a'.repeat(40) } };
const builds = [{ number: 4, state: 'FAILURE' }, { number: 3, state: 'SUCCESS', sha: 'b'.repeat(40), artifact: 'api.jar' }];
const ci = { repoJobsOf: () => ({ environment: 'test', deploy: 'job' }), jobBuilds: async () => builds };

test('last successful deploy records artifact and ancestry separately from runtime', async () => {
  const row = await deployment(ci, repo, async (_, tip, sha) => tip === repo.state.localSha && sha === builds[1].sha);
  assert.equal(row.number, 3);
  assert.equal(row.artifact, 'api.jar');
  assert.equal(row.included, true);
  assert.equal(row.runningVersion, null);
  assert.equal(await deployment({ repoJobsOf: () => ({ deploy: 'job' }) }, repo), null);
  assert.equal((await deployment({ ...ci, jobBuilds: async () => [] }, repo)).included, null);
});
