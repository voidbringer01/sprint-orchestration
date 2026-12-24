import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuilds } from '../lib/services/builds.mjs';

const MIN = 60_000, JOB = 'https://ci.example.com/job/api/';
function world() {
  const w = { t: Date.parse('2026-12-05T10:00:00Z'), last: null, queue: [], asked: 0, news: 0, url: 'https://ci.example.com' };
  w.builds = createBuilds({ now: () => w.t, changed: () => w.news++, ci: () => ({ url: w.url, configured: () => true, isFailed: s => s === 'FAILURE',
    lastBuild: async () => { w.asked++; return w.last; }, jobBuilds: async () => { w.asked++; return w.queue; } }) });
  w.look = (sha, last) => w.builds.note({ job: JOB, repo: 'api', branch: 'feature/x', sha }, last);
  return w;
}
const build = (number, state, sha) => ({ number, state, sha, url: `${JOB}${number}/`, at: '2026-12-05T09:59:00Z' });

test('builds: a finished build is left alone; a running one is asked until it ends, and pages hear about it once', async () => {
  const w = world();
  w.look('a', build(1, 'SUCCESS', 'a'));
  assert.equal(w.builds.job.enabled(), false);
  w.look('a', build(2, 'RUNNING', 'a'));
  assert.equal(w.builds.job.enabled(), true);
  w.last = build(2, 'RUNNING', 'a');
  await w.builds.job.run();
  assert.equal(w.news, 0);
  w.t += MIN;
  w.last = build(2, 'FAILURE', 'a');
  await w.builds.job.run();
  assert.deepEqual([w.news, w.builds.job.enabled(), w.builds.list()[0].failed, w.builds.list()[0].endedAt], [1, false, true, new Date(w.t).toISOString()]);
});

test('builds: a push means a build is due, for ten minutes', async () => {
  const w = world();
  w.look('a', build(1, 'SUCCESS', 'a'));
  w.look('b', build(1, 'SUCCESS', 'a'));
  assert.equal(w.builds.job.enabled(), true);
  w.last = build(2, 'SUCCESS', 'b');
  await w.builds.job.run();
  assert.deepEqual([w.builds.job.enabled(), w.news], [false, 1]);
  w.look('c', build(2, 'SUCCESS', 'b'));
  w.t += 11 * MIN;
  assert.equal(w.builds.job.enabled(), false);
  w.builds.expect(JOB);
  assert.equal(w.builds.job.enabled(), true);
});

test('builds: a started job is found by its queue id, and leaves when no build ever came', async () => {
  const w = world();
  w.builds.started({ key: 'DEMO-1', repo: 'api', kind: 'deploy', job: JOB, queueId: '9' });
  w.builds.started({ key: 'DEMO-1', repo: 'api', kind: 'deploy', job: JOB });
  w.queue = [{ ...build(5, 'RUNNING'), queueId: 8 }];
  await w.builds.job.run();
  assert.deepEqual(w.builds.list().map(e => e.build), [null]);
  w.queue = [{ ...build(6, 'SUCCESS'), queueId: 9 }];
  await w.builds.job.run();
  assert.deepEqual([w.builds.list()[0].build.number, w.builds.job.enabled()], [6, false]);
  w.builds.started({ key: 'DEMO-1', repo: 'api', kind: 'smoke', job: JOB, queueId: '10' });
  w.t += 121 * MIN;
  assert.deepEqual([w.builds.list().length, w.builds.job.enabled()], [1, false]);
});

test('builds: an error keeps what was seen and fails the job; another CI server hides it', async () => {
  const w = world();
  w.look('a', build(2, 'RUNNING', 'a'));
  w.look('a', { error: 'down' });
  w.last = { error: 'down' };
  await assert.rejects(w.builds.job.run(), /down/);
  assert.equal(w.builds.list()[0].build.state, 'RUNNING');
  w.url = 'https://github.example.com';
  assert.deepEqual([w.builds.list(), w.builds.job.enabled()], [[], false]);
});
