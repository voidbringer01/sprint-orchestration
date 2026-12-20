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

test('sprint deployments query each dedicated job once and distinguish two ticket tips', async t => {
  const { createJenkins } = await import('../lib/ci/jenkins.mjs');
  const { createDeployments } = await import('../lib/services/deployments.mjs');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join, basename } = await import('node:path');
  const cwd = mkdtempSync(join(tmpdir(), 'hq-deploy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=demo@example.invalid', ...args], { cwd }).toString().trim();
  git('init', '-q', '-b', 'main');
  for (const title of ['first', 'second']) git('commit', '--allow-empty', '-qm', title);
  const before = git('rev-parse', 'HEAD~1'), after = git('rev-parse', 'HEAD');
  const folder = basename(cwd);
  const jenkins = createJenkins({ url: 'https://ci.example', repoJobs: {
    [folder]: { environment: 'test', deploy: 'job/test', otherDeploys: 'dev=job/dev;bad=https://other.example/job' },
  } });
  const calls = [];
  const service = createDeployments({ ci: () => ({ ...jenkins, jobBuilds: async job => {
    calls.push(job);
    return [{ number: 2, state: 'SUCCESS', sha: job.endsWith('/dev/') ? after : before }];
  } }), ticketRepos: async t => [{ name: 'api', path: cwd, state: { localSha: t.sha } }] });
  const { rows } = await service.overview({ tickets: [{ key: 'T-1', sha: before }, { key: 'T-2', sha: after }] });
  assert.deepEqual(calls, ['https://ci.example/job/test/', 'https://ci.example/job/dev/']);
  assert.deepEqual(rows.map(r => r.tickets.map(t => t.included)), [[true, false], [true, true]]);
});

test('restart follows the saved queue without repeating dispatch or accepting a stale smoke request', async () => {
  const { createDeployments } = await import('../lib/services/deployments.mjs');
  const log = [], events = { append: async e => log.push({ ...e, at: new Date().toISOString() }), read: async () => log };
  const provider = { repoJobsOf: () => ({ environment: 'test', deploy: 'job', smoke: 'check' }),
    jobBuilds: async () => [{ queueId: 34, number: 55, state: 'SUCCESS' }] };
  let launches = 0;
  const ticket = { key: 'T-1' };
  const options = { events, ci: () => provider, ticketRepos: async () => [repo],
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    runCiJob: async () => { launches++; return { queued: '/queue/item/34/' }; } };
  await createDeployments(options).start(ticket, repo, 'deploy', {});
  const fresh = createDeployments(options);
  await fresh.resume(() => ticket, async () => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(log.map(e => e.kind), ['release.queued', 'release.passed']);
  await fresh.resume(() => ticket, async () => {});
  await assert.rejects(fresh.start(ticket, repo, 'smoke', { deploy: 54, job: 'check', environment: 'test' }), { status: 409 });
  assert.equal(launches, 1);
  assert.equal(log.length, 2);
});

test('Sentry imports group by first release and discard private fields', async () => {
  const { incidentRows } = await import('../public/ws/sprint/incidents.js');
  const raw = [{ shortId: 'API-7', firstRelease: { version: 'v1' }, lastRelease: { version: 'v2' },
    title: 'Missing rows', count: '9', firstSeen: '2026-01-01T00:00:00Z', user: 'private', project: { slug: 'backend' } }];
  const [row] = incidentRows(JSON.stringify(raw), 'api');
  assert.deepEqual(row, { id: 'API-7', version: 'v1', repo: 'api', symptom: 'Missing rows', count: 9, firstSeen: '2026-01-01T00:00:00.000Z' });
  assert.throws(() => incidentRows(JSON.stringify([{ ...raw[0], firstRelease: null }])));
});

test('smoke verification stays with one build and the latest request after a job change', async () => {
  const { createDeployments } = await import('../lib/services/deployments.mjs');
  const jobs = { environment: 'test', deploy: 'deploy', smoke: 'check', smokeConfig: 'a' };
  const build = { state: 'SUCCESS', number: 9, at: '2026-01-01' };
  const provider = { repoJobsOf: () => jobs, jobBuilds: async () => [build] };
  const log = [], events = { read: async () => log };
  const service = createDeployments({ ci: () => provider, events, ticketRepos: async () => [repo],
    httpError: (status, message) => Object.assign(new Error(message), { status }) });
  const ticket = { key: 'T-1' };
  const row = async () => (await service.list(ticket)).rows[0];
  const target = (await row()).smokeTarget;
  const request = { repo: repo.name, kind: 'release.queued', ref: 'old', data: { kind: 'smoke', target } };
  log.push({ kind: 'release.passed', ref: 'old', data: { state: 'SUCCESS' } }, request);
  assert.equal((await row()).smoke, 'SUCCESS');
  log.unshift({ ...request, ref: 'new' });
  assert.equal((await row()).smoke, 'Queued');
  jobs.smokeConfig = 'b';
  assert.equal((await row()).smoke, undefined);
  await assert.rejects(service.start(ticket, repo, 'smoke', { environment: 'test', deploy: 9, job: 'check', target }), { status: 409 });
});
