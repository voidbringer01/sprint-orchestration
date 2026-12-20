// Bitbucket client against a fake API (no token or network needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bitbucketRepo, branchLinks, createBitbucket } from '../lib/code-host/bitbucket.mjs';
import { codeHostContract } from './contracts/code-host.contract.mjs';

let server, api, calls = [], down = null, openComments = 2, refuse = null, checksDown = false, source = 'abc123', mergeAnswer = 200;
const DIFF = 'diff --git a/src/A.java b/src/A.java\n--- a/src/A.java\n+++ b/src/A.java\n@@ -12 +12 @@\n-int n = 5;\n+int n = MAX; // größer\n';
const PR42 = 'https://bitbucket.org/acme/billing/pull-requests/42';
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, auth: req.headers.authorization, method: req.method, body: body && JSON.parse(body) });
    const json = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (down?.test(req.url)) return json({}, 503);
    if (req.url.endsWith('/commit/abcdef0/reports?pagelen=20')) return json({ values: [{ uuid: 'gate', title: 'Quality', result: 'FAILED' }] });
    if (req.url.endsWith('/reports/gate/annotations?pagelen=5')) return json({ size: 12, values: [{ path: 'src/a', line: 42, summary: 'Missing coverage' }] });
    if (req.method === 'POST' && req.url === '/repositories/acme/open/pullrequests/7/approve') return json({ approved: true });
    if (req.method === 'POST' && req.url === '/repositories/acme/open/pullrequests/7/decline') return json({ error: { message: 'Already merged' } }, 400);
    if (req.method === 'POST' && req.url === '/repositories/acme/open/pullrequests' && refuse) return refuse(req, json);
    if (req.method === 'POST' && /^\/repositories\/acme\/(open|billing)\/pullrequests$/.test(req.url))
      return json({ id: 43, links: { html: { href: 'https://bitbucket.org/acme/x/pull-requests/43' } } }, 201);
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42?fields=')) return json({ id: 42, title: 'x', state: 'OPEN', links: { html: { href: 'https://bitbucket.org/acme/billing/pull-requests/42' } },
      source: { branch: { name: 'feature/DEMO-1' }, commit: { hash: source } }, destination: { branch: { name: 'develop', merge_strategies: ['merge_commit', 'squash', 'new_kind'], default_merge_strategy: 'squash' } } });
    if (req.url === '/repositories/acme/billing/pullrequests/42/mergeability/checks') return checksDown ? json({}, 500) : json({ values: [
      { type: 'pullrequest_state_check', status: 'PASSED', blocking: false, state: 'OPEN' },
      { type: 'git_mergeability_check', status: 'FAILED', blocking: true, reason: 'conflicts' },
      { type: 'standard_merge_check', status: 'FAILED', blocking: false, check: { kind: 'minimum_approvals' }, requirement: { minimum_approvals: 2 }, observed: { approval_count: 1 } },
      { type: 'standard_merge_check', status: 'UNKNOWN', blocking: false, check: { kind: 'some_new_rule' }, requirement: {}, observed: {} },
      { type: 'custom_on_merge_check', status: 'PENDING', blocking: false, check: { name: 'Licence scan' }, message: 'runs on merge' },
      { type: 'custom_pre_merge_check', status: 'SKIPPED', blocking: false, check: { name: 'Not for this branch' } }] });
    if (req.method === 'POST' && req.url === '/repositories/acme/billing/pullrequests/42/merge') return json({}, mergeAnswer);
    if (req.url === '/repositories/acme/billing/effective-default-reviewers?pagelen=100') return json({
      values: [{ reviewer_type: 'project', user: { display_name: 'Ana', uuid: '{a}', nickname: 'ana' } }],
      next: `http://${req.headers.host}/repositories/acme/billing/effective-default-reviewers?pagelen=100&page=2` });
    if (req.url === '/repositories/acme/billing/effective-default-reviewers?pagelen=100&page=2') return json({
      values: [{ reviewer_type: 'repository', user: { display_name: 'Ben', uuid: '{b}' } }] });
    if (req.url.startsWith('/repositories/acme/open/pullrequests?')) return json({ values: [
      { id: 7, title: 'Fix', links: { html: { href: 'u7' } }, author: { display_name: 'Ana', uuid: '{a}', nickname: 'ana' }, comment_count: openComments,
        source: { branch: { name: 'feature/DEMO-9' }, commit: { hash: 'abc123def456' } }, destination: { branch: { name: 'develop' } },
        created_on: '2026-11-30T09:00:00Z', updated_on: '2026-11-30T10:00:00Z',
        reviewers: [{ display_name: 'Me', uuid: '{me}' }, { display_name: 'Ben', uuid: '{b}' }],
        participants: [{ role: 'REVIEWER', state: 'approved', user: { uuid: '{b}' } }] }] });
    if (/^\/repositories\/acme\/(open\/pullrequests\/7|billing\/pullrequests\/42)\/activity/.test(req.url)) return json({ values: [
      { update: { state: 'MERGED', date: '2026-11-30T12:00:00Z', author: { display_name: 'Ana' } } },
      { comment: { created_on: '2026-11-30T11:00:00Z', user: { display_name: 'Ben' }, content: { raw: 'why\n this?' } } },
      { approval: { date: '2026-11-30T11:30:00Z', user: { display_name: 'Ben' } } },
      { update: { state: 'OPEN', date: '2026-11-30T09:00:00Z', author: { display_name: 'Ana' } } }] });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests?')) return json({ values: [
      { id: 42, title: '[DEMO-1] x', state: 'OPEN', links: { html: { href: 'https://bitbucket.org/acme/billing/pull-requests/42' } },
        comment_count: 3, task_count: 1, participants: [
          { role: 'REVIEWER', approved: true, state: 'approved', user: { display_name: 'Ana' } },
          { role: 'REVIEWER', approved: false, state: 'changes_requested', user: { display_name: 'Ben' } },
          { role: 'PARTICIPANT', approved: false, state: null, user: { display_name: 'Cy' } }] }] });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42/diffstat')) return json({ values: [
      { status: 'modified' }, { status: 'merge conflict' }] });
    if (req.url === '/repositories/acme/billing/pullrequests/42/diff') return res.writeHead(302, { location: '/repositories/acme/billing/diff/abc123..def456' }).end();
    if (req.url === '/repositories/acme/billing/diff/abc123..def456') return res.writeHead(200, { 'content-type': 'text/plain' }).end(DIFF);
    if (req.url === '/repositories/acme/billing/pullrequests/44/diff') return res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat((3 << 20) + 1));
    if (req.url === '/repositories/acme/billing/pullrequests/45/diff') return json({}, 555);
    if (req.method === 'POST' && /\/pullrequests\/\d+\/comments$/.test(req.url)) return json({ id: 99 }, 201);
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/46/comments')) {
      const at = (id, pair, more) => ({ id, user: { display_name: 'Ben' }, content: { raw: `c${id}` }, inline: { path: 'a.js', to: id }, ...more,
        links: { code: { href: `https://api.bitbucket.org/2.0/repositories/acme/billing/diff/acme/billing:${pair}?path=a.js` } } });
      return json({ values: [at(21, 'aaaaaaaaaaaa..dddddddddddd'), at(22, 'bbbbbbbbbbbb..dddddddddddd'), at(23, 'bbbbbbbbbbbb..dddddddddddd', { inline: undefined, parent: { id: 21 } }),
        { id: 24, user: { display_name: 'Ben' }, content: { raw: 'no link' }, inline: { path: 'a.js', to: 24 } }] });
    }
    if (req.url.startsWith('/repositories/acme/many/pullrequests?')) return json(req.url.includes('page=2') ? { values: [{ id: 2 }] }
      : { values: [{ id: 1 }], next: `http://${req.headers.host}/repositories/acme/many/pullrequests?state=OPEN&page=2` });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/43/comments')) return json(req.url.includes('page=2') ? { values: [
      { id: 16, user: { display_name: 'Ana' }, content: { raw: 'answer in a resolved thread' }, parent: { id: 11 } },
      { id: 17, user: { display_name: 'Ana' }, content: { raw: 'answer to the answer' }, parent: { id: 13 } },
      { id: 18, user: { display_name: 'Ana' }, content: { raw: 'answer to a deleted one' }, parent: { id: 14 } },
      { id: 19, user: { display_name: 'Me' }, content: { raw: 'draft' }, pending: true }] } : {
      next: `http://${req.headers.host}/repositories/acme/billing/pullrequests/43/comments?pagelen=100&page=2`, values: [
        { id: 11, user: { display_name: 'Ben' }, content: { raw: 'fixed' }, resolution: { type: 'comment_resolution' } },
        { id: 12, user: { display_name: 'Ben' }, content: { raw: 'why remove this?' }, inline: { path: 'a.sql', from: 5, to: null } },
        { id: 13, user: { display_name: 'Ana' }, content: { raw: 'not used' }, parent: { id: 12 } },
        { id: 14, user: { display_name: 'Ben' }, content: { raw: '' }, deleted: true, inline: { path: 'b.sql', from: null, to: 8 } },
        { id: 15, user: { display_name: 'Ben' }, content: { raw: 'whole file' }, inline: { path: 'c.sql' } }] });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42/comments')) return json({ values: [
      { id: 1, user: { display_name: 'Ben' }, content: { raw: 'Use a constant here' }, inline: { path: 'src/A.java', to: 12 }, links: { html: { href: `${PR42}/_/diff#comment-1` } } },
      { id: 2, user: { display_name: 'Ana' }, content: { raw: 'done' }, resolution: { type: 'comment_resolution' }, links: { html: { href: `${PR42}/_/diff#comment-2` } } },
      { id: 3, user: { display_name: 'Ben' }, content: { raw: '' }, deleted: true },
      { id: 4, user: { display_name: 'Me' }, content: { raw: 'Will do' }, parent: { id: 1 }, links: { html: { href: `${PR42}/_/diff#comment-4` } } }] });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42/statuses')) return json({ values: [
      { state: 'INPROGRESS', name: 'billing/Multibranch-Pipeline/PR-42 #3', url: 'https://jenkins/pr', updated_on: '2026-11-30T12:00:00Z' }] });
    if (req.url.startsWith('/repositories/acme/billing/commit/abc123/statuses')) return json({ values: [
      { state: 'SUCCESSFUL', name: 'old', url: 'https://jenkins/1', updated_on: '2026-11-30T10:00:00Z' },
      { state: 'FAILED', name: 'Jenkins', url: 'https://jenkins/2', updated_on: '2026-11-30T11:00:00Z' }] });
    res.writeHead(401).end();
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const client = (auth = {}) => createBitbucket({ api, ...auth });

test('quality reports use the selected commit and distinguish total count from sample', async () => {
  const ref = { owner: 'acme', name: 'billing' };
  assert.equal(await client().insights(ref, 'abcdef0'), null);
  const [gate] = await client({ token: 'tok' }).insights(ref, 'abcdef0');
  assert.equal(gate.result, 'FAILED');
  assert.equal(gate.count, 12);
  assert.equal(gate.annotations[0].line, 42);
});

test('bitbucketRepo + branchLinks', async () => {
  assert.deepEqual(bitbucketRepo('https://ada@bitbucket.org/acme/orders-service.git'), { owner: 'acme', name: 'orders-service' });
  assert.deepEqual(bitbucketRepo('git@bitbucket.org:acme/billing.git'), { owner: 'acme', name: 'billing' });
  assert.equal(bitbucketRepo('https://github.com/x/y.git'), null);
  assert.deepEqual(branchLinks({ owner: 'acme', name: 'billing' }, 'feature/DEMO-1'), {
    branch: 'https://bitbucket.org/acme/billing/branch/feature/DEMO-1',
    newPr: 'https://bitbucket.org/acme/billing/pull-requests/new?source=feature%2FDEMO-1&t=1',
  });
});

test('branchStatus: null without token; PRs + worst build first with one; errors reported', async () => {
  assert.equal(await client().branchStatus({ owner: 'acme', name: 'billing' }, 'feature/DEMO-1', 'abc123'), null);

  const basic = client({ user: 'me@example.com', token: 'tok' });
  const s = await basic.branchStatus({ owner: 'acme', name: 'billing' }, 'feature/DEMO-1', 'abc123');
  assert.deepEqual(s.prs, [{ id: 42, title: '[DEMO-1] x', state: 'OPEN', url: 'https://bitbucket.org/acme/billing/pull-requests/42', created: null,
    approvals: ['Ana'], changesRequested: ['Ben'], reviewers: ['Ana', 'Ben'], comments: 3, tasks: 1, conflicts: 1 }]);
  assert.match(decodeURIComponent(calls.find(c => c.url.includes('pullrequests?')).url), /fields=\+values\.participants/);
  assert.deepEqual(await basic.prComments({ owner: 'acme', name: 'billing' }, 42), [
    { id: 1, thread: 1, author: 'Ben', text: 'Use a constant here', path: 'src/A.java', line: 12, side: 'new', outdated: false, reply: false, at: undefined, url: `${PR42}/_/diff#comment-1` },
    { id: 4, thread: 1, author: 'Me', text: 'Will do', path: 'src/A.java', line: 12, side: 'new', outdated: false, reply: true, at: undefined, url: `${PR42}/_/diff#comment-4` }]); // resolved + deleted left out
  assert.deepEqual(s.builds.map(b => [b.on, b.state, b.url]),
    [['branch', 'FAILED', 'https://jenkins/2'], ['pr', 'INPROGRESS', 'https://jenkins/pr'], ['branch', 'SUCCESSFUL', 'https://jenkins/1']]);
  assert.equal(calls.at(-1).auth, `Basic ${Buffer.from('me@example.com:tok').toString('base64')}`);
  assert.match(decodeURIComponent(calls.find(c => c.url.includes('pullrequests')).url), /q=source\.branch\.name="feature\/DEMO-1"/);

  const n = calls.length;
  await basic.branchStatus({ owner: 'acme', name: 'billing' }, 'feature/DEMO-1', 'abc123');
  assert.equal(calls.length, n); // cached

  const bearer = client({ token: 'tok' });
  const e = await bearer.branchStatus({ owner: 'acme', name: 'other' }, 'feature/DEMO-1', 'abc123');
  assert.match(e.error, /Bitbucket 401 — token not accepted: needs an Atlassian API token \*with scopes\*/);
  assert.equal(calls.at(-1).auth, 'Bearer tok');
  const m = calls.length;
  assert.match((await bearer.branchStatus({ owner: 'acme', name: 'other' }, 'feature/DEMO-1', 'abc123')).error, /401/);
  assert.equal(calls.length, m); // a rejected token is not retried on every page load
  assert.equal(bearer.stats.lastError, 'HTTP 401');
  assert.equal(basic.stats.lastError, null, 'each client keeps its own stats');
});

test('prComments: all pages in threads; resolved threads, deleted comments and drafts are left out', async () => {
  const list = await client({ token: 'tok' }).prComments({ owner: 'acme', name: 'billing' }, 43);
  assert.deepEqual(list.map(c => [c.id, c.thread, c.path, c.line, c.side, c.reply]), [
    [12, 12, 'a.sql', 5, 'old', false], [13, 12, 'a.sql', 5, 'old', true], [15, 15, 'c.sql', null, null, false],
    [17, 12, 'a.sql', 5, 'old', true], [18, 14, 'b.sql', 8, 'new', true]]);
});

test('prComments resolved: only the resolved threads, with their replies', async () => {
  const list = await client({ token: 'tok' }).prComments({ owner: 'acme', name: 'billing' }, 43, { resolved: true });
  assert.deepEqual(list.map(c => [c.id, c.thread, c.reply]), [[11, 11, false], [16, 11, true]]);
});

test('prComments: outdated when the line belongs to another commit than the head of the PR', async () => {
  const bb = client({ token: 'tok' }), old = async commit => (await bb.prComments({ owner: 'acme', name: 'billing' }, 46, { commit })).filter(c => c.outdated).map(c => c.id);
  assert.deepEqual(await old('bbbbbbbbbbbb'), [21, 23], 'a reply is as old as its thread');
  assert.deepEqual(await old(`${'b'.repeat(40)}`), [21, 23], 'a long hash of the same commit');
  assert.deepEqual(await old(null), [], 'without a head nothing can be called old');
});

test('openPrs: all pages', async () => {
  assert.deepEqual((await client({ token: 'tok' }).openPrs({ owner: 'acme', name: 'many' })).map(p => p.id), [1, 2]);
});

test('prDiff: follows the redirect with the token, is cached, and says when the diff is too large', async () => {
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'billing' };
  assert.equal(await bb.prDiff(repo, 42), DIFF);
  assert.deepEqual([calls.at(-1).url, calls.at(-1).auth], ['/repositories/acme/billing/diff/abc123..def456', 'Bearer tok']);
  const n = calls.length;
  await bb.prDiff(repo, 42);
  assert.equal(calls.length, n, 'cached');
  await bb.prDiff(repo, 42, { fresh: true });
  assert.equal(calls.length, n + 2);
  await assert.rejects(bb.prDiff(repo, 44), /too large/, 'over 3 MB');
  await assert.rejects(bb.prDiff(repo, 45), /too large/, 'Bitbucket gave up');
});

test('addComment: one comment on the pull request, not an answer to another', async () => {
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'billing' };
  await bb.addComment(repo, 42, '**Review**\n\n1. x');
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url, calls.at(-1).body],
    ['POST', '/repositories/acme/billing/pullrequests/42/comments', { content: { raw: '**Review**\n\n1. x' } }]);
  const n = calls.length;
  await assert.rejects(bb.addComment(repo, 42, ' \n'), /needs a text/);
  assert.equal(calls.length, n, 'nothing is sent without a text');
});

test('replyComment: answers the comment, and asks for the comments again afterwards', async () => {
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'billing' };
  await bb.prComments(repo, 42);
  const n = calls.length;
  await bb.replyComment(repo, 42, 1, 'Done.\n\nSee MAX');
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url, calls.at(-1).body],
    ['POST', '/repositories/acme/billing/pullrequests/42/comments', { content: { raw: 'Done.\n\nSee MAX' }, parent: { id: 1 } }]);
  await bb.prComments(repo, 42);
  assert.equal(calls.length, n + 2);
  await assert.rejects(bb.replyComment(repo, 42, 1, ' \n'), /needs a comment to answer and a text/);
  await assert.rejects(bb.replyComment(repo, 42, undefined, 'x'), /needs a comment to answer and a text/);
  assert.equal(calls.length, n + 2, 'nothing is sent without a comment or a text');
});

test('openPrs: reviewers with their state; prActivity: oldest first, in words', async () => {
  assert.equal(await client().openPrs({ owner: 'acme', name: 'open' }), null); // no token
  const bb = client({ token: 'tok' });
  const [p] = await bb.openPrs({ owner: 'acme', name: 'open' });
  assert.deepEqual(p, { id: 7, title: 'Fix', url: 'u7', author: { name: 'Ana', uuid: '{a}', nick: 'ana' }, source: 'feature/DEMO-9', destination: 'develop',
    commit: 'abc123def456', created: '2026-11-30T09:00:00Z', updated: '2026-11-30T10:00:00Z', comments: 2,
    reviewers: [{ name: 'Me', uuid: '{me}', nick: null, state: null }, { name: 'Ben', uuid: '{b}', nick: null, state: 'approved' }] });
  assert.deepEqual((await bb.prActivity({ owner: 'acme', name: 'open' }, 7)).map(a => [a.what, a.who, a.text]), [
    ['updated', 'Ana', undefined], ['commented', 'Ben', 'why this?'], ['approved', 'Ben', undefined], ['merged', 'Ana', undefined]]);
});

test('fresh: the new answer now and for the next page; a failed one is reported and pages keep the last good answer', async t => {
  t.after(() => { down = null; openComments = 2; });
  const bb = client({ token: 'tok' }), ref = { owner: 'acme', name: 'open' };
  const comments = async opts => (await bb.openPrs(ref, opts))[0].comments;
  assert.equal(await comments(), 2);
  openComments = 3;
  assert.equal(await comments(), 2, 'cached');
  assert.equal(await comments({ fresh: true }), 3);
  assert.equal(await comments(), 3);
  down = /./;
  await assert.rejects(comments({ fresh: true }), /Bitbucket 503/);
  assert.equal(await comments(), 3);
});

test('branchStatus: PR builds that could not be read are reported, not shown as no builds', async t => {
  t.after(() => { down = null; });
  const bb = client({ token: 'tok' }), ask = () => bb.branchStatus({ owner: 'acme', name: 'billing' }, 'feature/DEMO-1', 'abc123', { fresh: true });
  assert.equal((await ask()).buildsError, undefined);
  down = /pullrequests\/42\/statuses/;
  const s = await ask();
  assert.deepEqual([s.prs.length, s.builds.length, s.buildsError], [1, 2, 'Bitbucket 503']);
});

test('decidePr: posts the decision, asks for the repo PRs again afterwards, and reports what Bitbucket refused', async () => {
  const bb = client({ token: 'tok' });
  const pr = { owner: 'acme', name: 'open' };
  await bb.openPrs(pr);
  const n = calls.length;
  await bb.decidePr(pr, 7, 'approve');
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url], ['POST', '/repositories/acme/open/pullrequests/7/approve']);
  await bb.openPrs(pr);
  assert.equal(calls.length, n + 2, 'the open PR list is asked again after a decision');
  await assert.rejects(bb.decidePr(pr, 7, 'decline'), /Bitbucket 400: Already merged/);
  await assert.rejects(bb.decidePr(pr, 7, 'merge'), /Unknown decision/);
});

test('defaultReviewers: all pages, from the repo and its project', async () => {
  assert.deepEqual(await client({ token: 'tok' }).defaultReviewers({ owner: 'acme', name: 'billing' }),
    [{ uuid: '{a}', name: 'Ana', nick: 'ana' }, { uuid: '{b}', name: 'Ben', nick: null }]);
});

test('createPr: sends branches, texts and reviewers, and asks for the repo PRs again afterwards', async () => {
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'open' };
  await bb.openPrs(repo);
  const n = calls.length;
  assert.deepEqual(await bb.createPr({ repo, from: 'feature/DEMO-1', to: 'develop', title: 'DEMO-1 x', description: '# Why\n\nBecause', reviewers: ['{a}', '{b}'] }),
    { id: 43, url: 'https://bitbucket.org/acme/x/pull-requests/43' });
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url, calls.at(-1).body], ['POST', '/repositories/acme/open/pullrequests', {
    title: 'DEMO-1 x', description: '# Why\n\nBecause', source: { branch: { name: 'feature/DEMO-1' } }, destination: { branch: { name: 'develop' } },
    reviewers: [{ uuid: '{a}' }, { uuid: '{b}' }] }]);
  await bb.openPrs(repo);
  assert.equal(calls.length, n + 2, 'the open PR list is asked again');
  await assert.rejects(bb.createPr({ repo, from: 'feature/DEMO-1', to: 'develop', title: '  ' }), /title/);
  assert.equal(calls.length, n + 2, 'nothing is sent without a title');
});

test('createPr: says why Bitbucket refused, and that a lost answer may mean the PR exists', async t => {
  t.after(() => { refuse = null; });
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'open' };
  const create = () => bb.createPr({ repo, from: 'feature/DEMO-1', to: 'develop', title: 'x', reviewers: ['{me}'] });
  refuse = (req, json) => json({ error: { message: 'Me is the author and cannot be included as a reviewer.' } }, 400);
  await assert.rejects(create(), /Bitbucket 400: Me is the author/);
  refuse = (req, json) => json({}, 403);
  await assert.rejects(create(), /write:pullrequest:bitbucket/);
  await bb.openPrs(repo);
  refuse = req => req.socket.destroy();
  await assert.rejects(create(), /may or may not have made the change/);
  const n = calls.length;
  await bb.openPrs(repo);
  assert.equal(calls.length, n + 1, 'the PR may exist: the list is asked again');
});

test('mergeState: the branch default first, checks in words; checks that cannot be read block', async t => {
  t.after(() => { checksDown = false; });
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'billing' };
  const m = await bb.mergeState(repo, 42);
  assert.deepEqual([m.version, m.source, m.destination, m.commit], ['abc123 develop', 'feature/DEMO-1', 'develop', 'abc123']);
  assert.deepEqual(m.strategies, [{ id: 'squash', label: 'Squash' }, { id: 'merge_commit', label: 'Merge commit' }, { id: 'new_kind', label: 'new_kind' }]);
  assert.deepEqual(m.checks.map(c => [c.text, c.state, c.blocking]), [['The pull request is open', 'passed', false], ['Merge conflicts with the target branch', 'failed', true],
    ['Minimum approvals: needs 2, has 1', 'failed', false], ['Some new rule', 'unknown', false], ['Licence scan: runs on merge', 'pending', false]]);
  checksDown = true;
  assert.deepEqual((await bb.mergeState(repo, 42)).checks, [{ text: 'Could not read the merge checks: Bitbucket 500', state: 'unknown', blocking: true }]);
});

test('mergePr: only the version that was looked at; keeps the branch; a late merge is queued', async t => {
  t.after(() => { source = 'abc123'; mergeAnswer = 200; });
  const bb = client({ token: 'tok' }), repo = { owner: 'acme', name: 'billing' }, posts = () => calls.filter(c => c.method === 'POST' && c.url.endsWith('/merge'));
  const { version } = await bb.mergeState(repo, 42), before = posts().length;
  source = 'def456';
  await assert.rejects(bb.mergePr(repo, 42, version, { strategy: 'squash' }), e => e.status === 409 && /changed since you looked/.test(e.message));
  await assert.rejects(bb.mergePr(repo, 42, 'def456 main', {}), e => e.status === 409, 'another target');
  assert.equal(posts().length, before, 'no merge is sent for another version');
  assert.deepEqual(await bb.mergePr(repo, 42, 'def456 develop', { strategy: 'squash', message: 'DEMO-1 x' }), { state: 'MERGED' });
  assert.deepEqual(posts().at(-1).body, { type: 'pullrequest_merge_parameters', close_source_branch: false, merge_strategy: 'squash', message: 'DEMO-1 x' });
  mergeAnswer = 202;
  assert.deepEqual(await bb.mergePr(repo, 42, 'def456 develop', {}), { state: 'QUEUED' });
  assert.deepEqual(posts().at(-1).body, { type: 'pullrequest_merge_parameters', close_source_branch: false });
  mergeAnswer = 555;
  await assert.rejects(bb.mergePr(repo, 42, 'def456 develop', {}), /may or may not have made the change/);
  mergeAnswer = 409;
  await assert.rejects(bb.mergePr(repo, 42, 'def456 develop', {}), /Bitbucket 409: a branch changed meanwhile/);
});

codeHostContract('Bitbucket', {
  create: auth => client(auth), auth: { user: 'me@example.com', token: 'tok' },
  remoteUrl: 'https://ada@bitbucket.org/acme/billing.git', foreignUrl: 'https://example.com/acme/billing.git',
  branch: 'feature/DEMO-1', sha: 'abc123',
});
