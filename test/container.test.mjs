// Composition root: which clients the active profile and tokens produce.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer } from '../lib/runtime/container.mjs';
import { projectKey, branchConfig } from '../lib/project.mjs';

test('Actions shares only the active GitHub origin token and never falls back to Jenkins', async () => {
  const c = createContainer({ legacyEnv: {}, secrets: secrets({ 'GITHUB_HOST_TOKEN@https://api.github.com': 'shared', JENKINS_TOKEN: 'j' }) });
  const ws = { ci: { type: 'actions' }, jenkins: { user: 'ada' } };
  await c.rebuild(settings({ github: true, jenkins: false }, ws));
  assert.equal(c.ci().name, 'GitHub Actions');
  assert.ok(c.ci().configured());
  await c.rebuild(settings({ github: true }, { ...ws, github: { api: 'https://enterprise.example/api/v3' } }));
  assert.equal(c.ci().configured(), false);
  await c.rebuild(settings({ github: false }, ws));
  assert.equal(c.ci().configured(), false);
  await c.rebuild(settings({}, { ...ws, ci: { type: 'jenkins' } }));
  assert.equal(c.ci().name, 'Jenkins');
  assert.ok(c.ci().configured());
});

const settings = (features = {}, workspaces = {}) => ({ instance: { projectKey: 'DEMO', bugPrefix: 'fix/' }, features, workspaces });
const secrets = tokens => ({ load: async () => tokens });

test('rebuild: tokens from the file, fields from the profile, switched-off services unconfigured', async () => {
  const c = createContainer({ legacyEnv: {}, secrets: secrets({ BITBUCKET_TOKEN: 'bb', JENKINS_TOKEN: 'jt', TRACKER_TOKEN: 'tt', WIKI_TOKEN: 'wt' }) });
  assert.equal(c.tracker(), null);
  assert.equal(c.trackerName(), 'the issue tracker');
  assert.equal(c.wiki().configured(), false);
  await c.rebuild(settings({}, {
    jenkins: { url: 'https://ci.example.com/', user: 'ada', repos: { api: { ci: 'job/api' } } },
    tracker: { url: 'https://tracker.example.com', user: 'ada@example.com' },
    wiki: { url: 'https://wiki.example.com', user: 'ada@example.com' },
  }));
  assert.equal(c.codeHost().configured(), true);
  assert.equal(c.ci().configured(), true);
  assert.equal(c.ci().url, 'https://ci.example.com');
  assert.equal(c.ci().branchJob('api', 'main'), 'https://ci.example.com/job/api/job/main/');
  assert.equal(c.trackerConfigured(), true);
  assert.equal(c.trackerName(), 'Jira');
  assert.equal(c.wiki().configured(), true);
  assert.deepEqual([projectKey(), branchConfig().bugPrefix, branchConfig().featurePrefix], ['DEMO', 'fix/', 'feature/']);

  const before = c.codeHost();
  await c.rebuild(settings({ bitbucket: false, jenkins: false, tracker: false, wiki: false }, { jenkins: { url: 'https://ci.example.com', user: 'ada' }, wiki: { url: 'https://wiki.example.com', user: 'ada@example.com' } }));
  assert.notEqual(c.codeHost(), before, 'a new client, with an empty cache');
  assert.equal(c.codeHost().configured(), false);
  assert.equal(c.ci().configured(), false);
  assert.equal(c.ci().url, 'https://ci.example.com', 'links still work with Jenkins off');
  assert.equal(c.trackerConfigured(), false);
  assert.equal(c.wiki().configured(), false);
});

test('rebuild: the legacy Windows environment fills in what the profile and token file lack', async () => {
  const legacyEnv = { BITBUCKET_TOKEN: 'old', JENKINS_URL: 'https://old-ci.example.com', JENKINS_USER: 'ada', JENKINS_TOKEN: 'old' };
  const c = createContainer({ legacyEnv, secrets: secrets({}) });
  await c.rebuild(settings());
  assert.equal(c.codeHost().configured(), true);
  assert.equal(c.ci().url, 'https://old-ci.example.com');
  assert.equal(c.ci().configured(), true);
});

test('import removes only the Windows variables it found there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-container-'));
  process.env.HQ_SETTINGS = join(dir, 'settings.json');
  try {
    const removed = [];
    const c = createContainer({ legacyEnv: { JENKINS_URL: 'https://old-ci.example.com' }, removeEnv: n => removed.push(n),
      secrets: { ...secrets({}), importFromEnvironment: async () => [] } });
    await c.importFromEnvironment();
    assert.deepEqual(removed, ['JENKINS_URL']);
  } finally {
    delete process.env.HQ_SETTINGS;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GitHub code hosting is opt-in and independent of GitHub Issues credentials', async () => {
  const tokens = { GITHUB_ISSUES_TOKEN: 'tracker', BITBUCKET_TOKEN: 'bb' };
  const c = createContainer({ legacyEnv: {}, secrets: secrets(tokens) });
  await c.rebuild(settings());
  assert.equal(c.codeHost().name, 'Bitbucket');
  await c.rebuild(settings({ github: true }));
  assert.equal(c.codeHost().name, 'GitHub');
  assert.equal(c.codeHost().configured(), false);
  tokens['GITHUB_HOST_TOKEN@https://ghe.example.com'] = 'host';
  await c.rebuild(settings({ github: true }, { github: { api: 'https://ghe.example.com/api/v3' } }));
  assert.equal(c.codeHost().configured(), true);
  assert.deepEqual(c.codeHost().repoOf('git@ghe.example.com:owner/repo.git'), { owner: 'owner', name: 'repo' });
});

test('Sentry only connects in enabled profiles and masks the stored token', async () => {
  const c = createContainer({ legacyEnv: {}, secrets: secrets({ SENTRY_TOKEN: 'server-only' }) });
  const ws = { sentry: { organization: 'team', project: 'web' } };
  await c.rebuild(settings({}, ws));
  assert.equal(c.errors(), null);
  await c.rebuild(settings({ sentry: true }, ws));
  assert.equal(c.errors().configured(), true);
  assert.equal(c.redact('server-only'), '[redacted]');
  await c.rebuild(settings({ sentry: false }, ws));
  assert.equal(c.errors(), null);
});

test('the calendar is off by default, reads its link from the token file only when on, and masks it', async () => {
  const link = 'https://calendar.example.com/private-x9/basic.ics';
  const c = createContainer({ legacyEnv: {}, secrets: secrets({ CALENDAR_URL: link }) });
  await c.rebuild(settings({}));
  assert.equal(c.calendar().configured(), false);
  assert.equal((await c.check('calendar', settings({}))).ok, false);
  await c.rebuild(settings({ calendar: true }));
  assert.equal(c.calendar().configured(), true);
  assert.equal(c.redact(`fetch ${link} failed`), 'fetch [redacted] failed');
});
