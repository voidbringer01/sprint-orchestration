// Bitbucket client against a fake API (no token or network needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let server, calls = [];
// Set (empty) before the module loads, so it never falls back to the real token in the Windows user environment.
process.env.BITBUCKET_USER = '';
process.env.BITBUCKET_TOKEN = '';
before(async () => {
  server = http.createServer((req, res) => {
    calls.push({ url: req.url, auth: req.headers.authorization, method: req.method });
    const json = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.method === 'POST' && req.url === '/repositories/acme/open/pullrequests/7/approve') return json({ approved: true });
    if (req.method === 'POST' && req.url === '/repositories/acme/open/pullrequests/7/decline') return json({ error: { message: 'Already merged' } }, 400);
    if (req.url.startsWith('/repositories/acme/open/pullrequests?')) return json({ values: [
      { id: 7, title: 'Fix', links: { html: { href: 'u7' } }, author: { display_name: 'Ana', uuid: '{a}' }, comment_count: 2,
        source: { branch: { name: 'feature/DEMO-9' }, commit: { hash: 'abc123def456' } }, destination: { branch: { name: 'develop' } },
        created_on: '2026-11-30T09:00:00Z', updated_on: '2026-11-30T10:00:00Z',
        reviewers: [{ display_name: 'Me', uuid: '{me}' }, { display_name: 'Ben', uuid: '{b}' }],
        participants: [{ role: 'REVIEWER', state: 'approved', user: { uuid: '{b}' } }] }] });
    if (req.url.startsWith('/repositories/acme/open/pullrequests/7/activity')) return json({ values: [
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
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42/comments')) return json({ values: [
      { id: 1, user: { display_name: 'Ben' }, content: { raw: 'Use a constant here' }, inline: { path: 'src/A.java', to: 12 } },
      { id: 2, user: { display_name: 'Ana' }, content: { raw: 'done' }, resolution: { type: 'comment_resolution' } },
      { id: 3, user: { display_name: 'Ben' }, content: { raw: '' }, deleted: true },
      { id: 4, user: { display_name: 'Me' }, content: { raw: 'Will do' }, parent: { id: 1 } }] });
    if (req.url.startsWith('/repositories/acme/billing/pullrequests/42/statuses')) return json({ values: [
      { state: 'INPROGRESS', name: 'billing/Multibranch-Pipeline/PR-42 #3', url: 'https://jenkins/pr', updated_on: '2026-11-30T12:00:00Z' }] });
    if (req.url.startsWith('/repositories/acme/billing/commit/abc123/statuses')) return json({ values: [
      { state: 'SUCCESSFUL', name: 'old', url: 'https://jenkins/1', updated_on: '2026-11-30T10:00:00Z' },
      { state: 'FAILED', name: 'Jenkins', url: 'https://jenkins/2', updated_on: '2026-11-30T11:00:00Z' }] });
    res.writeHead(401).end();
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  process.env.BITBUCKET_API = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const load = () => import('../lib/bitbucket.mjs');

test('bitbucketRepo + branchLinks', async () => {
  const { bitbucketRepo, branchLinks } = await load();
  assert.deepEqual(bitbucketRepo('https://ada@bitbucket.org/acme/orders-service.git'), { ws: 'acme', repo: 'orders-service' });
  assert.deepEqual(bitbucketRepo('git@bitbucket.org:acme/billing.git'), { ws: 'acme', repo: 'billing' });
  assert.equal(bitbucketRepo('https://github.com/x/y.git'), null);
  assert.deepEqual(branchLinks({ ws: 'acme', repo: 'billing' }, 'feature/DEMO-1'), {
    branch: 'https://bitbucket.org/acme/billing/branch/feature/DEMO-1',
    newPr: 'https://bitbucket.org/acme/billing/pull-requests/new?source=feature%2FDEMO-1&t=1',
  });
});

test('branchStatus: null without token; PRs + worst build first with one; errors reported', async () => {
  const { branchStatus, clearBitbucketCache } = await load();
  delete process.env.BITBUCKET_TOKEN;
  assert.equal(await branchStatus({ ws: 'acme', repo: 'billing' }, 'feature/DEMO-1', 'abc123'), null);

  process.env.BITBUCKET_USER = 'me@example.com';
  process.env.BITBUCKET_TOKEN = 'tok';
  const s = await branchStatus({ ws: 'acme', repo: 'billing' }, 'feature/DEMO-1', 'abc123');
  assert.deepEqual(s.prs, [{ id: 42, title: '[DEMO-1] x', state: 'OPEN', url: 'https://bitbucket.org/acme/billing/pull-requests/42', created: null,
    approvals: ['Ana'], changesRequested: ['Ben'], reviewers: ['Ana', 'Ben'], comments: 3, tasks: 1, conflicts: 1 }]);
  assert.match(decodeURIComponent(calls.find(c => c.url.includes('pullrequests?')).url), /fields=\+values\.participants/);
  const { prComments } = await load();
  assert.deepEqual(await prComments({ ws: 'acme', repo: 'billing' }, 42), [
    { id: 1, author: 'Ben', text: 'Use a constant here', path: 'src/A.java', line: 12, reply: false, at: undefined },
    { id: 4, author: 'Me', text: 'Will do', path: null, line: null, reply: true, at: undefined }]); // resolved + deleted left out
  assert.deepEqual(s.builds.map(b => [b.on, b.state, b.url]),
    [['branch', 'FAILED', 'https://jenkins/2'], ['pr', 'INPROGRESS', 'https://jenkins/pr'], ['branch', 'SUCCESSFUL', 'https://jenkins/1']]);
  assert.equal(calls.at(-1).auth, `Basic ${Buffer.from('me@example.com:tok').toString('base64')}`);
  assert.match(decodeURIComponent(calls.find(c => c.url.includes('pullrequests')).url), /q=source\.branch\.name="feature\/DEMO-1"/);

  const n = calls.length;
  await branchStatus({ ws: 'acme', repo: 'billing' }, 'feature/DEMO-1', 'abc123');
  assert.equal(calls.length, n); // cached

  delete process.env.BITBUCKET_USER;
  clearBitbucketCache();
  const e = await branchStatus({ ws: 'acme', repo: 'other' }, 'feature/DEMO-1', 'abc123');
  assert.match(e.error, /Bitbucket 401 — token not accepted: needs an Atlassian API token \*with scopes\*/);
  assert.equal(calls.at(-1).auth, 'Bearer tok');
  const m = calls.length;
  assert.match((await branchStatus({ ws: 'acme', repo: 'other' }, 'feature/DEMO-1', 'abc123')).error, /401/);
  assert.equal(calls.length, m); // a rejected token is not retried on every page load
  delete process.env.BITBUCKET_TOKEN;
});

test('openPrs: reviewers with their state; prActivity: oldest first, in words', async () => {
  const { openPrs, prActivity, clearBitbucketCache } = await load();
  clearBitbucketCache();
  assert.equal(await openPrs({ ws: 'acme', repo: 'open' }), null); // no token
  process.env.BITBUCKET_TOKEN = 'tok';
  const [p] = await openPrs({ ws: 'acme', repo: 'open' });
  assert.deepEqual(p, { id: 7, title: 'Fix', url: 'u7', author: { name: 'Ana', uuid: '{a}' }, source: 'feature/DEMO-9', destination: 'develop',
    commit: 'abc123def456', created: '2026-11-30T09:00:00Z', updated: '2026-11-30T10:00:00Z', comments: 2,
    reviewers: [{ name: 'Me', uuid: '{me}', state: null }, { name: 'Ben', uuid: '{b}', state: 'approved' }] });
  assert.deepEqual((await prActivity({ ws: 'acme', repo: 'open' }, 7)).map(a => [a.what, a.who, a.text]), [
    ['updated', 'Ana', undefined], ['commented', 'Ben', 'why this?'], ['approved', 'Ben', undefined], ['merged', 'Ana', undefined]]);
  delete process.env.BITBUCKET_TOKEN;
});

test('decidePr: posts the decision, asks for the repo PRs again afterwards, and reports what Bitbucket refused', async () => {
  const { decidePr, openPrs, clearBitbucketCache } = await load();
  clearBitbucketCache();
  process.env.BITBUCKET_TOKEN = 'tok';
  const pr = { ws: 'acme', repo: 'open' };
  await openPrs(pr);
  const n = calls.length;
  await decidePr(pr, 7, 'approve');
  assert.deepEqual([calls.at(-1).method, calls.at(-1).url], ['POST', '/repositories/acme/open/pullrequests/7/approve']);
  await openPrs(pr);
  assert.equal(calls.length, n + 2, 'the open PR list is asked again after a decision');
  await assert.rejects(decidePr(pr, 7, 'decline'), /Bitbucket 400: Already merged/);
  await assert.rejects(decidePr(pr, 7, 'merge'), /Unknown decision/);
  delete process.env.BITBUCKET_TOKEN;
});
