// Composition root: which clients the active profile and tokens produce.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContainer } from '../lib/runtime/container.mjs';
import { projectKey, branchConfig } from '../lib/project.mjs';

const settings = (features = {}, workspaces = {}) => ({ instance: { projectKey: 'DEMO', bugPrefix: 'fix/' }, features, workspaces });
const secrets = tokens => ({ load: async () => tokens });

test('rebuild: tokens from the file, fields from the profile, switched-off services unconfigured', async () => {
  const c = createContainer({ legacyEnv: {}, secrets: secrets({ BITBUCKET_TOKEN: 'bb', JENKINS_TOKEN: 'jt', TRACKER_TOKEN: 'tt' }) });
  assert.equal(c.tracker(), null);
  assert.equal(c.trackerName(), 'the issue tracker');
  await c.rebuild(settings({}, {
    jenkins: { url: 'https://ci.example.com/', user: 'ada', repos: { api: { ci: 'job/api' } } },
    tracker: { url: 'https://tracker.example.com', user: 'ada@example.com' },
  }));
  assert.equal(c.bitbucket().configured(), true);
  assert.equal(c.jenkins().configured(), true);
  assert.equal(c.jenkins().url, 'https://ci.example.com');
  assert.equal(c.jenkins().branchJob('api', 'main'), 'https://ci.example.com/job/api/job/main/');
  assert.equal(c.trackerConfigured(), true);
  assert.equal(c.trackerName(), 'Jira');
  assert.deepEqual([projectKey(), branchConfig().bugPrefix, branchConfig().featurePrefix], ['DEMO', 'fix/', 'feature/']);

  const before = c.bitbucket();
  await c.rebuild(settings({ bitbucket: false, jenkins: false, tracker: false }, { jenkins: { url: 'https://ci.example.com', user: 'ada' } }));
  assert.notEqual(c.bitbucket(), before, 'a new client, with an empty cache');
  assert.equal(c.bitbucket().configured(), false);
  assert.equal(c.jenkins().configured(), false);
  assert.equal(c.jenkins().url, 'https://ci.example.com', 'links still work with Jenkins off');
  assert.equal(c.trackerConfigured(), false);
});

test('rebuild: the legacy Windows environment fills in what the profile and token file lack', async () => {
  const legacyEnv = { BITBUCKET_TOKEN: 'old', JENKINS_URL: 'https://old-ci.example.com', JENKINS_USER: 'ada', JENKINS_TOKEN: 'old' };
  const c = createContainer({ legacyEnv, secrets: secrets({}) });
  await c.rebuild(settings());
  assert.equal(c.bitbucket().configured(), true);
  assert.equal(c.jenkins().url, 'https://old-ci.example.com');
  assert.equal(c.jenkins().configured(), true);
});
