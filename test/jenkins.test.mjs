// Jenkins client against a fake Jenkins (no credentials or network needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let server, calls = [];
// Set before the module loads, so it never falls back to real credentials in the Windows user environment.
Object.assign(process.env, { JENKINS_USER: '', JENKINS_TOKEN: '', JENKINS_URL: '' });

before(async () => {
  server = http.createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const json = body => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.url.startsWith('/job/api/job/ci/job/feature%252FPROJ-1/lastBuild/api/json'))
      return json({ number: 7, result: 'FAILURE', building: false, timestamp: Date.parse('2026-11-30T12:00:00Z'), url: 'x/7/' });
    if (req.url.startsWith('/job/api/job/ci/job/feature%252FPROJ-2/lastBuild/api/json'))
      return json({ number: 3, result: null, building: true, timestamp: 0, url: 'x/3/' });
    if (req.url.includes('PROJ-3')) return res.writeHead(403).end();
    if (req.url === '/crumbIssuer/api/json') return res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'JSESSIONID=abc; Path=/' }).end(JSON.stringify({ crumbRequestField: 'Jenkins-Crumb', crumb: 'c1' }));
    if (req.method === 'POST' && req.url.startsWith('/job/api/job/release/buildWithParameters')) return res.writeHead(201, { location: 'q/1/' }).end();
    if (req.method === 'POST' && req.url === '/job/api/job/deploy/build')
      return res.writeHead(req.headers['jenkins-crumb'] === 'c1' && req.headers.cookie === 'JSESSIONID=abc' ? 201 : 403, { location: 'q/3/' }).end();
    if (req.method === 'POST' && req.url === '/job/web/job/ci/job/main/build') return res.writeHead(201, { location: 'q/4/' }).end();
    res.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  process.env.JENKINS_URL = `http://127.0.0.1:${server.address().port}/`;
  const { setRepoJobs } = await import('../lib/jenkins.mjs');
  setRepoJobs({
    api: { ci: 'job/api/job/ci', artifact: 'job/api/job/release', artifactParams: 'BRANCH={branch}, BUMP=patch', deploy: '/job/api/job/deploy/' },
    web: { ci: 'job/web/job/ci', ciBuildsArtifact: true },
    single: { ci: 'https://other.example/job/single', multibranch: false },
  });
});
after(() => server.close());

const base = () => process.env.JENKINS_URL.replace(/\/$/, '');

test('branchJob: multibranch CI gets the branch encoded twice; a plain job is used as is; no CI = null', async () => {
  const { branchJob, repoJobsOf } = await import('../lib/jenkins.mjs');
  assert.equal(branchJob('api', 'feature/PROJ-4122'), `${base()}/job/api/job/ci/job/feature%252FPROJ-4122/`);
  assert.equal(branchJob('single', 'feature/PROJ-1'), 'https://other.example/job/single/');
  assert.equal(branchJob('unknown', 'main'), null);
  assert.deepEqual(repoJobsOf('web', 'main'), { ci: `${base()}/job/web/job/ci/`, multibranch: true, ciBuildsArtifact: true, artifact: `${base()}/job/web/job/ci/job/main/`, deploy: null });
  assert.equal(repoJobsOf('api', 'main').deploy, `${base()}/job/api/job/deploy/`);
  assert.equal(repoJobsOf('unknown'), null);
});

test('lastBuild: null without credentials; failed, running, no build, refused', async () => {
  const { branchJob, lastBuild } = await import('../lib/jenkins.mjs');
  const job = k => branchJob('api', `feature/PROJ-${k}`);
  assert.equal(await lastBuild(job(1)), null);
  Object.assign(process.env, { JENKINS_USER: 'me', JENKINS_TOKEN: 'tok' });
  assert.deepEqual(await lastBuild(job(1)), { number: 7, state: 'FAILURE', url: 'x/7/', at: '2026-11-30T12:00:00.000Z' });
  assert.equal(calls.at(-1).auth, `Basic ${Buffer.from('me:tok').toString('base64')}`);
  assert.equal((await lastBuild(job(2))).state, 'RUNNING');
  assert.deepEqual(await lastBuild(job(9)), { none: true });
  assert.match((await lastBuild(job(3))).error, /Jenkins 403 — check JENKINS_USER/);
  Object.assign(process.env, { JENKINS_USER: '', JENKINS_TOKEN: '' });
});

test('runJob: parameters with {branch}, plain build without them, CI builds the artifact, crumb retry, errors', async () => {
  const { runJob } = await import('../lib/jenkins.mjs');
  await assert.rejects(runJob('api', 'artifact', 'develop'), /Jenkins is not set up/);
  Object.assign(process.env, { JENKINS_USER: 'me', JENKINS_TOKEN: 't' });
  calls = [];
  assert.deepEqual(await runJob('api', 'artifact', 'develop'), { queued: 'q/1/' });
  assert.equal(calls[0].url, '/job/api/job/release/buildWithParameters?BRANCH=develop&BUMP=patch');
  assert.deepEqual(await runJob('api', 'deploy', 'develop'), { queued: 'q/3/' });
  assert.deepEqual(await runJob('web', 'artifact', 'main'), { queued: 'q/4/' });
  await assert.rejects(runJob('web', 'deploy', 'main'), /No deploy job for web/);
  await assert.rejects(runJob('single', 'artifact', 'main'), /No artifact job for single/);
  Object.assign(process.env, { JENKINS_USER: '', JENKINS_TOKEN: '' });
});
