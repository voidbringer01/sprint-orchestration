// Jenkins client against a fake Jenkins (no credentials or network needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildRevision, createJenkins } from '../lib/ci/jenkins.mjs';
import { ciContract } from './contracts/ci.contract.mjs';

let server, url, calls = [], down = null, number = 7;
test('multiple distinct Jenkins checkouts cannot identify a single tested revision', () => {
  const entry = char => ({ lastBuiltRevision: { SHA1: char.repeat(40) } });
  assert.equal(buildRevision([{}, entry('a'), entry('a')]), 'a'.repeat(40));
  assert.equal(buildRevision([entry('a'), entry('b')]), undefined);
  assert.equal(buildRevision(undefined), undefined);
});

const REPO_JOBS = {
  api: { ci: 'job/api/job/ci', artifact: 'job/api/job/release', artifactParams: 'BRANCH={branch}, BUMP=patch', deploy: '/job/api/job/deploy/' },
  web: { ci: 'job/web/job/ci', ciBuildsArtifact: true },
  single: { ci: 'https://other.example/job/single', multibranch: false },
};
const client = (auth = {}) => createJenkins({ url, repoJobs: REPO_JOBS, ...auth });

before(async () => {
  server = http.createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const json = body => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (down) return down(res);
    if (req.url.startsWith('/job/api/job/ci/job/feature%252FPROJ-1/lastBuild/api/json'))
      return json({ number, result: 'FAILURE', building: false, timestamp: Date.parse('2026-11-30T12:00:00Z'), url: 'x/7/' });
    if (req.url.startsWith('/job/api/job/ci/job/feature%252FPROJ-1/api/json?tree=builds')) return json({ builds: [
      { number: 7, result: 'FAILURE', building: false, timestamp: Date.parse('2026-11-30T12:00:00Z'), url: 'x/7/' },
      { number: 8, result: null, building: true, timestamp: Date.parse('2026-11-30T13:00:00Z'), url: 'x/8/' }] });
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
  url = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

const base = () => url.replace(/\/$/, '');

test('branchJob: multibranch CI gets the branch encoded twice; a plain job is used as is; no CI = null', async () => {
  const { branchJob, repoJobsOf } = client();
  assert.equal(branchJob('api', 'feature/PROJ-4122'), `${base()}/job/api/job/ci/job/feature%252FPROJ-4122/`);
  assert.equal(branchJob('single', 'feature/PROJ-1'), 'https://other.example/job/single/');
  assert.equal(branchJob('unknown', 'main'), null);
  assert.deepEqual(repoJobsOf('web', 'main'), { ci: `${base()}/job/web/job/ci/`, multibranch: true, ciBuildsArtifact: true, artifact: `${base()}/job/web/job/ci/job/main/`, deploy: null });
  assert.equal(repoJobsOf('api', 'main').deploy, `${base()}/job/api/job/deploy/`);
  assert.equal(repoJobsOf('unknown'), null);
});

test('lastBuild: null without credentials; failed, running, no build, refused', async () => {
  const job = k => client().branchJob('api', `feature/PROJ-${k}`);
  assert.equal(await client().lastBuild(job(1)), null);
  const { lastBuild, stats } = client({ user: 'me', token: 'tok' });
  assert.deepEqual(await lastBuild(job(1)), { number: 7, state: 'FAILURE', url: 'x/7/', at: '2026-11-30T12:00:00.000Z' });
  assert.equal(calls.at(-1).auth, `Basic ${Buffer.from('me:tok').toString('base64')}`);
  assert.equal((await lastBuild(job(2))).state, 'RUNNING');
  assert.deepEqual(await lastBuild(job(9)), { none: true });
  assert.match((await lastBuild(job(3))).error, /Jenkins 403 — check JENKINS_USER/);
  assert.equal(stats.lastError, 'HTTP 403');
});

test('lastBuild fresh: the new answer now and for the next page; while Jenkins fails pages keep the last good one', async t => {
  t.after(() => { down = null; number = 7; });
  const jenkins = client({ user: 'me', token: 'tok' }), job = jenkins.branchJob('api', 'feature/PROJ-1');
  const last = async opts => { const b = await jenkins.lastBuild(job, opts); return b.error ?? b.number; };
  assert.equal(await last(), 7);
  number = 9;
  assert.equal(await last(), 7, 'cached');
  assert.equal(await last({ fresh: true }), 9);
  assert.equal(await last(), 9);
  for (const [fail, error] of [[res => res.writeHead(500).end(), /Jenkins 500/], [res => res.destroy(), /Jenkins unreachable/]]) {
    down = fail;
    assert.match(String(await last({ fresh: true })), error);
    assert.equal(await last(), 9);
  }
});

test('runJob: parameters with {branch}, plain build without them, CI builds the artifact, crumb retry, errors', async () => {
  await assert.rejects(client().runJob('api', 'artifact', 'develop'), /Jenkins is not set up/);
  const { runJob } = client({ user: 'me', token: 't' });
  calls = [];
  assert.deepEqual(await runJob('api', 'artifact', 'develop'), { queued: 'q/1/' });
  assert.equal(calls[0].url, '/job/api/job/release/buildWithParameters?BRANCH=develop&BUMP=patch');
  assert.deepEqual(await runJob('api', 'deploy', 'develop'), { queued: 'q/3/' });
  assert.deepEqual(await runJob('web', 'artifact', 'main'), { queued: 'q/4/' });
  await assert.rejects(runJob('web', 'deploy', 'main'), /No deploy job for web/);
  const ci = client({ user: 'me', token: 't' });
  assert.deepEqual(await ci.rerun('web', 'main'), { queued: 'q/4/' });
  await assert.rejects(ci.rerun('single', 'main'), /multibranch/);
  await assert.rejects(runJob('single', 'artifact', 'main'), /No artifact job for single/);
});

ciContract('Jenkins', { create: auth => client(auth), auth: { user: 'me', token: 'tok' }, repo: 'api', branch: 'feature/PROJ-1' });
