import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCi } from '../lib/ci/index.mjs';
import { ciContract } from './contracts/ci.contract.mjs';

const auth = { token: 'shared' }, repo = 'local', branch = 'feature/a+b';
const refs = { local: { owner: 'team', name: 'remote' } };
const repoJobs = { local: { deploy: 'ship.yml', deployParams: '{"target":"{branch}","dry":true}' } };
let api, site, server, dispatch;
const create = options => createCi({ type: 'actions', api, refs, repoJobs, ...options });

before(async () => {
  server = http.createServer(async (req, res) => {
    const u = new URL(req.url, site);
    const json = data => res.end(JSON.stringify(data));
    if (req.headers.authorization !== 'Bearer shared') return res.writeHead(403).end();
    if (u.pathname === '/api/v3/user') return json({ login: 'ada' });
    const base = '/api/v3/repos/team/remote/actions';
    if (u.pathname === base + '/runs' || u.pathname === base + '/workflows/test.yml/runs') {
      const run = (n, conclusion) => ({ workflow_id: n, name: 'wf' + n, run_number: n, status: 'completed', conclusion,
        created_at: '2026-11-01T00:00:00Z', head_sha: 'abc', html_url: site + '/team/remote/actions/runs/' + n });
      const runs = [run(2, 'success'), run(1, 'failure')];
      return json({ workflow_runs: u.searchParams.get('branch') === branch ? runs.slice(0, u.pathname === base + '/runs' ? 2 : 1) : [] });
    }
    if (u.pathname === base + '/runs/1/jobs') {
      const failure = { status: 'completed', conclusion: 'failure' };
      return json({ jobs: [{ name: 'linux', ...failure, steps: [{ name: 'lint', ...failure }] }] });
    }
    if (req.method === 'POST' && [base + '/workflows/ship.yml/dispatches', base + '/workflows/42/dispatches'].includes(u.pathname)) {
      let body = '';
      for await (const chunk of req) body += chunk;
      dispatch = JSON.parse(body);
      return res.writeHead(204).end();
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  site = 'http://127.0.0.1:' + server.address().port;
  api = site + '/api/v3';
});
after(() => server.close());

ciContract('GitHub Actions', { create, auth, repo, branch });

test('uses the actual origin, filters by commit and surfaces the failed sibling and step', async () => {
  const ci = create(auth);
  const job = ci.branchJob('renamed', branch, refs.local);
  assert.equal(ci.branchJob('renamed', branch, site + '/team/remote.git'), job);
  assert.equal(job, site + '/team/remote/actions?query=branch%3Afeature%2Fa%2Bb');
  assert.deepEqual(await ci.lastBuild(job, { sha: 'other' }), { none: true });
  const last = await ci.lastBuild(job, { sha: 'abc' });
  assert.equal(last.number, 1);
  assert.deepEqual((await ci.buildFailure(last.url)).errors, ['linux → lint']);
  const pinned = create({ ...auth, repoJobs: { local: { ci: 'test.yml' } } });
  assert.equal((await pinned.lastBuild(pinned.branchJob(repo, branch))).state, 'SUCCESS');
  const denied = create({ token: 'wrong' });
  assert.match((await denied.lastBuild(job)).error, /403/);
  assert.equal((await ci.check()).ok, true);
});

test('dispatch uses only mapped workflows and preserves input types', async () => {
  const ci = create(auth);
  await assert.rejects(ci.runJob(repo, 'artifact', 'main'), { status: 409 });
  await assert.rejects(ci.runJob(repo, 'deploy', 'main', 'https://elsewhere/team/remote'), { status: 409 });
  const invalid = create({ ...auth, repoJobs: { local: { deploy: 'ship.yml', deployParams: '[]' } } });
  await assert.rejects(invalid.runJob(repo, 'deploy', 'main'), { status: 409 });
  assert.equal(dispatch, undefined);
  await ci.runJob(repo, 'deploy', 'release/1', site + '/team/remote.git');
  assert.deepEqual(dispatch, { ref: 'release/1', inputs: { target: 'release/1', dry: true } });
  await ci.rerun(repo, 'fix', site + '/team/remote.git', 42);
  assert.deepEqual(dispatch, { ref: 'fix' });
});
