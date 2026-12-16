import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveSettings } from '../lib/settings.mjs';
import { createGithub } from '../lib/tracker/github.mjs';
import { createTrackerViews } from '../lib/services/tracker.mjs';
import { trackerContract } from './contracts/tracker.contract.mjs';
import { createContainer } from '../lib/runtime/container.mjs';

const auth = { url: 'https://github.com/acme/app/', token: 'secret' };
const key = 'HQ-42';
const comment = { body: 'hello', created_at: '2026-01-01T00:00:00Z', user: { login: 'ada' } };
beforeEach(() => {
  mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.headers.authorization, 'Bearer secret');
    assert.equal(opts.method ?? 'GET', 'GET');
    const path = new URL(url).pathname;
    assert.equal(new URL(url).origin, 'https://api.github.com');
    if (path === '/user') return Response.json({ login: 'ada' });
    if (path === '/repos/acme/app') return Response.json({ has_issues: true });
    if (path.endsWith('/issues')) return Response.json([]);
    if (path.endsWith('/42')) return Response.json({ title: 'Title', body: '**text**', state: 'open' });
    if (path.endsWith('/43')) return Response.json({ pull_request: {} });
    if (path.endsWith('/42/comments')) return Response.json(Array(url.endsWith('page=1') ? 100 : 1).fill(comment));
    return new Response(null, { status: 404 });
  });
});
afterEach(() => mock.restoreAll());

trackerContract('GitHub', { create: createGithub, auth, key, missing: 'HQ-99' });

test('existing board ticket reads Markdown and all comments without sprint or write calls', async () => {
  const c = createContainer({ legacyEnv: {}, secrets: { load: async () => ({ TRACKER_TOKEN: 'jira', GITHUB_ISSUES_TOKEN: auth.token }) } });
  const tracker = { type: 'github', url: auth.url };
  const settings = { instance: {}, workspaces: { tracker }, features: { tracker: true } };
  await c.rebuild(settings);
  const views = createTrackerViews({ ...c, httpError: (status, msg) => Object.assign(new Error(msg), { status }) });
  const ticket = await views.ticket({ key });
  assert.equal(ticket.url, 'https://github.com/acme/app/issues/42');
  assert.equal(ticket.description, '**text**');
  assert.equal(ticket.category, null);
  assert.equal(ticket.comments.length, 101);
  assert.equal(ticket.writable, false);
  assert.deepEqual(await views.sprints(), []);
  assert.equal((await views.drift({})).supported, false);
  await assert.rejects(views.comment({ key }, 'hi'), /read-only/);
  await assert.rejects(views.transition({ key }, '1'), /read-only/);
  await views.ticket({ key });
  assert.equal(fetch.mock.callCount(), 3);
  await views.ticket({ key }, { fresh: true });
  assert.equal(fetch.mock.callCount(), 6);
  await assert.rejects(c.tracker().issue('HQ-43'), /pull request/);
  tracker.needsToken = true;
  await c.rebuild(settings);
  assert.equal(c.trackerConfigured(), false);
});

test('changing provider clears old fields and requires the corresponding token even when switching back', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-provider-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.json');
  const save = (tracker, tokenName) => saveSettings({ workspaces: { tracker } }, file, tokenName).workspaces.tracker;
  const jira = { url: 'https://jira.example.com', user: 'ada', board: 1 };
  assert.deepEqual(save(jira), jira);
  assert.deepEqual(save({ type: 'github' }), { type: 'github', needsToken: true });
  assert.throws(() => save({ url: 'https://github.com/wrong' }), /repository URL/);
  assert.equal(save({ url: auth.url, needsToken: null }, 'TRACKER_TOKEN').needsToken, true);
  assert.equal(save({}, 'GITHUB_ISSUES_TOKEN').needsToken, undefined);
  assert.deepEqual(save({ type: 'jira' }), { type: 'jira', needsToken: true });
  assert.equal(save(jira, 'GITHUB_ISSUES_TOKEN').needsToken, true);
  assert.equal(save({}, 'TRACKER_TOKEN').needsToken, undefined);
});

test('cache entries are private to each repository and account', async () => {
  for (const options of [auth, { ...auth, url: 'https://github.com/acme/other' }, { ...auth, token: 'other' }]) {
    fetch.mock.mockImplementation(async (url, init) => Response.json({ title: url + init.headers.authorization, state: 'closed' }));
    const tr = createGithub(options);
    const issue = await tr.issue(key);
    assert.equal(issue.category, 'done');
    assert.ok(issue.summary.endsWith('Bearer ' + options.token));
    assert.deepEqual(await tr.issue(key), issue);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('invalid repository URLs never send a token', async () => {
  for (const url of ['http://github.com/a/b', 'https://github.com@evil.com/a/b', 'https://github.com/a/..', 'https://github.com/a/b.git/', auth.url + 'issues/1', auth.url + '?q=x']) {
    assert.equal((await createGithub({ ...auth, url }).check()).ok, false);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('moved issues explain the redirect without following it', async () => {
  fetch.mock.mockImplementation(async () => Response.redirect('https://example.com/new', 301));
  await assert.rejects(createGithub(auth).issue(key), /moved/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1].redirect, 'manual');
});

test('a long session evicts older issue reads but retains recent ones', async () => {
  fetch.mock.mockImplementation(async () => Response.json({ title: 'Issue', state: 'open' }));
  const tr = createGithub(auth);
  for (let n = 1; n <= 129; n++) await tr.issue('HQ-' + n);
  await tr.issue('HQ-129');
  assert.equal(fetch.mock.callCount(), 129);
  await tr.issue('HQ-1');
  assert.equal(fetch.mock.callCount(), 130);
});

test('connection probes identity, repository and Issues access and explains refusals', async () => {
  const tr = createGithub(auth);
  assert.equal((await tr.check()).ok, true);
  assert.deepEqual(fetch.mock.calls.map(c => new URL(c.arguments[0]).pathname), ['/user', '/repos/acme/app', '/repos/acme/app/issues']);
  for (const [status, headers, reason] of [[401, {}, /token/], [404, {}, /repository/], [403, { 'x-ratelimit-remaining': '0' }, /rate limit/], [200, {}, /disabled/]]) {
    fetch.mock.mockImplementation(async url => url.endsWith('/user') && status !== 401 ? Response.json({ login: 'ada' }) : Response.json({ has_issues: false }, { status, headers }));
    assert.match((await tr.check()).text, reason);
  }
});
