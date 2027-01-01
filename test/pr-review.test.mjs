import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrs } from '../lib/services/prs.mjs';
import { createReviews } from '../lib/services/review.mjs';
import { createSecurityReviews } from '../lib/services/security-review.mjs';
import { requirementsOf } from '../lib/requirements.mjs';
import { fullKey } from '../lib/project.mjs';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const text = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';

/** A clone with an open PR from `topic` into `main`; the code host sends its diff. */
function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'hq-pr-review-')), api = join(root, 'api'), kept = join(root, 'local-reviews', 'api-PR5.json');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(api);
  mkdirSync(join(root, 'reviews'));
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', ...args], { cwd: api, windowsHide: true }).toString();
  const pr = { id: 5, title: 'x', url: 'u', author: { name: 'Ana' }, source: 'topic', destination: 'main' };
  const commit = files => {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(api, name), body);
    git('add', '-A');
    git('commit', '-qm', 'x');
    pr.commit = git('rev-parse', 'HEAD').trim();
  };
  git('init', '-q', '-b', 'main');
  commit({ 'app.js': text(40), 'util.js': text(10), 'other.js': text(5) });
  git('switch', '-qc', 'topic');
  let on = true, comments = [];
  const host = { name: 'Acme Git', configured: () => true, repoOf: () => ({ owner: 'acme', name: 'api' }), openPrs: async () => [pr], prComments: async () => comments,
    prDiff: async () => git('diff', 'main...topic') };
  const reviews = createReviews({ dir: join(root, 'local-reviews'), on: () => on, ticketRepos: async () => [], httpError });
  const security = { on: true, runs: [], active: null };
  const prs = createPrs({ hq: root, root: () => root, worktreeRoot: () => join(root, 'wt'), readsIn: cwd => cwd === security.active, securityOf: (...args) => securityReviews.newest(...args), gitWorkspace: () => '', codeHost: () => host, httpError, reviews,
    scans: async () => ({ known: [{ path: api }], map: { get: () => ({ scan: { origin: 'https://git.example.com/acme/api.git' } }) } }) });
  const headless = { list: key => security.runs.filter(r => r.key === key), stop: (key, id) => ({ key, id }), start: async (ticket, b) => ({ about: ticket.subject.about, key: ticket.key, kind: b.kind }),
    draft: async ticket => ({ about: ticket.subject.about, folder: ticket.subject.r.state.worktree, prompt: await ticket.subject.promptWith(null) }) };
  const securityReviews = createSecurityReviews({ on: () => security.on, prs, headless, httpError });
  const list = scope => prs.prChanges({ tickets: [] }, 'api', 5, { scope });
  const read = async (path, more = {}) => { const d = await list('all'); return prs.prRead('api', 5, { path, blob: d.files.find(f => f.path === path).blob, read: true, last: d.tree, ...more }); };
  return { security, securityReviews, root, git, commit, pr, prs, list, read, kept, host, file: (path, scope) => prs.prFile('api', 5, { scope, path }), off: () => { on = false; }, say: c => { comments = c; } };
}
const files = d => d.files.map(f => [f.path, f.read]);

test('a PR round: read marks follow the content, and after the last file only what is new shows', async t => {
  const x = world(t);
  x.commit({ 'app.js': text(40, { 20: 'twenty' }), 'util.js': text(10, { 2: 'two' }) });
  let d = await x.list();
  assert.deepEqual([d.scope, d.round, files(d)], ['all', null, [['app.js', 'no'], ['util.js', 'no']]]);
  assert.deepEqual(await x.read('app.js'), { round: null }, 'one file is left');

  // Lines above the change move it, the change itself is the same.
  x.git('switch', '-q', 'main');
  x.commit({ 'app.js': `new first line\n${text(40)}`, 'other.js': text(5, { 1: 'one' }) });
  x.git('switch', '-q', 'topic');
  x.git('merge', '-q', '--no-edit', 'main');
  x.pr.commit = x.git('rev-parse', 'HEAD').trim();
  assert.deepEqual(files(await x.list()), [['app.js', 'yes'], ['util.js', 'no']]);

  assert.deepEqual(await x.read('util.js', { last: 'a'.repeat(40) }), { round: null }, 'the page showed another commit');
  assert.equal((await x.read('util.js')).round.commit, x.pr.commit);
  d = await x.list();
  assert.deepEqual([d.scope, d.round.gone, d.round.files, files(d)], ['all', false, 0, [['app.js', 'yes'], ['util.js', 'yes']]]);

  x.git('switch', '-q', 'main');
  x.commit({ 'other.js': text(5, { 2: 'two' }) });
  x.git('switch', '-q', 'topic');
  x.git('merge', '-q', '--no-edit', 'main');
  x.pr.commit = x.git('rev-parse', 'HEAD').trim();
  assert.deepEqual((await x.list('new')).files, [], 'what a merge of the target branch brings is not part of the PR');
  x.commit({ 'util.js': text(10, { 2: 'two', 9: 'nine' }) });
  x.say([{ id: 1, thread: 1, author: 'Ana', text: 'Why?', path: 'util.js', line: 2, side: 'old' }, { id: 2, thread: 2, author: 'Ana', text: 'Hm', path: 'app.js', line: 3, side: 'new' }]);
  d = await x.list();
  assert.deepEqual([d.scope, d.round.files, files(d)], ['new', 1, [['util.js', 'again']]]);
  assert.deepEqual([d.files[0].threads.map(c => [c.id, c.outdated]), d.general.map(c => c.id)], [[[1, true]], [2]], 'the old side is another one here');
  assert.deepEqual((await x.file('util.js', 'new')).file.lines.filter(l => l.kind !== 'ctx').map(l => l.text), ['line 9', 'nine']);
  assert.deepEqual(files(await x.list('all')), [['app.js', 'yes'], ['util.js', 'again']]);

  x.git('commit', '-q', '--amend', '-m', 'y');
  x.git('checkout', '-q', '--orphan', 'fresh');
  x.git('commit', '-qm', 'rewritten');
  x.pr.commit = x.git('rev-parse', 'HEAD').trim();
  d = await x.list();
  assert.deepEqual([d.scope, d.round.gone], ['all', true]);
  await assert.rejects(x.list('new'), e => e.status === 409);
});

test('a PR file: all its lines when the commit is in the clone, else what the diff has', async t => {
  const x = world(t);
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  const here = await x.file('app.js');
  assert.deepEqual([here.whole, here.tree, here.file.lines.length, here.file.lines[0].text], [true, x.pr.commit, 41, 'line 1']);
  x.pr.commit = 'b'.repeat(40);
  const away = await x.file('app.js');
  assert.deepEqual([away.whole, away.file.lines.length], [false, 9]);
  assert.equal(away.file.blob, here.file.blob);
});

test('PR findings are on the lines of the commit the agent read; a new commit has none', async t => {
  const x = world(t);
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  writeFileSync(join(x.root, 'reviews', 'api-PR5.meta.json'), JSON.stringify({ commit: x.pr.commit }));
  x.pr.commit = x.pr.commit.slice(0, 12); // as Bitbucket sends it
  writeFileSync(join(x.root, 'reviews', 'api-PR5.code-review.json'), JSON.stringify({ summary: 'Fine', findings: [{ file: 'app.js', line: 20, severity: 'minor', issue: 'Magic word' }] }));
  const { review } = await x.list();
  assert.deepEqual([review.exact, review.total, review.findings[0].line, review.findings[0].id], [true, 1, 20, '0']);
  x.commit({ 'util.js': text(3) });
  const d = await x.list();
  assert.deepEqual([d.review, d.reviewed], [null, true]);
});

test('a security review of a PR reads its head in the review worktree and counts for its ticket, or for the PR', async t => {
  const x = world(t), wt = join(x.root, 'wt', 'review-api-PR5'), key = fullKey(1), board = { tickets: [{ key, title: 'Export' }] }, b = { repo: 'api', pr: 5 };
  x.git('remote', 'add', 'origin', join(x.root, 'api'));
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  const d = await x.securityReviews.draft(board, 'api', 5);
  assert.deepEqual([d.key, d.about, d.folder, existsSync(wt)], ['api-PR5', `Security review of api #5 at ${x.pr.commit.slice(0, 7)}`, wt, false], 'looking checks nothing out');
  assert.match(d.prompt, /^api-PR5: x\. [^]*\+twenty/);
  assert.equal((await x.securityReviews.start(board, b)).key, 'api-PR5');
  assert.equal(readFileSync(join(wt, 'app.js'), 'utf8').split(/\r?\n/)[19], 'twenty');
  x.git('branch', '-m', 'topic', `feature/${key}`);
  x.pr.source = `feature/${key}`;
  assert.equal((await x.securityReviews.start(board, b)).key, key);

  x.security.active = wt;
  await x.securityReviews.start(board, b);
  x.commit({ 'util.js': text(3) });
  await assert.rejects(x.securityReviews.start(board, b), { status: 409, message: /still reads an older commit/ });
  assert.throws(() => x.securityReviews.stop(key, 'r'), { status: 400 });
  assert.deepEqual(x.securityReviews.stop('api-PR5', 'r'), { key: 'api-PR5', id: 'r' });
  x.security.on = false;
  await assert.rejects(x.securityReviews.draft(board, 'api', 5), { status: 409, message: /turned off/ });
});

test('security findings of a PR show with those of the agent review, and are never in the comment HQ posts', async t => {
  const x = world(t);
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  assert.equal((await x.list()).security, undefined);
  const run = (id, more) => ({ id, key: 'api-PR5', kind: 'security', ok: true, repo: 'api', pr: 5, commit: x.pr.commit, finishedAt: `2026-01-0${id}`, review: { summary: 'One way in.', findings: [{ file: 'app.js', line: 20, severity: 'major', category: 'security', issue: `Way in ${id}` }] }, ...more });
  x.security.runs = [run(1), run(3, { ok: false }), run(4, { review: null }), run(5, { pr: 6 }), run(6, { kind: 'triage' }), run(2)];
  let d = await x.list();
  assert.deepEqual([d.security, d.review.exact, d.review.at, d.review.findings.map(f => f.issue)], ['now', true, undefined, ['Way in 2']], 'also without an agent review');
  writeFileSync(join(x.root, 'reviews', 'api-PR5.meta.json'), JSON.stringify({ commit: x.pr.commit }));
  writeFileSync(join(x.root, 'reviews', 'api-PR5.code-review.json'), JSON.stringify({ summary: 'Fine', findings: [{ file: 'app.js', line: 20, severity: 'minor', issue: 'Magic word' }] }));
  assert.deepEqual((await x.list()).review.findings.map(f => f.issue), ['Way in 2', 'Magic word']);
  assert.match(x.prs.reviewComment('api-PR5'), /Magic word/);
  assert.doesNotMatch(x.prs.reviewComment('api-PR5'), /Way in|One way/);
  x.commit({ 'util.js': text(3) });
  d = await x.list();
  assert.deepEqual([d.security, d.review], ['older', null]);
  x.security.on = false;
  assert.equal((await x.list()).security, undefined);
});

test('requirements of a PR: out of date after a new commit or another plan; a closed PR is not known', async t => {
  const x = world(t), md = '## Acceptance criteria\n- Export CSV\n';
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  writeFileSync(join(x.root, 'reviews', 'api-PR5.meta.json'), JSON.stringify({ commit: x.pr.commit, ticket: 'DEMO-1', requirements: requirementsOf({ md }) }));
  writeFileSync(join(x.root, 'reviews', 'api-PR5.ponytail-review.json'), JSON.stringify({ summary: 'Fine', findings: [] }));
  const now = async (plan = md) => (await x.prs.reviewNow({ tickets: [{ key: 'DEMO-1', md: plan }] }, 'api', 5)).requirements?.stale;
  assert.equal(await now(), undefined, 'the session that checks them is not done');
  writeFileSync(join(x.root, 'reviews', 'api-PR5.code-review.json'), JSON.stringify({ summary: 'Fine', findings: [], requirements: [{ n: 1, status: 'met', file: 'app.js', line: 20 }] }));
  assert.equal(await now(), null);
  assert.equal(await now('## Acceptance criteria\n- Export JSON\n'), 'plan');
  assert.equal((await x.list()).review.requirements.rows[0].status, 'met', 'also on the changes');
  x.commit({ 'util.js': text(3) });
  assert.equal(await now(), 'commit');
  x.host.openPrs = async () => [];
  assert.equal(await now(), null);
});

test('PR marks: checked input, kept in the workspace, off with the switch; a broken file leaves the diff readable', async t => {
  const x = world(t), refused = (path, more) => assert.rejects(x.prs.prRead('api', 5, { path, blob: 'c'.repeat(40), read: true, ...more }), e => e.status === 400);
  x.commit({ 'app.js': text(40, { 20: 'twenty' }) });
  await refused('');
  await refused('app.js', { blob: 'x' });
  await assert.rejects(x.prs.prRead('..\\evil', 5, { path: 'app.js', blob: 'c'.repeat(40), read: true }), e => e.status === 400);
  await x.read('app.js');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(x.kept, 'utf8')).repos.api.read), ['app.js']);
  x.host.prDiff = async () => { throw new Error('503'); };
  assert.deepEqual(await x.prs.prRead('api', 5, { path: 'app.js', blob: 'c'.repeat(40), read: true, last: x.pr.commit }), { round: null }, 'without a diff nothing is complete');
  assert.equal((await x.list()).hasDiff, false);
  x.host.prDiff = async () => x.git('diff', 'main...topic');
  writeFileSync(x.kept, '{');
  const broken = await x.list();
  assert.match(broken.broken, /local-reviews\/api-PR5\.json/);
  assert.deepEqual(files(broken), [['app.js', undefined]]);
  x.off();
  assert.deepEqual([(await x.list()).broken, 'round' in await x.list()], [undefined, false]);
  await assert.rejects(x.read('app.js'), e => e.status === 409);
});
