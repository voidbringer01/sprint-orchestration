import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsFile } from '../lib/settings.mjs';
import { createSettingsViews } from '../lib/services/settings.mjs';

const httpError = (status, message) => Object.assign(new Error(message), { status });

function workspace(t) {
  const hq = mkdtempSync(join(tmpdir(), 'hq-setup-')), steps = [], before = process.env.HQ_WORKSPACE;
  process.env.HQ_WORKSPACE = hq;
  t.after(() => { if (before == null) delete process.env.HQ_WORKSPACE; else process.env.HQ_WORKSPACE = before; rmSync(hq, { recursive: true, force: true }); });
  const step = name => () => { steps.push(name); };
  const views = createSettingsViews({ hq, httpError, wikis: { demo: { label: 'Demo wiki' } }, ready: Promise.resolve(), check: async id => (id === 'jenkins' ? { ok: true } : null),
    secrets: { set: async (name, value) => { steps.push(`${name}=${value}`); }, status: async () => ({ TRACKER_TOKEN: 'file' }) },
    applyServices: async () => step('apply')(), onSeeded: step('seeded'), onReady: step('ready') });
  return { hq, steps, views };
}

test('the wizard saves tokens before the clients are built, and never shows them', async t => {
  const { hq, steps, views } = workspace(t);
  const result = await views.setup({ instance: { projectKey: 'DEMO', reposRoot: hq }, gitInit: false,
    tracker: { type: 'jira', url: 'https://tracker.example.com', token: ' tracker-token ' }, jenkins: { url: 'https://ci.example.com', token: 'ci-token\n' } });
  assert.deepEqual(steps, ['seeded', 'TRACKER_TOKEN=tracker-token', 'JENKINS_TOKEN=ci-token', 'apply', 'ready']);
  assert.ok(existsSync(join(hq, 'CLAUDE.md')));
  assert.equal(result.instance.onboarded, true);
  assert.deepEqual([result.features.tracker, result.features.jenkins, result.features.bitbucket], [true, true, false], 'only what was filled in is on');
  assert.deepEqual(result.wikis, [{ id: 'demo', label: 'Demo wiki' }]);
  assert.doesNotMatch(JSON.stringify(result) + readFileSync(settingsFile(), 'utf8'), /tracker-token|ci-token/);
});

test('a file selected as the repos folder leaves onboarding untouched', async t => {
  const { steps, views } = workspace(t);
  await assert.rejects(views.setup({ instance: { projectKey: 'DEMO', reposRoot: import.meta.filename } }),
    { status: 400, message: /Repos folder must be an existing directory/ });
  assert.deepEqual([steps, existsSync(settingsFile())], [[], false]);
});

test('a wrong form changes nothing', async t => {
  const { hq, steps, views } = workspace(t);
  for (const form of [{}, { instance: { projectKey: 'DEMO' } }, { instance: { projectKey: 'DEMO', reposRoot: join(hq, 'none') } }, { mode: 'x', instance: { projectKey: 'DEMO', reposRoot: hq } }])
    await assert.rejects(views.setup(form), e => e.status === 400, JSON.stringify(form));
  assert.deepEqual([steps, existsSync(settingsFile())], [[], false]);
});

test('only a service that can be checked is tested', async t => {
  const { views } = workspace(t);
  assert.deepEqual(await views.testService('jenkins'), { ok: true });
  await assert.rejects(views.testService('board'), e => e.status === 400);
});
