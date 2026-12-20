// Conformance kit for the code host port (lib/code-host/index.mjs). An adapter's test calls it with its fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE_HOST_PORT } from '../../lib/code-host/index.mjs';

const PR_STATES = ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED'];
const BUILD_RANK = { FAILED: 0, STOPPED: 1, INPROGRESS: 2, SUCCESSFUL: 3 };
const ACTIVITY = ['updated', 'approved', 'changes requested', 'commented', 'merged', 'declined', 'superseded'];
const strings = a => Array.isArray(a) && a.every(x => typeof x === 'string');
const isoOrNull = v => v === null || v === undefined || !Number.isNaN(Date.parse(v));

/**
 * create(auth) builds the adapter against the fake server (no auth = no token). remoteUrl is a clone URL of a repo the
 * fake knows: `branch` has a PR with comments and activity, `sha` has commit statuses. foreignUrl is another host's.
 * The repo may have default reviewers (none is fine), and the fake accepts a new PR from `branch` to develop;
 * the PR of `branch` is open and can be merged.
 */
export function codeHostContract(name, { create, auth, remoteUrl, foreignUrl, branch, sha }) {
  test(`${name}: code host port without a token: links only, no calls`, async () => {
    const host = create();
    for (const m of CODE_HOST_PORT) assert.ok(m in host, `missing ${m}`);
    assert.equal(typeof host.name, 'string');
    assert.equal(host.configured(), false);
    const ref = host.repoOf(remoteUrl);
    assert.ok(typeof ref.owner === 'string' && typeof ref.name === 'string');
    assert.equal(host.repoOf(foreignUrl), null);
    const links = host.branchLinks(ref, branch);
    assert.ok(/^https?:\/\//.test(links.branch) && /^https?:\/\//.test(links.newPr));
    assert.equal(await host.branchStatus(ref, branch, sha), null);
    assert.equal(await host.openPrs(ref), null);
    assert.equal(await host.prComments(ref, 1), null);
    assert.equal(await host.prDiff(ref, 1), null);
    await assert.rejects(host.replyComment(ref, 1, 1, 'x'));
    await assert.rejects(host.addComment(ref, 1, 'x'));
    assert.deepEqual(await host.prActivity(ref, 1), []);
    assert.equal(await host.me(), null);
    await assert.rejects(host.decidePr(ref, 1, 'approve'));
    assert.equal(await host.defaultReviewers(ref), null);
    await assert.rejects(host.createPr({ repo: ref, from: branch, to: 'develop', title: 'x' }));
    assert.equal(await host.mergeState(ref, 1), null);
    await assert.rejects(host.mergePr(ref, 1, 'v', {}));
    const c = await host.check();
    assert.ok(c.ok === false && typeof c.text === 'string');
    assert.equal(host.stats.requests, 0);
  });

  test(`${name}: code host port with a token: shapes the page relies on`, async () => {
    const host = create(auth);
    assert.equal(host.configured(), true);
    const ref = host.repoOf(remoteUrl);
    const s = await host.branchStatus(ref, branch, sha);
    assert.ok(s.prs.length && s.builds.length, 'the fake must have a PR and statuses');
    for (const p of s.prs) {
      assert.ok(Number.isInteger(p.id) && typeof p.title === 'string' && PR_STATES.includes(p.state) && typeof p.url === 'string');
      assert.ok(strings(p.approvals) && strings(p.changesRequested) && strings(p.reviewers) && isoOrNull(p.created));
      for (const k of ['comments', 'tasks', 'conflicts']) assert.equal(typeof p[k], 'number', k);
    }
    for (const b of s.builds) assert.ok(['branch', 'pr', 'merge'].includes(b.on) && b.state in BUILD_RANK && typeof b.url === 'string' && isoOrNull(b.at));
    assert.deepEqual(s.builds.map(b => BUILD_RANK[b.state]), s.builds.map(b => BUILD_RANK[b.state]).sort(), 'worst build first');

    const asked = host.stats.requests;
    await host.branchStatus(ref, branch, sha);
    assert.equal(host.stats.requests, asked, 'asked again at once: from the cache');
    assert.deepEqual(await host.branchStatus(ref, branch, sha, { fresh: true }), s);
    assert.ok(host.stats.requests > asked, 'fresh: asks the service');

    const id = s.prs[0].id;
    const comments = await host.prComments(ref, id);
    assert.ok(comments.some(c => c.line !== null) && comments.some(c => c.reply), 'the fake must have a comment on a line and a reply');
    for (const c of comments) {
      assert.ok(typeof c.author === 'string' && c.text && typeof c.reply === 'boolean');
      assert.ok((c.path === null || typeof c.path === 'string') && (c.line === null || Number.isInteger(c.line)));
      assert.equal(typeof c.outdated, 'boolean');
      assert.match(c.url, /^https?:\/\//, 'a link to the comment');
      assert.ok(c.line === null ? c.side === null : ['new', 'old'].includes(c.side));
      assert.ok(c.reply ? c.thread !== c.id : c.thread === c.id, 'thread = the id of its first comment');
    }
    assert.deepEqual(await host.prComments(ref, id, { fresh: true }), comments);
    const resolved = await host.prComments(ref, id, { resolved: true });
    assert.ok(Array.isArray(resolved), 'resolved threads: a list, empty when there are none');
    for (const c of resolved) assert.ok(c.text && /^https?:\/\//.test(c.url) && !comments.some(o => o.thread === c.thread), 'apart from the open threads, each with a link');
    assert.match(await host.prDiff(ref, id), /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m, 'a unified diff');
    await host.replyComment(ref, id, comments[0].id, 'Done');
    await assert.rejects(host.replyComment(ref, id, comments[0].id, ' '), 'empty text');
    await assert.rejects(host.replyComment(ref, id, undefined, 'Done'), 'no comment to answer');
    await host.addComment(ref, id, 'A review');
    await assert.rejects(host.addComment(ref, id, ' '), 'empty text');
    const open = await host.openPrs(ref);
    assert.ok(open.length);
    for (const p of open) {
      assert.ok(Number.isInteger(p.id) && typeof p.author.name === 'string' && 'nick' in p.author && isoOrNull(p.updated));
      assert.ok(p.reviewers.every(r => typeof r.name === 'string' && 'uuid' in r && 'nick' in r && 'state' in r));
    }
    const beforeOpen = host.stats.requests;
    assert.deepEqual(await host.openPrs(ref, { fresh: true }), open);
    assert.ok(host.stats.requests > beforeOpen, 'fresh: asks the service');
    const activity = await host.prActivity(ref, id);
    assert.ok(activity.length && activity.every(a => ACTIVITY.includes(a.what) && isoOrNull(a.at)));
    assert.deepEqual(activity.map(a => a.at), activity.map(a => a.at).sort(), 'oldest first');
    assert.ok(host.decisions.includes('approve') && host.decisions.includes('decline'));
    await assert.rejects(host.decidePr(ref, id, 'no-such-decision'));
    const reviewers = await host.defaultReviewers(ref);
    assert.ok(Array.isArray(reviewers) && reviewers.every(r => typeof r.name === 'string' && 'uuid' in r && 'nick' in r), 'a host without default reviewers answers []');
    const draft = { repo: ref, from: branch, to: 'develop', title: 'A title', description: 'Why', reviewers: reviewers.map(r => r.uuid) };
    const made = await host.createPr(draft);
    assert.ok(Number.isInteger(made.id) && /^https?:\/\//.test(made.url));
    for (const missing of ['from', 'to', 'title']) await assert.rejects(host.createPr({ ...draft, [missing]: '' }), missing);
    const m = await host.mergeState(ref, id);
    assert.ok(typeof m.version === 'string' && m.state === 'OPEN' && ['title', 'url', 'source', 'destination', 'commit'].every(k => typeof m[k] === 'string'));
    assert.ok(m.strategies.length && m.strategies.every(s => typeof s.id === 'string' && typeof s.label === 'string'));
    assert.ok(m.checks.length && m.checks.every(c => c.text && ['passed', 'failed', 'pending', 'unknown'].includes(c.state) && typeof c.blocking === 'boolean'));
    await assert.rejects(host.mergePr(ref, id, `not ${m.version}`, {}), e => e.status === 409, 'another version is not merged');
    assert.equal((await host.mergeState(ref, id)).state, 'OPEN');
    assert.ok(['MERGED', 'QUEUED'].includes((await host.mergePr(ref, id, m.version, { strategy: m.strategies[0].id, message: 'x' })).state));
    assert.equal(typeof (await host.check()).ok, 'boolean');
    assert.ok(host.stats.requests > 0);
    host.clearCache();
  });
}
