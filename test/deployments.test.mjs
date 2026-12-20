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

test('only the exact queued job can finish a smoke follow-up', async () => {
  const { followJob } = await import('../lib/services/deployments.mjs');
  let reads = 0;
  const provider = { jobBuilds: async () => [{ queueId: 7, state: 'SUCCESS' }, { queueId: 9, number: 12, state: ++reads === 1 ? 'RUNNING' : 'FAILURE' }] };
  const result = await followJob(provider, { append: e => e }, { key: 'T-1', repo: 'api', job: 'smoke', kind: 'smoke',
    deploy: 3, queued: 'https://ci.example/queue/item/9/' }, async () => {});
  assert.equal(result.kind, 'release.failed');
  assert.equal(result.data.deploy, 3);
  assert.equal(reads, 2);
  assert.equal((await deployment(ci, repo)).smokeReady, false);
});

test('rollback needs an owner and a concrete check and preserves audit rows', async () => {
  const { recovery } = await import('../public/ws/sprint/release-plan.js');
  const plan = { owner: 'Ana', previous: '1.1', reverse: 'Restore exporter', irreversible: 'Keep audit rows', verify: 'Export two rows, verify two audit entries' };
  assert.match(recovery(plan), /Keep audit rows/);
  assert.throws(() => recovery({ ...plan, owner: ' ' }));
  assert.throws(() => recovery({ ...plan, verify: '' }));
});

test('rollout highlights the API-only pause and refuses invalid prerequisites', async () => {
  const { rollout } = await import('../public/ws/sprint/release-plan.js');
  assert.match(rollout('UI: API\nAPI')[0], /updated API · still old UI/);
  assert.throws(() => rollout('API: UI\nUI: API'));
  assert.throws(() => rollout('UI: API'));
});

test('incident import retains only the summary and rejects duplicate version links', async () => {
  const { incidentRows } = await import('../public/ws/sprint/incidents.js');
  const row = { id: 'E1', repo: 'api', version: 'v2', symptom: 'missing rows', count: 1, firstSeen: '2026-01-01', token: 'private' };
  assert.equal(incidentRows(JSON.stringify([row]))[0].token, undefined);
  assert.throws(() => incidentRows(JSON.stringify([row, row])));
});

test('incident trace shows two candidates in the affected service only', async () => {
  const { candidates } = await import('../public/ws/sprint/trace.js');
  const row = { name: 'api', at: '2026-01-01', owner: 'Search', changes: [1, 2].map(i => ({ hash: i, subject: 'sort', tickets: ['T-' + i] })) };
  const text = candidates({ repo: 'api', firstSeen: '2026-01-02', symptom: 'Missing rows' }, [row, { ...row, name: 'ui', owner: 'Other' }]);
  assert.match(text, /Search[\s\S]+T-1[\s\S]+T-2/);
  assert.doesNotMatch(text, /Other/);
});
