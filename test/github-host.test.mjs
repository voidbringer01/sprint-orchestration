// GitHub client against a fake API (no token or network needed).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createGitHub, githubRepo, webHost } from '../lib/code-host/github.mjs';
import { createCodeHost } from '../lib/code-host/index.mjs';
import { codeHostContract } from './contracts/code-host.contract.mjs';

let server, api, calls = [], source = 'def456', reviewersDown = false, resolvedIds = [];
const DIFF = 'diff --git a/src/A.java b/src/A.java\n--- a/src/A.java\n+++ b/src/A.java\n@@ -12 +12 @@\n-int n = 5;\n+int n = MAX;\n';
const REPO = '/repos/acme/billing', PR42 = 'https://github.com/acme/billing/pull/42';
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, method: req.method, auth: req.headers.authorization, accept: req.headers.accept, version: req.headers['x-github-api-version'], body: body && JSON.parse(body) });
    const json = (b, status = 200, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(b));
    const { method, url } = req, diff = /diff/.test(req.headers.accept ?? '');
    if (url === '/graphql') {
      if (!resolvedIds) return json({ errors: [{ message: 'no' }] });
      const { variables: v } = JSON.parse(body), page = Number(v.after ?? 0), node = (id, isResolved) => ({ isResolved, comments: { nodes: [{ fullDatabaseId: String(id) }] } });
      return json({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: page < resolvedIds.length, endCursor: String(page + 1) },
        nodes: page ? [node(resolvedIds[page - 1], true)] : [node(1, false)] } } } } });
    }
    if (url === REPO + '/commits/paged/status?per_page=100') return json({ statuses: [] });
    if (url === REPO + '/commits/paged/check-runs?per_page=100') return json({ check_runs: [] }, 200, { link: '<' + api + '/more>; rel="next"' });
    if (url === '/more') return json({ check_runs: [{ name: 'late failure', status: 'completed', conclusion: 'failure' }] });
    if (url === REPO + '/pulls/99/comments?per_page=100') return json([], 200, { link: '<https://other.invalid/comments>; rel="next"' });
    if (url === REPO + '/issues/99/comments?per_page=100') return json([]);
    const pr42 = { number: 42, title: '[DEMO-1] x', state: 'open', html_url: 'https://github.com/acme/billing/pull/42', created_at: '2026-11-30T09:00:00Z',
      user: { login: 'me' }, requested_reviewers: [{ login: 'cy' }], head: { ref: 'feature/DEMO-1', sha: source }, base: { ref: 'develop' },
      comments: 2, review_comments: 1, mergeable: false, mergeable_state: 'dirty', draft: false };
    if (method === 'GET' && url === '/user') return json({ login: 'me', name: 'Me Myself' });
    if (method === 'GET' && url === REPO) return json({ allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: false });
    if (method === 'GET' && url === `${REPO}/pulls?head=acme%3Afeature%2FDEMO-1&state=all&sort=updated&direction=desc&per_page=10`)
      return json([pr42, { ...pr42, number: 40, state: 'closed', merged_at: null, requested_reviewers: [] }]);
    if (method === 'GET' && url === `${REPO}/pulls/42`) return diff ? res.writeHead(200, { 'content-type': 'text/plain' }).end(DIFF) : json(pr42);
    if (method === 'GET' && url === `${REPO}/pulls/44`) return json({ message: 'diff too large' }, 406);
    if (method === 'GET' && url === `${REPO}/pulls/42/reviews?per_page=100`) return json([
      { user: { login: 'ana' }, state: 'APPROVED', submitted_at: '2026-11-30T11:30:00Z' },
      { user: { login: 'ben' }, state: 'CHANGES_REQUESTED', submitted_at: '2026-11-30T11:00:00Z' },
      { user: { login: 'ana' }, state: 'COMMENTED', body: 'nice\n one', submitted_at: '2026-11-30T11:40:00Z' }]);
    if (method === 'GET' && url === `${REPO}/commits/abc123/status?per_page=100`) return json({ statuses: [
      { state: 'success', context: 'jenkins', target_url: 'https://ci.example.com/1/', updated_at: '2026-11-30T10:00:00Z' }] });
    if (method === 'GET' && url === `${REPO}/commits/abc123/check-runs?per_page=100`) return json({ check_runs: [
      { name: 'build', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/acme/billing/runs/5', completed_at: '2026-11-30T10:01:00Z' },
      { name: 'lint', status: 'in_progress', conclusion: null, html_url: 'https://github.com/acme/billing/runs/6', started_at: '2026-11-30T10:02:00Z' }] });
    if (method === 'GET' && url === `${REPO}/commits/${source}/status?per_page=100`) return json({ statuses: [] });
    if (method === 'GET' && url === `${REPO}/commits/${source}/check-runs?per_page=100`) return json({ check_runs: [
      { name: 'pr-check', status: 'completed', conclusion: 'cancelled', html_url: 'https://github.com/acme/billing/runs/7', completed_at: '2026-11-30T10:03:00Z' }] });
    if (method === 'GET' && url === `${REPO}/pulls/42/comments?per_page=100`) return json([
      { id: 1, html_url: `${PR42}#discussion_r1`, user: { login: 'ana' }, body: 'Use a constant', path: 'src/A.java', line: 12, original_line: 12, side: 'RIGHT', created_at: '2026-11-30T10:00:00Z' }],
    200, { link: `<${api}${REPO}/pulls/42/comments?per_page=100&page=2>; rel="next"` });
    if (method === 'GET' && url === `${REPO}/pulls/42/comments?per_page=100&page=2`) return json([
      { id: 2, html_url: `${PR42}#discussion_r2`, in_reply_to_id: 1, user: { login: 'me' }, body: 'ok', path: 'src/A.java', line: 12, original_line: 12, side: 'RIGHT', created_at: '2026-11-30T10:05:00Z' },
      { id: 3, html_url: `${PR42}#discussion_r3`, user: { login: 'ben' }, body: 'why remove this?', path: 'a.sql', line: null, original_line: 5, side: 'LEFT', created_at: '2026-11-30T09:10:00Z' },
      { id: 4, user: { login: 'ben' }, body: '  ', path: 'a.sql', line: 1, side: 'RIGHT', created_at: '2026-11-30T09:11:00Z' }]);
    if (method === 'GET' && url === `${REPO}/issues/42/comments?per_page=100`) return json([
      { id: 9, html_url: `${PR42}#issuecomment-9`, user: { login: 'cy' }, body: 'General remark', created_at: '2026-11-30T09:30:00Z' }]);
    if (method === 'POST' && /^\/repos\/acme\/billing\/pulls\/42\/comments\/[1-4]\/replies$/.test(url)) return json({ id: 99 }, 201);
    if (method === 'POST' && url === `${REPO}/pulls/42/comments/9/replies`) return json({ message: 'Not Found' }, 404);
    if (method === 'POST' && url === `${REPO}/issues/42/comments`) return json({ id: 100 }, 201);
    if (method === 'POST' && url === `${REPO}/pulls/42/reviews`) return json({ id: 5 });
    if (method === 'PATCH' && url === `${REPO}/pulls/42`) return json({ ...pr42, state: 'closed' });
    if (method === 'POST' && url === `${REPO}/pulls`) return json({ number: 43, html_url: 'https://github.com/acme/billing/pull/43' }, 201);
    if (method === 'POST' && url === `${REPO}/pulls/43/requested_reviewers`) return reviewersDown ? json({ message: 'Reviews may only be requested from collaborators.' }, 422) : json({}, 201);
    if (method === 'PUT' && url === `${REPO}/pulls/42/merge`) return JSON.parse(body).sha === source ? json({ merged: true }) : json({ message: 'Head branch was modified.' }, 409);
    if (method === 'GET' && url === `${REPO}/pulls?state=open&per_page=50`) return json([{ number: 7, title: 'Fix', html_url: 'https://github.com/acme/billing/pull/7',
      user: { login: 'ana' }, head: { ref: 'feature/DEMO-9', sha: 'abc123def456' }, base: { ref: 'develop' }, created_at: '2026-11-30T09:00:00Z',
      updated_at: '2026-11-30T10:00:00Z', requested_reviewers: [{ login: 'me' }] }]);
    if (method === 'GET' && url === `${REPO}/pulls/7/reviews?per_page=100`) return json([
      { user: { login: 'ben' }, state: 'APPROVED', submitted_at: '2026-11-30T11:00:00Z' }, { user: { login: 'ana' }, state: 'COMMENTED', submitted_at: '2026-11-30T11:01:00Z' }]);
    json({ message: 'Not Found' }, 404);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => { calls = []; source = 'def456'; reviewersDown = false; resolvedIds = []; });

const create = auth => createGitHub({ ...auth, api, host: 'github.com' });
const ref = { owner: 'acme', name: 'billing' };

test('repo URLs: https, ssh and Enterprise hosts', () => {
  assert.deepEqual(githubRepo('https://github.com/acme/billing.git'), ref);
  assert.deepEqual(githubRepo('git@github.com:acme/billing.git'), ref);
  assert.deepEqual(githubRepo('ssh://git@github.com/acme/billing'), ref);
  assert.equal(githubRepo('https://bitbucket.org/acme/billing.git'), null);
  assert.equal(githubRepo('https://notgithub.com/acme/billing.git'), null);
  assert.deepEqual(githubRepo('https://ghe.example.com/acme/billing.git', 'ghe.example.com'), ref);
  assert.equal(webHost('https://api.github.com'), 'github.com');
  assert.equal(webHost('https://ghe.example.com/api/v3'), 'ghe.example.com');
  const host = createCodeHost({ type: 'github', api: 'https://ghe.example.com/api/v3' });
  assert.equal(host.name, 'GitHub');
  assert.deepEqual(host.branchLinks(host.repoOf('git@ghe.example.com:acme/billing.git'), 'feature/DEMO-1'), {
    branch: 'https://ghe.example.com/acme/billing/tree/feature/DEMO-1', newPr: 'https://ghe.example.com/acme/billing/compare/feature/DEMO-1?expand=1' });
});

test('branch status: PR state, last reviews, conflicts, statuses and check runs worst first', async () => {
  const s = await create({ token: 't0k' }).branchStatus(ref, 'feature/DEMO-1', 'abc123');
  assert.deepEqual(s.prs[0], { id: 42, title: '[DEMO-1] x', state: 'OPEN', url: 'https://github.com/acme/billing/pull/42', created: '2026-11-30T09:00:00Z',
    approvals: ['ana'], changesRequested: ['ben'], reviewers: ['cy', 'ben', 'ana'], comments: 3, tasks: 0, conflicts: 1 });
  assert.equal(s.prs[1].state, 'DECLINED');
  assert.deepEqual(s.builds.map(b => [b.on, b.name, b.state]), [['branch', 'build', 'FAILED'], ['pr', 'pr-check', 'STOPPED'], ['branch', 'lint', 'INPROGRESS'], ['branch', 'jenkins', 'SUCCESSFUL']]);
  assert.ok(calls.every(c => c.auth === 'Bearer t0k' && c.version === '2022-11-28'));
});

test('comments: pages, replies in the thread, outdated lines, removed lines and conversation comments', async () => {
  const c = await create({ token: 't' }).prComments(ref, 42);
  assert.deepEqual(c.map(x => [x.id, x.thread, x.author, x.path, x.line, x.side, x.outdated, x.reply]), [
    [3, 3, 'ben', 'a.sql', 5, 'old', true, false],
    [9, 9, 'cy', null, null, null, false, false],
    [1, 1, 'ana', 'src/A.java', 12, 'new', false, false],
    [2, 1, 'me', 'src/A.java', 12, 'new', false, true]]);
});

test('comments: resolved threads are left out, over all pages; when GitHub does not say, all are there and marked', async () => {
  const ids = async () => (await create({ token: 't' }).prComments(ref, 42)).map(c => [c.id, !!c.mayBeResolved]);
  resolvedIds = [3];
  assert.deepEqual(await ids(), [[9, false], [1, false], [2, false]]);
  resolvedIds = [3, 1];
  assert.deepEqual(await ids(), [[9, false]], 'a thread goes with its replies');
  resolvedIds = [3, 2];
  assert.deepEqual(await ids(), [[9, false]], 'the first comment GitHub lists can be a reply, when the one before it was deleted');
  assert.deepEqual(calls.findLast(c => c.url === '/graphql').body.variables, { owner: 'acme', name: 'billing', id: 42, after: '2' });
  resolvedIds = null;
  assert.deepEqual(await ids(), [[3, true], [9, false], [1, true], [2, true]]);
});

test('comments resolved: only resolved threads with their replies, never conversation comments; an error when GitHub does not say', async () => {
  const ids = async () => (await create({ token: 't' }).prComments(ref, 42, { resolved: true })).map(c => [c.id, c.thread]);
  resolvedIds = [3, 1];
  assert.deepEqual(await ids(), [[3, 3], [1, 1], [2, 1]]);
  resolvedIds = null;
  await assert.rejects(ids(), /did not say which threads are resolved/);
});

test('reply: in the review thread, or as a conversation comment for a general one', async () => {
  const host = create({ token: 't' });
  await host.replyComment(ref, 42, 1, 'Done');
  await host.replyComment(ref, 42, 9, 'Thanks');
  assert.deepEqual(calls.filter(x => x.method === 'POST').map(x => [x.url, x.body]), [
    [`${REPO}/pulls/42/comments/1/replies`, { body: 'Done' }],
    [`${REPO}/pulls/42/comments/9/replies`, { body: 'Thanks' }],
    [`${REPO}/issues/42/comments`, { body: 'Thanks' }]]);
});

test('decisions: reviews and closing', async () => {
  const host = create({ token: 't' });
  for (const d of host.decisions) await host.decidePr(ref, 42, d, 'a'.repeat(40));
  assert.deepEqual(calls.map(x => [x.method, x.url, x.body]), [
    ['POST', `${REPO}/pulls/42/reviews`, { event: 'APPROVE', commit_id: 'a'.repeat(40) }],
    ['POST', `${REPO}/pulls/42/reviews`, { event: 'REQUEST_CHANGES', body: 'Changes requested.' }],
    ['PATCH', `${REPO}/pulls/42`, { state: 'closed' }]]);
});

test('create PR: head and base, then the reviewers; a refused reviewer keeps the PR', async () => {
  const host = create({ token: 't' });
  assert.deepEqual(await host.createPr({ repo: ref, from: 'feature/DEMO-1', to: 'develop', title: 'T', description: 'Why', reviewers: ['ana'] }),
    { id: 43, url: 'https://github.com/acme/billing/pull/43' });
  assert.deepEqual(calls.map(x => x.body), [{ title: 'T', body: 'Why', head: 'feature/DEMO-1', base: 'develop' }, { reviewers: ['ana'] }]);
  reviewersDown = true;
  const r = await host.createPr({ repo: ref, from: 'feature/DEMO-1', to: 'develop', title: 'T', reviewers: ['zed'] });
  assert.equal(r.id, 43);
  assert.match(r.reviewersError, /collaborators/);
});

test('merge: allowed methods, GitHub\'s mergeability, and only the head that was shown', async () => {
  const host = create({ token: 't' });
  const m = await host.mergeState(ref, 42);
  assert.equal(m.version, 'def456 develop');
  assert.deepEqual(m.strategies.map(s => s.id), ['merge', 'squash']);
  assert.deepEqual(m.checks, [{ text: 'Merge conflicts with the target branch', state: 'failed', blocking: true }]);
  assert.deepEqual(await host.mergePr(ref, 42, m.version, { strategy: 'squash', message: 'Title\n\nBody' }), { state: 'MERGED' });
  assert.deepEqual(calls.at(-1).body, { sha: 'def456', merge_method: 'squash', commit_title: 'Title', commit_message: 'Body' });
  source = 'moved';
  await assert.rejects(host.mergePr(ref, 42, m.version, {}), e => e.status === 409);
  assert.equal(calls.at(-1).method, 'GET', 'no merge request for another head');
});

test('diff: unified text, and GitHub\'s refusal to make a big one', async () => {
  const host = create({ token: 't' });
  assert.equal(await host.prDiff(ref, 42), DIFF);
  assert.equal(calls[0].accept, 'application/vnd.github.diff');
  assert.equal((await host.branchStatus(ref, 'feature/DEMO-1', 'abc123')).prs[0].id, 42, 'the JSON of the same URL is cached apart');
  await assert.rejects(host.prDiff(ref, 44), /too large/);
});

test('open PRs: requested reviewers and those who reviewed, the author left out', async () => {
  const [p] = await create({ token: 't' }).openPrs(ref);
  assert.equal(p.fetchRef, 'refs/pull/7/head');
  assert.deepEqual(p.author, { name: 'ana', uuid: 'ana', nick: 'ana' });
  assert.deepEqual(p.reviewers, [{ name: 'me', uuid: 'me', nick: 'me', state: null }, { name: 'ben', uuid: 'ben', nick: 'ben', state: 'approved' }]);
  assert.deepEqual(await create({ token: 't' }).me(), { uuid: 'me', name: 'Me Myself' });
});

codeHostContract('GitHub', { create, auth: { token: 't' }, remoteUrl: 'https://github.com/acme/billing.git',
  foreignUrl: 'https://bitbucket.org/acme/billing.git', branch: 'feature/DEMO-1', sha: 'abc123' });

test('check runs include later pages and pagination never follows an external origin', async () => {
  const host = create({ token: 'test' });
  const status = await host.branchStatus(ref, 'feature/DEMO-1', 'paged');
  assert.ok(status.builds.some(b => b.name === 'late failure' && b.state === 'FAILED'));
  await assert.rejects(host.prComments(ref, 99), /next page outside/);
});
