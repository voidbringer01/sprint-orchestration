// Conformance kit for the CI port (lib/ci/index.mjs). An adapter's test calls it with its fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CI_PORT } from '../../lib/ci/index.mjs';

const STATES = ['SUCCESS', 'FAILURE', 'UNSTABLE', 'ABORTED', 'RUNNING'];
const build = b => Number.isInteger(b.number) && STATES.includes(b.state) && typeof b.url === 'string' && (b.at === null || !Number.isNaN(Date.parse(b.at)));

/**
 * create(auth) builds the adapter against the fake server with jobs for `repo` (no auth = no credentials). The branch
 * job of `branch` has a failed last build and a build history.
 */
export function ciContract(name, { create, auth, repo, branch }) {
  test(`${name}: CI port without credentials: job URLs only, no calls`, async () => {
    const ci = create();
    for (const m of CI_PORT) assert.ok(m in ci, `missing ${m}`);
    assert.equal(ci.configured(), false);
    assert.equal(typeof ci.url, 'string');
    assert.ok(ci.isFailed('FAILURE') && !ci.isFailed('SUCCESS'));
    const job = ci.branchJob(repo, branch);
    assert.equal(typeof job, 'string');
    assert.equal(ci.branchJob('no-such-repo', branch), null);
    assert.equal(ci.repoJobsOf('no-such-repo'), null);
    assert.ok(['ci', 'multibranch', 'ciBuildsArtifact', 'artifact', 'deploy'].every(k => k in ci.repoJobsOf(repo, 'main')));
    assert.equal(await ci.lastBuild(job), null);
    assert.deepEqual(await ci.jobBuilds(job), []);
    assert.equal(await ci.buildFailure(`${job}1/`), null);
    await assert.rejects(ci.runJob(repo, 'deploy', 'main'), e => e.status === 409);
    assert.equal((await ci.check()).ok, false);
    assert.equal(ci.stats.requests, 0);
  });

  test(`${name}: CI port with credentials: shapes the page and prompts rely on`, async () => {
    const ci = create(auth);
    assert.equal(ci.configured(), true);
    const job = ci.branchJob(repo, branch);
    const last = await ci.lastBuild(job);
    assert.ok(build(last) && ci.isFailed(last.state), 'the fake must have a failed last build');
    const asked = ci.stats.requests;
    await ci.lastBuild(job);
    assert.equal(ci.stats.requests, asked, 'asked again at once: from the cache');
    assert.deepEqual(await ci.lastBuild(job, { fresh: true }), last);
    assert.ok(ci.stats.requests > asked, 'fresh: asks the service');
    const history = await ci.jobBuilds(job);
    assert.ok(history.length && history.every(build));
    const why = await ci.buildFailure(last.url);
    assert.ok(Array.isArray(why.stages) && Array.isArray(why.tests) && Array.isArray(why.errors) && typeof why.tail === 'string');
    const line = ci.failureSummary(repo, last, why);
    assert.ok(typeof line === 'string' && line.includes(repo) && line.length <= 1500);
    assert.deepEqual(await ci.lastBuild(ci.branchJob(repo, 'no-such-branch')), { none: true });
    assert.equal(typeof (await ci.check()).ok, 'boolean');
    assert.ok(ci.stats.requests > 0);
    ci.clearCache();
  });
}
