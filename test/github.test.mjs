import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setInstance } from '../lib/project.mjs';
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
  assert.deepEqual((await views.drift({ tickets: [{ key }] })).drift.status, []);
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
    assert.match((await createGithub(auth).check()).text, reason);
  }
});

function comparison(tr) {
  return createTrackerViews({ tracker: () => tr, trackerName: () => tr.name, trackerConfigured: tr.configured }).drift;
}

function linked(number, status = 'in progress') {
  return { key: 'HQ-' + number, status, issueUrl: auth.url + 'issues/' + number };
}

for (const method of ['scrum', 'kanban']) {
  test(method + ': compare only linked numbers and never update cards when issues close or reopen', async t => {
    setInstance({ method });
    t.after(() => setInstance());
    const tr = createGithub(auth);
    const drift = comparison(tr);
    const sprint = { tickets: [linked(42), linked(7, 'done'), { key: 'HQ-3', status: 'planned' }, linked(99)] };
    const original = structuredClone(sprint);
    let closed = false;
    fetch.mock.mockImplementation(async url => {
      if (url.endsWith('/99')) return new Response(null, { status: 404 });
      return Response.json({ state: closed ? 'closed' : 'open', state_reason: closed ? 'not_planned' : 'reopened' });
    });
    const first = await drift(sprint);
    assert.equal(first.kanban, method === 'kanban');
    assert.deepEqual(fetch.mock.calls.map(c => new URL(c.arguments[0]).pathname),
      [42, 7, 99].map(n => '/repos/acme/app/issues/' + n));
    assert.deepEqual(first.drift.missing, []);
    assert.deepEqual(first.drift.extra, []);
    assert.deepEqual(first.drift.unavailable.map(i => i.key), ['HQ-99']);
    assert.deepEqual(first.drift.status.map(i => i.category), [null, null]);
    assert.equal(first.drift.status[0].hint, null);
    assert.match(first.drift.status[1].hint, /Open remotely/);

    closed = true;
    assert.equal((await drift(sprint)).drift.status[0].tracker, 'open', 'ordinary read uses cached state');
    const refreshed = (await drift(sprint, { fresh: true })).drift;
    assert.equal(refreshed.status[0].category, 'done');
    assert.equal(refreshed.status[0].closureReason, 'not_planned');
    assert.match(refreshed.status[0].hint, /Closed remotely/);
    assert.equal(refreshed.status[1].hint, null);

    closed = false;
    tr.clearCache();
    const reopened = (await drift(sprint)).drift.status;
    assert.equal(reopened[0].hint, null);
    assert.equal(reopened[0].closureReason, null);
    assert.match(reopened[1].hint, /Open remotely/);
    assert.deepEqual(sprint, original);
  });
}

test('poll and board share in-flight lookups and a four-request limit', async () => {
  let active = 0, peak = 0;
  fetch.mock.mockImplementation(async () => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return Response.json({ state: 'open' });
  });
  const sprint = { tickets: Array.from({ length: 15 }, (_, i) => linked(i + 1)) };
  const drift = comparison(createGithub(auth));
  const [poll, board] = await Promise.all([drift(sprint, { fresh: true }), drift(sprint)]);
  assert.equal(peak, 4);
  assert.equal(fetch.mock.callCount(), 15);
  assert.equal(poll.drift.status.length, 15);
  assert.deepEqual(board, poll);
});

test('a rate limit pauses queued and fresh reads through the later of Retry-After and reset', async t => {
  let now = 1800000000000;
  t.mock.method(Date, 'now', () => now);
  const tr = createGithub(auth), drift = comparison(tr);
  const sprint = { tickets: Array.from({ length: 10 }, (_, i) => linked(i + 1)) };
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403,
    headers: { 'retry-after': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000060' } }));
  const result = (await drift(sprint)).drift;
  assert.equal(result.unavailable.length, 10);
  assert.deepEqual(result.status, []);
  assert.equal(fetch.mock.callCount(), 4);
  tr.clearCache();
  now += 59000;
  await assert.rejects(tr.issue(key, { fresh: true }), /rate limit/);
  assert.equal(fetch.mock.callCount(), 4);
  now += 1000;
  fetch.mock.mockImplementation(async () => Response.json({ state: 'open' }));
  assert.equal((await tr.issue(key)).status, 'open');
});

test('creation posts only title and Markdown once, even with overlapping requests', async () => {
  const draft = { project: 'HQ', type: 'issue', summary: '  New  ', description: '**First**\n- item' };
  await assert.rejects(createGithub(auth).createIssue(draft), { status: 409 });
  const tr = createGithub({ ...auth, access: 'write' });
  for (const bad of [{ type: 'task' }, { parent: key }, { description: {} }, { summary: ' ' }])
    await assert.rejects(tr.createIssue({ ...draft, ...bad }), { status: 400 });
  await assert.rejects(tr.createIssue(draft, () => false), { status: 409 });
  assert.equal(fetch.mock.callCount(), 0);
  fetch.mock.mockImplementation(async () => Response.json({ number: 51 }, { status: 201 }));
  const first = tr.createIssue(draft);
  await assert.rejects(tr.createIssue(draft), { status: 409 });
  assert.deepEqual(await first, { key: 'HQ-51', number: 51, url: auth.url + 'issues/51' });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://api.github.com/repos/acme/app/issues');
  assert.equal(init.method, 'POST');
  assert.deepEqual(JSON.parse(init.body), { title: 'New', body: draft.description });
  fetch.mock.mockImplementation(async () => Response.json({ id: 52 }));
  await assert.rejects(tr.createIssue(draft), /may have created/);
  assert.equal(fetch.mock.callCount(), 2);
});

test('writes require explicit access, fresh issue state and an unchanged client', async () => {
  const readOnly = createGithub(auth);
  await assert.rejects(readOnly.addComment(key, 'hello'), /disabled/);
  await assert.rejects(readOnly.transition(key, 'closed'), /disabled/);
  assert.equal(fetch.mock.callCount(), 0);
  const tr = createGithub({ ...auth, access: 'write' });
  const issue = { number: 42, state: 'open' };
  fetch.mock.mockImplementation(async () => Response.json(issue));
  assert.equal((await tr.statusChoices(key))[0].action, 'Close issue');
  issue.state = 'closed';
  await assert.rejects(tr.transition(key, 'closed'), /already closed/);
  assert.equal((await tr.statusChoices(key))[0].action, 'Reopen issue');
  await assert.rejects(tr.addComment(key, 'hello', () => false), /settings changed/);
  issue.pull_request = {};
  await assert.rejects(tr.addComment(key, 'hello'), /expected GitHub issue/);
  assert.ok(fetch.mock.calls.every(c => c.arguments[1].method === 'GET'));
});

test('a failed or uncertain comment is never retried and evicts stale comments', async () => {
  const tr = createGithub({ ...auth, access: 'write' });
  const posted = [];
  let failure = 403;
  fetch.mock.mockImplementation(async (url, init) => {
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers.authorization, 'Bearer secret');
    if (init.method === 'GET') return Response.json(url.endsWith('/42') ? { number: 42, state: 'open' } : posted);
    assert.equal(url, 'https://api.github.com/repos/acme/app/issues/42/comments');
    assert.equal(init.method, 'POST');
    if (!failure) {
      posted.push(JSON.parse(init.body));
      throw new TypeError('connection lost');
    }
    return new Response(null, { status: failure });
  });
  assert.deepEqual(await tr.comments(key), []);
  await assert.rejects(tr.addComment(key, 'draft'), /Issues read and write/);
  failure = 503;
  await assert.rejects(tr.addComment(key, 'draft'), /may have applied/);
  failure = null;
  await assert.rejects(tr.addComment(key, '**draft**'), /may have applied/);
  assert.deepEqual((await tr.comments(key)).map(c => c.text), ['**draft**']);
  assert.equal(fetch.mock.calls.filter(c => c.arguments[1].method === 'POST').length, 3);
});

test('overlapping submissions for one issue cannot double post', async () => {
  const tr = createGithub({ ...auth, access: 'write' });
  fetch.mock.mockImplementation(async (_, init) => Response.json(init.method === 'POST' ? { id: 1 } : { number: 42, state: 'open' }));
  const first = tr.addComment(key, 'draft');
  await assert.rejects(tr.addComment(key, 'draft'), /already in progress/);
  await first;
  assert.equal(fetch.mock.callCount(), 2);
});
