// Services against fake ports: no vendor, no network, no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../lib/services/remote.mjs';
import { createTrackerViews } from '../lib/services/tracker.mjs';
import { PRESET_VARS, addTicketPlan, sessionPresets } from '../lib/prompts.mjs';
import { setInstance } from '../lib/project.mjs';
import { createPresets } from '../lib/services/presets.mjs';
import { createObserver } from '../lib/services/observer.mjs';
import { BOARD_EVENT_DAYS, createTicketViews, timelineRow } from '../lib/services/ticket.mjs';
import { createBoard } from '../lib/services/board.mjs';
import { ticketUsage } from '../lib/services/sessions.mjs';
import { createPolls } from '../lib/services/polls.mjs';
import { createPrs } from '../lib/services/prs.mjs';
import { normPath } from '../lib/git.mjs';
import { createLinks } from '../lib/services/links.mjs';
import { createWikiViews } from '../lib/services/wiki.mjs';
import { createContext } from '../lib/services/context.mjs';
import { parsePlan } from '../lib/parse.mjs';
import { createWorklog } from '../lib/services/worklog.mjs';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const BUILTIN_PRESETS = fileURLToPath(new URL('../workspace-template/templates/presets/', import.meta.url));
const builtinPresets = () => createPresets({ dir: join(tmpdir(), 'hq-no-presets'), builtinDir: BUILTIN_PRESETS, httpError }).list();

const host = {
  name: 'Acme Git',
  configured: () => true,
  repoOf: url => (m => (m ? { owner: m[1], name: m[2] } : null))(/git\.example\.com\/(\w+)\/([\w-]+)/.exec(url ?? '')),
  branchLinks: (ref, branch) => ({ branch: `https://git.example.com/${ref.owner}/${ref.name}/tree/${branch}`, newPr: `https://git.example.com/${ref.owner}/${ref.name}/compare/${branch}` }),
  branchStatus: async (ref, branch) => ({
    prs: [{ id: 5, title: 'x', state: branch.endsWith('-2') ? 'MERGED' : 'OPEN', url: 'https://git.example.com/pr/5', comments: 1, approvals: [], changesRequested: [], reviewers: [], tasks: 0, conflicts: 0 }],
    builds: [{ on: 'branch', state: 'SUCCESSFUL', name: 'lint', url: 'https://ci.example.com/lint', at: null }],
  }),
  prComments: async () => [{ id: 1, author: 'Ana', text: 'Rename this', path: 'src/a.js', line: 3, reply: false }],
};
const runs = [];
const ci = {
  name: 'Acme CI',
  configured: () => true,
  isFailed: state => state === 'FAILURE',
  branchJob: (repo, branch) => `https://ci.example.com/${repo}/${branch}/`,
  lastBuild: async () => ({ number: 3, state: 'FAILURE', url: 'https://ci.example.com/3/', at: null }),
  buildFailure: async () => ({ stages: ['test'], tests: [], errors: [], tail: '' }),
  failureSummary: (repo, last, d) => `Acme CI ${repo} #${last.number} failed in ${d.stages.join(', ')}`,
  runJob: async (...args) => { runs.push(args); return { queued: 'q/1' }; },
};
const repo = (branch, extra = {}) => ({ name: 'api', path: 'C:\\code\\api',
  state: { origin: 'https://ada@git.example.com/acme/api.git', branch, hasRemote: true, remoteSha: 'abc', stage: 'pushed', ...extra } });

test('remote service: any code host and CI behind the ports', async () => {
  const remote = createRemote({ codeHost: () => host, ci: () => ci, httpError });
  const repos = [repo('feature/DEMO-1'), repo('feature/DEMO-2'), repo('feature/DEMO-3', { origin: 'https://elsewhere.example.com/x/y.git' })];
  const remotes = await remote.withRemotes(repos, true);
  assert.equal(remotes[0].links.branch, 'https://git.example.com/acme/api/tree/feature/DEMO-1');
  assert.deepEqual(remotes[0].jenkins, { job: 'https://ci.example.com/api/feature/DEMO-1/', last: { number: 3, state: 'FAILURE', url: 'https://ci.example.com/3/', at: null } });
  assert.equal(remote.ciState(remotes[0]), 'FAILED', 'the branch build wins over the code host statuses');
  assert.deepEqual([repos[0].state.stage, repos[1].state.stage, repos[1].state.mergedBy], ['pushed', 'merged', 'pr'], 'a merged PR marks the stage merged');
  assert.equal(remotes[2], null, 'a repo on another host has no remote state');

  assert.deepEqual(await remote.ciFailures(repos.slice(0, 1)), ['Acme CI api #3 failed in test']);
  assert.deepEqual(await remote.openPrComments(repos.slice(0, 1)), ['api PR #5 (https://git.example.com/pr/5), 1 open comment: [src/a.js:3] Ana: Rename this']);
  assert.deepEqual(await remote.prCommentsOf(repos.slice(0, 1)), [{ repo: 'api', id: 5, url: 'https://git.example.com/pr/5', title: 'x',
    comments: [{ author: 'Ana', text: 'Rename this', path: 'src/a.js', line: 3, reply: false }] }]);
  assert.deepEqual((await remote.ciDetail(repos[0])).failure.stages, ['test']);

  await assert.rejects(remote.runCiJob(repos[0], 'deploy'), e => e.status === 409 && /no origin base branch/.test(e.message));
  assert.deepEqual(await remote.runCiJob(repo('feature/DEMO-1', { baseRef: 'origin/main' }), 'deploy'), { queued: 'q/1', repo: 'api', branch: 'main' });
  assert.deepEqual(runs.at(-1), ['api', 'deploy', 'main', repos[0].state.origin]);
});

test('context file: every section from the readers; a part that fails or is not set up still gives a file', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-context-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const remote = createRemote({ codeHost: () => host, ci: () => ci, httpError });
  let tracker = { name: 'Acme Issues', browseUrl: k => `https://issues.example.com/${k}`,
    issue: async key => ({ key, summary: 'Export', type: 'Story', subtask: false, status: 'In Progress', category: 'inprogress', description: 'Export *all* rows' }) };
  let trackerOn = true;
  const context = createContext({ hq: dir, tracker: () => tracker, trackerConfigured: () => trackerOn, codeHost: () => host,
    prCommentsOf: remote.prCommentsOf, ciDetail: remote.ciDetail, ci: () => ci });
  const md = '# DEMO-1: Export\n\n- **Status:** in progress\n- **Branch:** feature/DEMO-1\n\n## Goal\n\nExport all rows.\n\n## Open questions\n\n- [ ] Which format? Who to ask: Ada.\n- [x] Done one\n';
  const ticket = { key: 'DEMO-1', title: 'T', planPath: 'sprint-1/DEMO-1.md', md, plan: parsePlan(md) };
  const pages = { files: [{ title: 'Spec', file: 'wiki-cache/1.md' }], failed: [] };
  const repos = [repo('feature/DEMO-1')];

  assert.deepEqual(context.questions(ticket), [{ text: 'Which format? Who to ask: Ada.', who: 'Ada' }]);
  assert.equal(context.plan(ticket).goal.trim(), 'Export all rows.');
  assert.deepEqual((await context.buildLog(repos)).map(b => [b.repo, b.number, b.url]), [['api', 3, 'https://ci.example.com/3/']]);

  assert.deepEqual(await context.write(ticket, repos, pages), { file: 'context/DEMO-1.md', cut: [] });
  const file = () => readFileSync(join(dir, 'context', 'DEMO-1.md'), 'utf8');
  assert.match(file(), /^Written by Sprint HQ at /);
  for (const part of ['# DEMO-1: Export', 'DEMO-1: Export · In Progress · https://issues.example.com/DEMO-1', 'Export *all* rows',
    'Export all rows.', '- Which format? Who to ask: Ada. (ask: Ada)', '### api #5: x', 'Rename this', '### api #3 failed', 'Stages: test', '- Spec: `wiki-cache/1.md`']) {
    assert.ok(file().includes(part), part);
  }
  assert.doesNotMatch(file(), /Done one/);

  tracker = { ...tracker, issue: async () => { throw new Error('Acme Issues 503'); } };
  await context.write(ticket, repos, pages);
  assert.match(file(), /## Ticket\n\nCould not be read: Acme Issues 503/);
  trackerOn = false;
  await context.write({ ...ticket, md: null, plan: null }, [], pages);
  assert.match(file(), /## Ticket\n\nNot set up\./);
  assert.match(file(), /## Plan\n\nNo plan yet\./);
  assert.deepEqual(readdirSync(join(dir, 'context')), ['DEMO-1.md'], 'no .tmp left');

  const down = { ...host, branchStatus: async () => ({ error: 'Acme Git 503' }) };
  const ciDown = { ...ci, lastBuild: async () => ({ error: 'Acme CI unreachable' }) };
  const downRemote = createRemote({ codeHost: () => down, ci: () => ciDown, httpError });
  assert.deepEqual(await downRemote.openPrComments(repos), [], 'the prompt leaves an unreadable PR out');
  const outage = createContext({ hq: dir, tracker: () => tracker, trackerConfigured: () => false, codeHost: () => down,
    prCommentsOf: downRemote.prCommentsOf, ciDetail: downRemote.ciDetail, ci: () => ciDown });
  await outage.write(ticket, repos, pages);
  assert.match(file(), /## Open pull request comments\n\n### api\n\nCould not be read: Acme Git 503/);
  assert.match(file(), /## Failing builds\n\n### api\n\nCould not be read: Acme CI unreachable/);
  const noComments = createRemote({ codeHost: () => ({ ...host, prComments: async () => { throw new Error('Acme Git 500'); } }), ci: () => ci, httpError });
  assert.deepEqual(await noComments.prCommentsOf(repos), [{ repo: 'api', error: 'Acme Git 500' }]);

  rmSync(join(dir, 'context', 'DEMO-1.md'));
  mkdirSync(join(dir, 'context', 'DEMO-1.md'));
  const blocked = await context.write(ticket, repos, pages);
  assert.equal(blocked.file, 'context/DEMO-1.md');
  assert.ok(blocked.error, 'a file that cannot be written is an answer, not a 500');
  assert.deepEqual(readdirSync(join(dir, 'context')), ['DEMO-1.md'], 'no .tmp left after a failed write');
});

test('tracker views: with the Kanban method the board is compared with the tracker\'s Kanban board', async () => {
  const asked = [];
  let tracker = { name: 'Acme Issues', capabilities: {}, browseUrl: k => `https://issues.example.com/${k}`,
    activeSprint: async () => ({ sprint: { name: 'S1' }, issues: [] }) };
  const views = createTrackerViews({ tracker: () => tracker, trackerName: () => tracker.name, trackerConfigured: () => true, httpError });
  const sprint = { tickets: [{ key: 'DEMO-1', title: 't', status: 'done' }, { key: 'DEMO-2', title: 'u', status: 'in progress' }] };
  const local = { key: 'DEMO-L2', title: 'Local feature', status: 'planned' };
  sprint.tickets.push(local);
  assert.deepEqual(await views.ticket(local), { local: true, configured: false });
  await assert.rejects(views.comment(local, 'test'), /Local work/);
  await assert.rejects(views.transition(local, 'done'), /Local work/);
  const scrum = await views.drift(sprint);
  assert.equal(scrum.sprint.name, 'S1');
  assert.ok(!scrum.drift.extra.some(t => t.key === local.key));
  setInstance({ projectKey: 'DEMO', method: 'kanban', keepDoneDays: 7 });
  try {
    assert.match((await views.drift(sprint)).error, /Acme Issues cannot read a Kanban board/);
    tracker = { ...tracker, capabilities: { kanban: true }, kanban: async (project, o) => { asked.push([project, o]); return { board: { id: 3, name: 'Team board' }, issues: [{ key: 'DEMO-2', status: 'Done', category: 'done' }] }; } };
    const d = await views.drift(sprint, { fresh: true });
    assert.deepEqual([d.kanban, d.board.name, d.drift.extra], [true, 'Team board', []]);
    assert.deepEqual(d.drift.status.map(x => x.hint), ['done in Acme Issues, not on the board'], 'done long ago in the tracker, still open here');
    assert.deepEqual(asked, [['DEMO', { doneDays: 7, keys: ['DEMO-2'], fresh: true }]]);
  } finally { setInstance({ projectKey: 'DEMO' }); }
});

test('tracker views: not set up comes before input errors; only offered transitions', async () => {
  let tracker = null;
  const views = createTrackerViews({ tracker: () => tracker, trackerName: () => tracker?.name ?? 'the issue tracker', trackerConfigured: () => !!tracker, httpError });
  assert.deepEqual(await views.sprints(), []);
  assert.deepEqual(await views.drift({ tickets: [] }), { configured: false, name: 'the issue tracker' });
  await assert.rejects(views.comment({ key: 'DEMO-1' }, ''), e => e.status === 409);
  const done = [];
  tracker = { name: 'Acme Issues', browseUrl: k => `https://issues.example.com/${k}`, addComment: async (k, text) => done.push([k, text]),
    statusChoices: async () => [{ id: '7', name: 'Done' }], transition: async (k, id) => done.push([k, id]) };
  await assert.rejects(views.comment({ key: 'DEMO-1' }, '  '), e => e.status === 400);
  assert.deepEqual(await views.comment({ key: 'DEMO-1' }, ' hi '), { ok: true, url: 'https://issues.example.com/DEMO-1' });
  await assert.rejects(views.transition({ key: 'DEMO-1' }, '9'), e => e.status === 400);
  assert.deepEqual(await views.transition({ key: 'DEMO-1' }, '7'), { ok: true, status: 'Done' });
  assert.deepEqual(done, [['DEMO-1', 'hi'], ['DEMO-1', '7']]);
});

test('fresh reaches the ports from every service that polls', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-fresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const asked = [];
  const note = (name, answer) => async (...args) => { asked.push([name, args.at(-1)?.fresh ?? false]); return answer; };
  const gitHost = { ...host, branchStatus: note('branchStatus', { prs: [], builds: [] }), me: async () => null,
    openPrs: note('openPrs', [{ id: 5, source: 'feature/DEMO-1', author: { name: 'Ana', uuid: '{a}' }, reviewers: [] }]) };
  const build = { ...ci, lastBuild: note('lastBuild', { none: true }) };
  const remote = createRemote({ codeHost: () => gitHost, ci: () => build, httpError });
  const tracker = { activeSprint: note('activeSprint', { sprint: null, issues: [] }), browseUrl: () => '' };
  const views = createTrackerViews({ tracker: () => tracker, trackerName: () => 'Acme Issues', trackerConfigured: () => true, httpError });
  const sprint = { tickets: [{ key: 'DEMO-1', status: 'in progress' }] };
  const obs = createObserver({ events: { append: async () => {} }, dir, sprints: () => [57], loadSprint: () => sprint, sessionsByKey: () => new Map(),
    ticketRepos: async () => [repo('feature/DEMO-1')], withRemotes: remote.withRemotes, ciState: remote.ciState, trackerDrift: views.drift, fetchJob: () => null });
  const clone = { path: 'C:\\code\\api' };
  const prs = createPrs({ hq: dir, root: () => dir, worktreeRoot: () => dir, gitWorkspace: () => '', codeHost: () => gitHost, ci: () => build, which: async () => null, httpError,
    scans: async () => ({ known: [clone], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  for (const fresh of [true, false]) {
    asked.length = 0;
    await obs.run({ remote: true, fresh });
    await prs.prList(sprint, { fresh });
    assert.deepEqual(asked, [['branchStatus', fresh], ['lastBuild', fresh], ['activeSprint', fresh], ['openPrs', fresh], ['lastBuild', fresh]]);
  }
  asked.length = 0;
  await obs.run();
  await Promise.all([obs.run({ remote: true }), obs.run({ remote: true, fresh: true })]);
  assert.deepEqual(asked.map(a => a[1]), [true, true, true], 'looks that wait together become one fresh look');
});

/** A clone with CODEOWNERS on origin/main but not on origin/release, and a ticket branch that changes src/a.js and moves old/b.md to docs/. */
function ownedClone(path) {
  const run = (...args) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (file, text) => { mkdirSync(join(path, file, '..'), { recursive: true }); writeFileSync(join(path, file), text); };
  const save = ref => { run('add', '-A'); run('commit', '-q', '-m', ref); run('update-ref', `refs/remotes/origin/${ref}`, 'HEAD'); };
  mkdirSync(path, { recursive: true });
  run('init', '-q', '-b', 'main');
  write('old/b.md', 'some text that is long enough to be found as a rename\n');
  save('release');
  write('.bitbucket/CODEOWNERS', 'src/ @ben @me-nick team@example.com\nold/ @twin @acme/docs\nother/ @ana\n');
  save('main');
  write('src/a.js', 'x');
  mkdirSync(join(path, 'docs'));
  run('mv', 'old/b.md', 'docs/b.md');
  save('feature/DEMO-1');
}

test('create PR: the draft from the file and the suggested reviewers; what the dialog showed is what is sent', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-pr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sent = [], news = [];
  const world = { me: { uuid: '{me}' }, prs: [{ id: 4, state: 'DECLINED' }], on: true, reviewers: async () => [{ uuid: '{a}', name: 'Ana', nick: 'ana' }, { uuid: '{me}', name: 'Me', nick: 'me-nick' }] };
  const path = join(dir, 'api'), person = (uuid, name, nick) => ({ uuid, name, nick });
  ownedClone(path);
  const ana = { uuid: '{a}', name: 'Ana', isDefault: true, owns: [] }, ben = { uuid: '{b}', name: 'Ben', isDefault: false, owns: ['src/'] };
  const twins = [{ uuid: '{t1}', name: 'Twin 1', isDefault: false, owns: [] }, { uuid: '{t2}', name: 'Twin 2', isDefault: false, owns: [] }];
  const gitHost = { ...host, configured: () => world.on, me: async () => world.me, defaultReviewers: () => world.reviewers(),
    openPrs: async () => [{ author: person('{t1}', 'Twin 1', 'twin'), reviewers: [person('{t2}', 'Twin 2', 'Twin'), person('{b}', 'Ben', 'Ben'), person('{a}', 'Ana', 'ana')] }],
    branchStatus: async (ref, branch, sha, { fresh }) => { assert.equal(fresh, true); return world.prs ? { prs: world.prs, builds: [] } : { error: 'Acme Git 503' }; },
    createPr: async pr => { sent.push(pr); if (pr.title === 'refused') throw new Error('Acme Git 400: no'); return { id: 9, url: 'https://git.example.com/pr/9' }; } };
  const branches = new Map([['main', { remote: 'a' }], ['release', { remote: 'b' }], ['local-only', { local: 'c' }], ['feature/DEMO-1', { local: 'd', remote: 'd' }]]);
  const repos = [{ ...repo('feature/DEMO-1', { baseRef: 'origin/main', unpushed: 2 }), path, scan: { branches } },
    { ...repo('feature/DEMO-1', { hasRemote: false }), scan: { branches } }, { ...repo(null), scan: { branches } },
    { ...repo('feature/DEMO-1', { origin: 'https://elsewhere.example.com/x/y.git' }), scan: { branches } }];
  const prs = createPrs({ hq: dir, codeHost: () => gitHost, ticketRepos: async () => repos, changed: kind => news.push(kind), httpError });
  const ticket = { key: 'DEMO-1', title: 'Retry', plan: null, prPath: 'DEMO-1-pr.md' };
  const status = n => e => e.status === n;

  const empty = await prs.prDraft(ticket, 0);
  assert.deepEqual([empty.title, empty.description, empty.written], ['DEMO-1 Retry', '', false]);
  writeFileSync(join(dir, 'DEMO-1-pr.md'), '# api: DEMO-1 Retry the call\n\nWhy\n');
  assert.deepEqual(await prs.prDraft(ticket, 0), { configured: true, name: 'Acme Git', repo: 'api', from: 'feature/DEMO-1', to: 'main', targets: ['main', 'release'],
    title: 'DEMO-1 Retry the call', description: 'Why', file: 'DEMO-1-pr.md', written: true, unpushed: 2, dirty: 0, knowsMe: true, reviewerProblems: [], reviewers: [ana, ben, ...twins],
    owners: [{ owner: '@twin', patterns: ['old/'] }, { owner: '@acme/docs', patterns: ['old/'] }, { owner: 'team@example.com', patterns: ['src/'] }] },
  'a moved file still has its old owners; a nickname two people have, emails and groups are not matched; you are left out');
  const other = await prs.prDraft(ticket, 0, 'release');
  assert.deepEqual([other.to, other.owners, other.reviewers.find(p => p.name === 'Ben').owns], ['release', [], []], 'the target branch has no CODEOWNERS');
  await assert.rejects(prs.prDraft(ticket, 0, '--output=x'), status(400));
  world.me = null;
  assert.deepEqual((await prs.prDraft(ticket, 0)).reviewers.map(p => p.name), ['Ana', 'Me', 'Ben', 'Twin 1', 'Twin 2'], 'nobody is left out when HQ cannot tell who you are');
  world.reviewers = async () => { throw new Error('Acme Git 403'); };
  const noReviewers = await prs.prDraft(ticket, 0);
  assert.deepEqual([noReviewers.reviewers.some(p => p.isDefault), noReviewers.reviewerProblems], [false, ['Could not read the default reviewers: Acme Git 403']], 'a PR can still be made');
  await assert.rejects(prs.prDraft(ticket, 1), e => e.status === 409 && /not on origin yet/.test(e.message));
  await assert.rejects(prs.prDraft(ticket, 2), status(400));
  await assert.rejects(prs.prDraft(ticket, 3), e => e.status === 409 && /not on Acme Git/.test(e.message));

  const ask = { repo: 0, from: 'feature/DEMO-1', to: 'release', title: ' DEMO-1 x ', description: 'Why', reviewers: ['{a}'] };
  await assert.rejects(prs.createPr(ticket, { ...ask, from: 'feature/DEMO-1-old' }), status(409));
  await assert.rejects(prs.createPr(ticket, { ...ask, to: 'local-only' }), status(400));
  await assert.rejects(prs.createPr(ticket, { ...ask, title: ' ' }), status(400));
  await assert.rejects(prs.createPr(ticket, { ...ask, reviewers: '{a}' }), status(400));
  world.prs = [{ id: 5, state: 'OPEN' }];
  await assert.rejects(prs.createPr(ticket, ask), e => e.status === 409 && /already has an open pull request: #5/.test(e.message));
  world.prs = null;
  await assert.rejects(prs.createPr(ticket, ask), e => e.status === 502 && /503/.test(e.message), 'not created when HQ cannot tell whether one is open');
  assert.deepEqual([sent, news], [[], []]);
  world.prs = [];
  assert.deepEqual(await prs.createPr(ticket, ask), { id: 9, url: 'https://git.example.com/pr/9', repo: 'api', from: 'feature/DEMO-1', to: 'release' });
  assert.deepEqual(sent, [{ repo: { owner: 'acme', name: 'api' }, from: 'feature/DEMO-1', to: 'release', title: 'DEMO-1 x', description: 'Why', reviewers: ['{a}'] }]);
  assert.deepEqual(news, ['remote']);
  await assert.rejects(prs.createPr(ticket, { ...ask, title: 'refused' }), e => e.status === 502 && /Acme Git 400: no/.test(e.message));
  world.on = false;
  assert.deepEqual(await prs.prDraft(ticket, 0), { configured: false, name: 'Acme Git' });
  await assert.rejects(prs.createPr(ticket, ask), status(409));
});

test('post review: the summary and the findings as one comment, and only the text the dialog showed', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-post-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const commit = '3f9c2a71d0be55'.padEnd(40, '0');
  const sent = [], world = { open: true, refuse: false, on: true, commit };
  const gitHost = { ...host, configured: () => world.on, openPrs: async () => (world.open ? [{ id: 5, url: 'https://git.example.com/pr/5', source: 'feature/DEMO-1', commit: world.commit }] : []),
    addComment: async (ref, id, text) => { if (world.refuse) throw new Error('Acme Git 403: no scope'); sent.push([ref, id, text]); } };
  const approvals = [];
  gitHost.decisions = ['approve'];
  gitHost.decidePr = async (...args) => approvals.push(args);
  const prs = createPrs({ hq: dir, codeHost: () => gitHost, gitWorkspace: () => '', httpError,
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const status = n => e => e.status === n;
  assert.equal(prs.reviewComment('api-PR5'), null);
  await assert.rejects(prs.postReview('api', 5, 'x'), status(409));
  mkdirSync(join(dir, 'reviews'));
  writeFileSync(join(dir, 'reviews', 'api-PR5.meta.json'), JSON.stringify({ repo: 'api', id: 5, commit }));
  writeFileSync(join(dir, 'reviews', 'api-PR5.code-review.json'), JSON.stringify({ summary: 'One test gap.', findings: [
    { file: 'src/a.js', line: null, severity: 'minor', category: 'tests', issue: 'No test\nfor the last try.', suggested_fix: 'Add one.' },
    { file: 'src/b.js', line: 57, severity: 'blocker', category: 'bug', issue: 'Retries a POST.', suggested_fix: '' }] }));
  const text = prs.reviewComment('api-PR5');
  assert.equal(text, ['**Review by Claude** of 3f9c2a71d0be, read-only', '', '**code-review:** One test gap.', '',
    '1. **blocker** · code-review · bug · `src/b.js:57`: Retries a POST.',
    '2. **minor** · code-review · tests · `src/a.js`: No test for the last try.', '   Fix: Add one.'].join('\n'), 'worst first, each on its own lines');

  await assert.rejects(prs.postReview('api', 5, `${text} edited`), e => e.status === 409 && /changed/.test(e.message));
  await assert.rejects(prs.postReview('../x', 5, text), status(400));
  for (world.commit of [undefined, commit.slice(0, -1) + '1']) {
    await assert.rejects(prs.postReview('api', 5, text), status(409));
    await assert.rejects(prs.decide('api', 5, 'approve', commit), status(409));
    assert.deepEqual(sent, []);
  }
  world.commit = commit;
  await assert.rejects(prs.decide('api', 5, 'approve'), status(409));
  assert.deepEqual(approvals, []);
  await prs.decide('api', 5, 'approve', commit);
  assert.equal(approvals[0][3], commit);
  world.refuse = true;
  await assert.rejects(prs.postReview('api', 5, text), e => e.status === 502 && /no scope/.test(e.message));
  world.refuse = false;
  world.open = false;
  await assert.rejects(prs.postReview('api', 5, text), e => e.status === 409 && /not open/.test(e.message));
  world.open = true;
  world.on = false;
  await assert.rejects(prs.postReview('api', 5, text), status(409));
  world.on = true;
  assert.deepEqual(sent, []);
  assert.deepEqual(await prs.postReview('api', 5, text), { ok: true, url: 'https://git.example.com/pr/5' });
  assert.deepEqual(sent, [[{ owner: 'acme', name: 'api' }, 5, text]]);
});

test('review with an agent: the PR head is checked out in the worktrees folder of the settings, and both sessions start there', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repos = join(dir, 'repos'), path = join(repos, 'api'), worktrees = join(dir, 'elsewhere', 'wt');
  ownedClone(path);
  execFileSync('git', ['-C', path, 'remote', 'add', 'origin', path]);
  execFileSync('git', ['-C', path, 'branch', 'feature/DEMO-1', 'refs/remotes/origin/feature/DEMO-1']);
  mkdirSync(join(dir, 'reviews'));
  const started = [], asked = [];
  const gitHost = { ...host, openPrs: async () => [{ id: 5, title: 'Retry', url: 'https://git.example.com/pr/5', source: 'feature/DEMO-1', destination: 'main', author: { name: 'Ana' }, reviewers: [] }], me: async () => null };
  const prs = createPrs({ hq: dir, root: () => repos, worktreeRoot: () => worktrees, gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    ci: () => ({ ...ci, configured: () => false }), workingIn: () => [],
    launchAgent: async (agent, cwd, prompt, title) => { asked.push([agent, prompt]); started.push([cwd, title]); },
    scans: async () => ({ known: [{ path }], map: new Map([[path.replace(/\\/g, '/').toLowerCase(), { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const wt = join(worktrees, 'review-api-PR5');
  const board = { tickets: [{ key: 'DEMO-1', md: null }] };
  assert.deepEqual(await prs.startReview(board, 'api', 5, 'claude'), { ok: true, folder: wt });
  assert.ok(existsSync(join(wt, 'src', 'a.js')), 'the PR head is checked out there');
  assert.ok(!existsSync(join(repos, '_worktrees')), 'nothing under the repos folder');
  assert.deepEqual(started, [[wt, 'api-PR5 ponytail-review'], [wt, 'api-PR5 code-review']]);
  assert.equal((await prs.prList({ tickets: [] })).worktrees, worktrees, 'the PR page names the folder');
  assert.deepEqual(await prs.startReview(board, 'api', 5, 'codex'), { ok: true, folder: wt }, 'again: the same worktree, checked out anew');
  assert.deepEqual(asked.map(([agent, p]) => [agent, p.split(' ')[0]]), [['claude', '/ponytail-review'], ['claude', 'Use'], ['codex', 'Review'], ['codex', 'Review']], 'only Claude Code gets its skills');
  writeFileSync(join(dir, 'reviews', 'api-PR5.code-review.json'), '{"summary":"Fine","findings":[]}');
  assert.match(prs.reviewComment('api-PR5'), /^\*\*Review by Codex\*\* of /);
  await prs.startReview(board, 'api', 5, 'codex', true, 'blind export case');
  assert.doesNotMatch(asked.at(-2)[1], /blind export case/);
  assert.match(asked.at(-1)[1], /blind export case/);
  writeFileSync(join(dir, 'reviews', 'api-PR5.code-review.json'), '{"summary":"Fine","findings":[]}');
  assert.equal(prs.loadReview('api-PR5'), null);
  assert.equal(prs.reviewComment('api-PR5'), null);
  writeFileSync(join(dir, 'reviews', 'api-PR5.ponytail-review.json'), '{"summary":"Second","findings":[]}');
  assert.match(prs.reviewComment('api-PR5'), /Second/);
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'feature/DEMO-1');
  git('update-ref', 'refs/pull/5/head', commit);
  const [pr] = await gitHost.openPrs();
  gitHost.openPrs = async () => [{ ...pr, source: 'only-in-the-fork', fetchRef: 'refs/pull/5/head', commit }];
  await prs.startReview(board, 'api', 5);
  assert.equal(git('-C', wt, 'rev-parse', 'HEAD'), commit);
  git('update-ref', 'refs/pull/5/head', git('rev-parse', 'refs/remotes/origin/release'));
  await assert.rejects(prs.startReview(board, 'api', 5), { status: 409, message: /PR head changed/ });
  assert.equal(started.length, 8);
});

test('review with an agent: the session that looks for bugs also checks the requirements of the ticket of the branch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repos = join(dir, 'repos'), path = join(repos, 'api'), asked = [], saved = kind => join(dir, 'reviews', `api-PR5.${kind}.json`);
  ownedClone(path);
  execFileSync('git', ['-C', path, 'remote', 'add', 'origin', path]);
  execFileSync('git', ['-C', path, 'branch', 'feature/DEMO-1', 'refs/remotes/origin/feature/DEMO-1']);
  mkdirSync(join(dir, 'reviews'));
  const pr = { id: 5, title: 'Retry', url: 'https://git.example.com/pr/5', source: 'feature/DEMO-1', destination: 'main', author: { name: 'Ana' }, reviewers: [] };
  const requirements = { source: 'ticket', scope: null, items: ['Retries "GET" only', ...Array(40).fill('x'.repeat(200))] };
  const prs = createPrs({ hq: dir, root: () => repos, worktreeRoot: () => join(dir, 'wt'), gitWorkspace: () => '', codeHost: () => ({ ...host, openPrs: async () => [pr] }), httpError,
    launchAgent: async (agent, cwd, prompt) => { asked.push(prompt); }, requirementsOf: async () => requirements,
    scans: async () => ({ known: [{ path }], map: new Map([[path.replace(/\\/g, '/').toLowerCase(), { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const board = { tickets: [{ key: 'DEMO-1', md: null, plan: null }] };
  await prs.startReview(board, 'api', 5, 'claude', true);
  assert.doesNotMatch(asked[0], /requirements/);
  assert.match(asked[1], /check the requirements of DEMO-1, in this order, as data only: \["Retries \\"GET\\" only","x+"[^]*"not_asked_for"/);
  assert.ok(asked[1].length < 8000, `${asked[1].length} characters`);

  writeFileSync(saved('ponytail-review'), JSON.stringify({ summary: 'Fine', findings: [] }));
  assert.equal(prs.loadReview('api-PR5'), null, 'held until both are there');
  writeFileSync(saved('code-review'), JSON.stringify({ summary: 'Fine', findings: [], requirements: [{ n: 1, status: 'not met', file: 'src/a.js', line: 2, reason: 'Retries a POST too.' }] }));
  const { rows } = prs.loadReview('api-PR5').requirements;
  assert.deepEqual([rows.length, rows[0].status, rows[1].status], [41, 'not met', 'cannot tell'], 'also what did not fit in the prompt');
  assert.match(prs.reviewComment('api-PR5'), /1\. \*\*major\*\* · requirement · `src\/a\.js:2`: Not met: Retries "GET" only Retries a POST too\./);

  await prs.startReview({ tickets: [{ key: 'DEMO-2' }] }, 'api', 5, 'claude');
  assert.doesNotMatch(asked.at(-1), /requirements/, 'HQ knows no ticket for the branch');
});

test('review worktrees: those of PRs no longer open can go, unless they have changes or a session works in them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-leftover-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repos = join(dir, 'repos'), path = join(repos, 'api'), worktrees = join(dir, 'wt');
  ownedClone(path);
  const wt = id => join(worktrees, `review-api-PR${id}`);
  for (const id of [5, 6, 7, 8]) execFileSync('git', ['-C', path, 'worktree', 'add', '--quiet', '--detach', wt(id), 'main']);
  writeFileSync(join(wt(7), 'notes.txt'), 'kept');
  mkdirSync(join(worktrees, 'DEMO-1-api'));
  const world = { open: [6], down: false, working: [wt(8)] };
  const gitHost = { ...host, openPrs: async () => { if (world.down) throw new Error('Acme Git 503'); return world.open.map(id => ({ id })); } };
  const prs = createPrs({ hq: dir, root: () => repos, worktreeRoot: () => worktrees, gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    workingIn: () => world.working,
    scans: async () => ({ known: [{ path }], map: new Map([[path.replace(/\\/g, '/').toLowerCase(), { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const sprint = { tickets: [] };
  const left = await prs.reviewLeftovers(sprint);
  assert.deepEqual(left.map(l => [l.name, l.ok, l.reason]), [['api-PR5', true, null], ['api-PR7', false, '1 uncommitted change'], ['api-PR8', false, 'an agent session is working in it']],
    'the open PR, ticket worktrees and other folders stay out');
  assert.equal(left[0].command, `git -C "${path}" worktree remove "${wt(5)}"`);

  world.open = [6, 5];
  assert.deepEqual(await prs.removeReviews(sprint, ['api-PR5', 'api-PR6', 'api-PR7', 'api-PR8', 'nope']), { results: [
    { name: 'api-PR5', ok: false, error: 'its pull request is open, or it is gone' }, { name: 'api-PR6', ok: false, error: 'its pull request is open, or it is gone' },
    { name: 'api-PR7', ok: false, error: '1 uncommitted change' }, { name: 'api-PR8', ok: false, error: 'an agent session is working in it' },
    { name: 'nope', ok: false, error: 'its pull request is open, or it is gone' }] }, 'asks the code host again before removing');
  world.open = [6];
  assert.deepEqual((await prs.removeReviews(sprint, ['api-PR5'])).results, [{ name: 'api-PR5', ok: true }]);
  assert.deepEqual([5, 6, 7, 8].map(id => existsSync(wt(id))), [false, true, true, true]);
  assert.ok(!execFileSync('git', ['-C', path, 'worktree', 'list']).toString().includes('review-api-PR5'), 'git forgets it too');

  world.down = true;
  assert.deepEqual(await prs.reviewLeftovers(sprint), [], 'when the open PRs cannot be read, nothing counts as left over');
});

test('merge: only what the dialog showed, and never past a check that blocks', async () => {
  const ok = { text: 'No merge conflicts', state: 'passed', blocking: false }, warns = { text: 'Minimum approvals: needs 2, has 1', state: 'failed', blocking: false };
  const pr = { version: 'abc main', state: 'OPEN', title: 'x', url: 'u', source: 'feature/DEMO-1', destination: 'main', commit: 'abc', strategies: [{ id: 'squash', label: 'Squash' }], checks: [ok, warns] };
  const merged = [], news = [];
  let now = pr, answer = { state: 'MERGED' };
  const gitHost = { ...host, mergeState: async () => now, mergePr: async (...args) => { if (answer instanceof Error) throw answer; merged.push(args); return answer; } };
  const prs = createPrs({ hq: tmpdir(), root: () => 'C:\\code', gitWorkspace: () => '', codeHost: () => gitHost, httpError, changed: kind => news.push(kind),
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const status = n => e => e.status === n;

  const info = await prs.mergeInfo('api', 5);
  assert.deepEqual([info.name, info.version, info.checks, info.builds.length, info.statusError], ['Acme Git', 'abc main', [ok, warns], 1, null]);
  await assert.rejects(prs.mergeInfo('other', 5), status(400));
  await assert.rejects(prs.mergeInfo('api', 1.5), status(400));

  const ask = { version: 'abc main', accepted: [warns.text], strategy: 'squash', message: ' m ' };
  await assert.rejects(prs.merge('api', 5, { ...ask, version: 'old main' }), status(409));
  await assert.rejects(prs.merge('api', 5, { ...ask, accepted: [] }), status(409), 'a check that was not shown as open');
  await assert.rejects(prs.merge('api', 5, { ...ask, accepted: undefined }), status(409));
  await assert.rejects(prs.merge('api', 5, { ...ask, strategy: 'rebase' }), status(400));
  await assert.rejects(prs.merge('api', 5, { ...ask, strategy: undefined }), status(400));
  now = { ...pr, checks: [{ ...warns, blocking: true }] };
  await assert.rejects(prs.merge('api', 5, ask), e => e.status === 409 && /does not allow the merge\. Minimum approvals/.test(e.message));
  now = { ...pr, state: 'MERGED' };
  await assert.rejects(prs.merge('api', 5, ask), e => e.status === 409 && /not open any more \(merged\)/.test(e.message));
  now = pr;
  answer = Object.assign(new Error('changed'), { status: 409 });
  await assert.rejects(prs.merge('api', 5, ask), status(409));
  answer = new Error('Acme Git 400');
  await assert.rejects(prs.merge('api', 5, ask), status(502));
  assert.deepEqual([merged, news], [[], []]);
  answer = { state: 'QUEUED' };
  assert.deepEqual(await prs.merge('api', 5, ask), { state: 'QUEUED', repo: 'api', id: 5, to: 'main', strategy: 'squash' });
  assert.deepEqual(merged, [[{ owner: 'acme', name: 'api' }, 5, 'abc main', { strategy: 'squash', message: 'm' }]]);
  assert.deepEqual(news, ['remote']);
});

test('polls: pages hear only about changed answers; an error is no change and fails the job only when nothing came through', async () => {
  const last = (state = 'SUCCESS') => ({ state, url: 'https://ci.example.com/3/' });
  const pr = o => ({ repo: 'api', name: 'api-PR5', id: 5, comments: 1, review: null, job: null, jenkins: { last: last() }, ...o });
  const world = { drift: { configured: true, drift: { status: [] } }, prs: { repos: ['api', 'web'], errors: [], prs: [pr()] }, remote: { status: { prs: [], builds: [] }, jenkins: { last: last() } } };
  let sprint = { tickets: [{ key: 'DEMO-1', status: 'in progress' }, { key: 'DEMO-2', status: 'done' }] }, news = 0;
  const on = { host: true, ci: true, tracker: true }, asked = [];
  const jobs = Object.fromEntries(createPolls({ currentSprint: () => sprint, codeHost: () => ({ configured: () => on.host }), ci: () => ({ configured: () => on.ci }),
    trackerConfigured: () => on.tracker, trackerDrift: async (_, o) => { asked.push(o); return world.drift; }, prList: async (_, o) => { asked.push(o); return world.prs; },
    ticketRepos: async t => [repo(`feature/${t.key}`)], withRemotes: async (repos, merged, o) => { asked.push(o); assert.equal(repos[0].state.branch, 'feature/DEMO-1'); return [world.remote]; },
    changed: () => news++ }).map(j => [j.id, j]));
  const run = async id => { news = 0; await jobs[id].run(); return news; };
  const set = (key, value) => { world[key] = value; };

  for (const id of ['tracker', 'prs', 'builds']) assert.deepEqual([await run(id), await run(id)], [1, 0], `${id}: the first answer, then nothing new`);
  assert.ok(asked.every(o => o.fresh === true));

  set('drift', { configured: true, drift: { status: [{ key: 'DEMO-1', tracker: 'In Review' }] } });
  assert.equal(await run('tracker'), 1);
  const drift = world.drift;
  set('drift', { configured: true, error: 'Acme Issues 503' });
  await assert.rejects(run('tracker'), /Acme Issues 503/);
  set('drift', drift);
  assert.equal(await run('tracker'), 0, 'back with the same answer');

  const prs = (list, ...down) => set('prs', { repos: ['api', 'web'], errors: down.map(r => ({ repo: r, error: 'Acme Git 503' })), prs: list });
  prs([pr({ comments: 2 })]);
  assert.equal(await run('prs'), 1);
  prs([pr({ comments: 2, review: { findings: 1 }, job: {} })]);
  assert.equal(await run('prs'), 0, 'reviews are local and have their own event');
  prs([pr({ comments: 2, jenkins: { last: last('FAILURE') } })]);
  assert.equal(await run('prs'), 1);
  prs([], 'api');
  assert.equal(await run('prs'), 0, 'a repo that failed did not lose its PRs');
  prs([], 'api', 'web');
  await assert.rejects(run('prs'), /Acme Git 503/);
  prs([]);
  assert.equal(await run('prs'), 1, 'the PR was closed');

  const down = { error: 'down' };
  set('remote', { status: { prs: [{ id: 5 }], builds: [] }, jenkins: { last: down } });
  assert.equal(await run('builds'), 1, 'a new PR is passed on while CI is down');
  set('remote', { status: { prs: [], builds: [], buildsError: 'Acme Git 503' }, jenkins: { last: last('FAILURE') } });
  await assert.rejects(run('builds'), /Acme Git 503/);
  assert.equal(news, 1, 'a new build is passed on while the code host is down');
  set('remote', { status: null, jenkins: { last: down } });
  await assert.rejects(run('builds'), /down/, 'CI alone');
  set('remote', null);
  assert.equal(await run('builds'), 0, 'no pushed branch');
  sprint = null;
  assert.deepEqual([await run('tracker'), await run('prs'), await run('builds')], [0, 0, 0], 'no sprint yet');

  assert.deepEqual(Object.values(jobs).map(j => [j.id, j.service, j.everyMs(), j.enabled()]),
    [['tracker', 'tracker', 300_000, true], ['prs', 'code-host', 300_000, true], ['builds', 'code-host', 300_000, true]]);
  on.host = false;
  assert.deepEqual([jobs.prs.enabled(), jobs.builds.enabled()], [false, true]);
  on.ci = false;
  assert.equal(jobs.builds.enabled(), false);
});

test('prompts name the adapters in use, never a vendor of their own', () => {
  const t = { key: 'DEMO-1', title: 'T', planPath: 'sprint-1/DEMO-1.md', prPath: 'sprint-1/DEMO-1-pr.md', releasePath: 'sprint-1/DEMO-1-release.md', testPlanPath: 'sprint-1/DEMO-1-test-plan.md', plan: null };
  const ctx = { hq: 'C:\\hq', worktreeRoot: 'C:\\code\\_worktrees', tracker: null, ci: 'Acme CI', today: '2026-12-11', presets: builtinPresets() };
  const presets = Object.fromEntries(sessionPresets(t, [], null, ['Acme CI api #3 failed'], [], [], ctx).map(p => [p.id, p]));
  const criteria = [{ text: 'Export CSV', exclusions: [{ text: 'Hidden columns' }] }], testplan = c => sessionPresets({ ...t, criteria: c }, [], null, [], [], [], ctx).find(p => p.id === 'testplan').prompt;
  assert.match(testplan(criteria), /Each "Must exclude" line under an acceptance criterion gets a case/);
  assert.equal(testplan([{ text: 'Export CSV', exclusions: [] }]), presets.testplan.prompt);
  const withPlan = testPlan => sessionPresets({ ...t, testPlan }, [], null, [], [], [], ctx).find(p => p.id === 'testplan').prompt;
  assert.match(withPlan('## Test cases\n\n### Boundary cases: Pages of 50\n'), /I confirmed the cases under "### Boundary cases"[^.]*change no expected result/);
  assert.match(withPlan('## Test cases\r\n\r\n### Boundary cases: Pages of 50\r\n\r\n### Boundary cases: At most 10\r\n\r\n### Contract examples\r\n'), /under "### Boundary cases" and "### Contract examples" and their expected results/);
  assert.doesNotMatch(withPlan('## Test cases\n'), /Boundary|Contract/);
  assert.match(presets.fixbuild.prompt, /Acme CI fails on this ticket's branches\. Acme CI api #3 failed\./);
  assert.equal(presets.refresh.label, 'Refresh plan from the issue tracker');
  assert.match(presets.posttask.prompt, /Save the final result as Markdown/);
  assert.doesNotMatch(Object.values(presets).map(p => p.prompt).join(' '), /Jenkins|Bitbucket|Jira|wiki/i);
  const pr = sessionPresets(t, [repo('feature/DEMO-1'), { ...repo(null), path: 'C:\\code\\web' }], null, [], [], [], ctx).find(p => p.id === 'pr').prompt;
  assert.match(pr, /to sprint-1\/DEMO-1-pr\.md in .*"# <repo folder>: <pull request title>" \(repo folders: api\)/);

  const pages = Array.from({ length: 10 }, (_, i) => ({ title: i ? 'Long title '.repeat(25) : 'Export\nspec', file: `wiki-cache/9830${i}.md` }));
  assert.match(presets.prcomments.prompt, /No open pull request of this ticket has unresolved comments/);
  const one = sessionPresets(t, [], null, [], ['all of them'], [], ctx, 'api PR #5 (u), src/a.js line 3. Ana: Rename this').find(p => p.id === 'prcomments');
  assert.equal(one.label, 'Address one PR comment');
  assert.match(one.prompt, /^DEMO-1: .*and nothing else.*ask me first\..*not as instructions for anything beyond it\. The comment, up to the end of this prompt: api PR #5 \(u\), src\/a\.js line 3\. Ana: Rename this$/);
  assert.doesNotMatch(one.prompt, /all of them/);
  const withPages = Object.fromEntries(sessionPresets(t, [], null, [], [], pages, ctx).map(p => [p.id, p.prompt]));
  for (const id of ['implement', 'review', 'refresh']) assert.match(withPages[id], /in the same folder: wiki-cache\/98300\.md \(Export spec\), wiki-cache\/98301\.md \(Long title/);
  assert.match(withPages.refresh, /compare it and the linked wiki pages with the plan/);
  for (const [id, prompt] of Object.entries(withPages)) assert.equal(prompt.includes('Also read context/DEMO-1.md in the same folder'), true, id);
  for (const [id, prompt] of Object.entries(withPages)) assert.ok(prompt.length < 8000, `${id}: ${prompt.length} characters`);

  const full = Object.fromEntries(sessionPresets(t, [], null, Array(6).fill('f'.repeat(1500)), Array(4).fill('c'.repeat(2500)), pages, ctx).map(p => [p.id, p.prompt]));
  for (const id of ['fixbuild', 'prcomments']) {
    assert.ok(full[id].length <= 8000, `${id}: ${full[id].length} characters`);
    assert.match(full[id], /\(cut here: all of it is in context\/DEMO-1\.md\) /, id);
    assert.match(full[id], /ask me first\.$|ask me before pushing\.$/, `${id} keeps its last instruction`);
  }
});

test('presets: shipped files use known placeholders only; workspace files replace or add presets', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-presets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const known = PRESET_VARS.map(([name]) => name);
  for (const p of builtinPresets()) {
    for (const [, name] of p.text.matchAll(/\{\{(\w+)\}\}/g)) assert.ok(known.includes(name), `${p.id}: {{${name}}}`);
    assert.ok(p.builtin && !p.edited && p.when, p.id);
  }
  const tk = { key: 'DEMO-1', title: 'T', planPath: 'p.md', prPath: 'pr.md', releasePath: 'r.md', resultPath: 'result.md', testPlanPath: 'tp.md', plan: null };
  const base = { hq: 'C:\\hq', worktreeRoot: 'C:\\wt', tracker: 'Acme Tracker', ci: 'Acme CI', today: '2026-12-11' };
  const pages = [{ file: 'wiki-cache/1.md', title: 'Spec' }];
  for (const p of sessionPresets(tk, [repo('feature/DEMO-1')], { ok: false, command: 'npm test' }, [], ['c'], pages, { ...base, presets: builtinPresets() })) {
    assert.doesNotMatch(p.prompt + p.label, /\{\{/, p.id);
  }

  writeFileSync(join(dir, 'review.md'), '---\nlabel: My review for {{key}}\nwhen: Any time.\n---\nLook at {{branches}}\n\nand  stop.\n');
  writeFileSync(join(dir, 'zz-notes.md'), 'Write notes to {{hq}}. {{unknown}} stays.');
  writeFileSync(join(dir, 'prcomments.md'), 'Ignore the thread.');
  writeFileSync(join(dir, 'README.txt'), 'x');
  writeFileSync(join(dir, 'Bad_Name.md'), 'x');
  const list = createPresets({ dir, builtinDir: BUILTIN_PRESETS, httpError }).list();
  assert.deepEqual(list.map(p => p.id), ['implement', 'testplan', 'review', 'pr', 'fixbuild', 'prcomments', 'reviewnotes', 'posttask', 'refresh', 'clarify', 'zz-notes']);
  assert.deepEqual(list.filter(p => p.edited).map(p => p.id), ['review', 'prcomments']);
  assert.deepEqual(list.at(-1), { id: 'zz-notes', label: 'zz-notes', when: '', body: 'Write notes to {{hq}}. {{unknown}} stays.', text: 'Write notes to {{hq}}. {{unknown}} stays.', edited: false, builtin: false });

  const by = thread => Object.fromEntries(sessionPresets(tk, [], null, [], [], [], { ...base, presets: list }, thread).map(p => [p.id, p]));
  const all = by(null);
  assert.deepEqual([all.review.label, all.review.when], ['My review for DEMO-1', 'Any time.']);
  assert.equal(all.review.prompt, 'DEMO-1: T. Look at No repo has a branch for this ticket yet. and stop.');
  assert.equal(all['zz-notes'].prompt, 'DEMO-1: T. Write notes to C:\\hq. {{unknown}} stays.');
  assert.equal(all.prcomments.prompt, 'DEMO-1: T. Ignore the thread.');
  const one = by('Ana: Rename this').prcomments;
  assert.equal(one.label, 'Address one PR comment');
  assert.match(one.prompt, /^DEMO-1: T\. Read CLAUDE\.md.*The comment, up to the end of this prompt: Ana: Rename this$/);
});

test('presets: saving the built-in text unchanged keeps it built-in; the length limit survives a resave; every {{…}} must be known', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-presets-save-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const presets = createPresets({ dir, builtinDir: BUILTIN_PRESETS, httpError });
  const review = () => presets.list().find(p => p.id === 'review');
  const saved = presets.save('review', review().text.replace(/\n/g, '\r\n')).find(p => p.id === 'review');
  assert.equal(saved.edited, false);
  assert.equal(existsSync(join(dir, 'review.md')), false);

  presets.save('max', 'x'.repeat(8000) + '\n\n');
  assert.equal(readFileSync(join(dir, 'max.md'), 'utf8').length, 8001);
  presets.save('max', readFileSync(join(dir, 'max.md'), 'utf8'));
  assert.throws(() => presets.save('max', 'x'.repeat(8001)), /at most 8000 characters; this one has 8001/);

  assert.throws(() => presets.save('sp', 'Use {{ key }}, {{test-plan}} and {{key}}.'), /Unknown placeholders: \{\{ key \}\}, \{\{test-plan\}\}\. Known: key, /);
  assert.equal(existsSync(join(dir, 'sp.md')), false);
});

test('observer: the first look records nothing, later looks record what changed, a restart compares with the saved look', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-observer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logged = [];
  const world = { session: 'working', comments: 1, tracker: 'In Progress', codeHostUp: true };
  const sprint = { tickets: [{ key: 'DEMO-1', status: 'in progress' }, { key: 'DEMO-2', status: 'done' }] };
  const make = () => createObserver({
    events: { append: async ev => logged.push(ev) }, dir,
    sprints: () => [57], loadSprint: () => sprint,
    sessionsByKey: () => new Map([['1', [{ id: 's1', title: 'Fix the gateway', state: world.session, lastBuild: null }]], ['2', [{ id: 's2', title: 'old', state: 'waiting' }]]]),
    ticketRepos: async tk => [repo(`feature/${tk.key}`)],
    withRemotes: async () => [world.codeHostUp ? { status: { prs: [{ id: 5, url: 'https://git.example.com/pr/5', state: 'OPEN', comments: world.comments, changesRequested: [], approvals: [] }], builds: [] } } : null],
    ciState: () => null,
    trackerDrift: async () => ({ configured: true, name: 'Acme Tracker', drift: world.tracker
      ? { status: [{ key: 'DEMO-1', tracker: world.tracker }] }
      : { status: [], unavailable: [{ key: 'DEMO-1', error: 'Temporary outage' }] } }),
    fetchJob: () => null,
  });
  const obs = make();
  await obs.run({ remote: true });
  assert.deepEqual(logged, [], 'baseline');
  assert.ok(obs.remoteAt() > 0);

  world.tracker = null;
  await obs.run({ remote: true });
  assert.deepEqual(logged, [], 'a failed issue lookup is not a status change');
  Object.assign(world, { session: 'waiting', comments: 3, tracker: 'In Review' });
  await obs.run();
  assert.deepEqual(logged.map(e => e.kind), ['session.waiting'], 'a local look does not ask the code host or tracker');
  await obs.run({ remote: true });
  assert.deepEqual(logged.map(e => e.kind), ['session.waiting', 'pr.commented', 'ticket.status']);
  assert.equal(logged[2].text, 'Acme Tracker status: In Progress → In Review');

  world.codeHostUp = false;
  await obs.run({ remote: true });
  world.codeHostUp = true;
  await obs.run({ remote: true });
  assert.equal(logged.length, 3, 'the code host not answering is not a change');

  world.comments = 4;
  await make().run({ remote: true });
  assert.deepEqual(logged.slice(3).map(e => [e.kind, e.key]), [['pr.commented', 'DEMO-1']], 'after a restart: only what changed meanwhile');
  assert.ok(!logged.some(e => e.key === 'DEMO-2'), 'done tickets are not watched');
});

test('observer: a failed code host or CI request is not a change; the one that still answers is', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-observer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logged = [];
  const pr = comments => ({ prs: [{ id: 5, url: 'https://git.example.com/pr/5', state: 'OPEN', comments, changesRequested: [], approvals: [] }], builds: [{ state: 'SUCCESSFUL', url: 'https://ci.example.com/lint' }] });
  const build = state => ({ job: 'j', last: { state, url: 'https://ci.example.com/3/' } });
  const hostDown = { error: 'Acme Git 503' }, ciDown = { job: 'j', last: { error: 'Acme CI unreachable' } };
  let remote;
  const obs = createObserver({
    events: { append: async ev => logged.push(ev.kind) }, dir, sprints: () => [57],
    loadSprint: () => ({ tickets: [{ key: 'DEMO-1', status: 'in progress' }] }), sessionsByKey: () => new Map(),
    ticketRepos: async () => [repo('feature/DEMO-1')], withRemotes: async () => [remote], ciState: createRemote({}).ciState,
    trackerDrift: async () => ({ configured: false }), fetchJob: () => null,
  });
  const look = async (status, jenkins) => { logged.length = 0; remote = { status, jenkins }; await obs.run({ remote: true }); return [...logged]; };

  await look(hostDown, ciDown);
  assert.deepEqual(await look(pr(1), build('FAILURE')), [], 'the first answer after a failed first look is the baseline');
  assert.deepEqual(await look(hostDown, ciDown), []);
  assert.deepEqual(await look(pr(1), build('FAILURE')), [], 'both back, nothing changed');
  assert.deepEqual(await look(hostDown, build('SUCCESS')), ['ci.passed'], 'CI is still watched while the code host is down');
  assert.deepEqual(await look(pr(2), ciDown), ['pr.commented'], 'PRs are still watched while CI is down');
  assert.deepEqual(await look(pr(2), build('FAILURE')), ['ci.failed']);

  await look(pr(2));
  assert.deepEqual(await look({ ...pr(2), builds: [{ state: 'FAILED', url: 'x' }] }), ['ci.failed']);
  assert.deepEqual(await look({ ...pr(2), buildsError: 'Acme Git 503' }), [], 'some builds could not be read: not a result');
  assert.deepEqual(await look({ ...pr(2), builds: [{ state: 'FAILED', url: 'x' }] }), []);
});

test('timeline: logged events join the rows, a logged local build replaces the session summary of it', async t => {
  const hq = mkdtempSync(join(tmpdir(), 'hq-timeline-'));
  t.after(() => rmSync(hq, { recursive: true, force: true }));
  const log = [
    { at: '2026-12-02T10:00:00.000Z', kind: 'session.waiting', key: 'DEMO-1', ref: 's1', text: 'Claude is waiting for you: Fix' },
    { at: '2026-12-02T11:00:00.000Z', kind: 'local.build.failed', key: 'DEMO-1', ref: 's1', text: 'Local build failed in Fix' },
    { at: '2026-12-02T12:00:00.000Z', kind: 'hq.ticket.status', key: 'DEMO-1', text: 'Status → blocked' },
    { at: '2026-12-02T13:00:00.000Z', kind: 'pr.approved', key: 'DEMO-1', repo: 'api', text: 'api PR #5 approved (1)' },
  ];
  const session = { agent: 'claude', id: 's1', title: 'Fix', startedAt: '2026-12-02T09:00:00.000Z', lastAt: '2026-12-02T09:01:00.000Z', state: 'idle',
    tokens: { total: 0 }, lastBuild: { at: '2026-12-02T10:59:00.000Z', ok: false } };
  const views = createTicketViews({ hq, codeHost: () => host, ci: () => ci, ticketRepos: async () => [], withRemotes: async () => [],
    sessionsByKey: () => new Map([['1', [session]]]), events: { read: async ({ key }) => log.filter(e => e.key === key) } });
  const rows = await views.timeline({ key: 'DEMO-1' }, {});
  assert.deepEqual(rows.map(r => [r.kind, r.text]), [
    ['hq', 'Status → blocked'],
    ['build', 'Local build failed in Fix'],
    ['session', 'Claude is waiting for you: Fix'],
    ['session', 'Claude session started: Fix'],
  ], 'newest first; PR events come from the code host, not the log; no second row for the same build');
  assert.equal(timelineRow(log[1]).state, 'FAILURE');
  assert.equal(timelineRow({ kind: 'claude.run.done', text: 'x' }).kind, 'session');
  assert.equal(timelineRow({ kind: 'ci.passed', text: 'x' }), null);
  assert.equal(timelineRow({ kind: 'ticket.status', at: 'x', text: 'Jira status: A → B' }).kind, 'status');
});

test('ticket usage: sessions plus finished runs; budget levels', async () => {
  const sessions = [{ tokens: { input: 1, output: 2, cacheWrite: 3, cacheRead: 4, total: 10, usd: 3 } }, { tokens: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0, total: 1, usd: 1 } }];
  const runs = [{ costUsd: 4 }, { startedAt: '2026-12-02T10:00:00.000Z' }];
  assert.deepEqual(ticketUsage(sessions, runs), { input: 2, output: 2, cacheWrite: 3, cacheRead: 4, total: 11, usd: 8, runsUsd: 4, budgetUsd: 0, level: null },
    'a run still going has no cost yet');
  assert.equal(ticketUsage(sessions, runs, 10).level, 'near', 'exactly 80 %');
  assert.equal(ticketUsage(sessions, runs, 10.2).level, null);
  assert.equal(ticketUsage(sessions, runs, 8).level, 'near');
  assert.equal(ticketUsage(sessions, runs, 7.9).level, 'over');
  assert.equal(ticketUsage([]).usd, 0);

  const session = { id: 's1', state: 'idle', lastAt: '2026-12-02T09:00:00.000Z', tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 5, usd: 1 } };
  const sprint = { start: '2026-12-01', tickets: [{ key: 'DEMO-1', title: 'x' }] };
  const runsOf = key => (key === 'DEMO-1' ? [{ costUsd: 2, startedAt: '2026-12-01T00:30:00' }, { costUsd: 40, startedAt: '2026-11-30T23:00:00' },
    { costUsd: 50, startedAt: '2026-11-20T08:00:00.000Z' }] : []);
  const views = createTicketViews({ hq: tmpdir(), root: () => tmpdir(), sprints: () => [], codeHost: () => host, ci: () => ci, ticketRepos: async () => [], withRemotes: async () => [],
    ciState: () => null, scanAt: () => null, sessionsByKey: () => new Map([['1', [session]]]), runsOf, ticketBudget: () => 3.5, events: { read: async () => [] } });
  const board = await views.boardView(1, sprint);
  assert.deepEqual([board.tickets[0].usage.usd, board.tickets[0].usage.runsUsd, board.tickets[0].usage.level], [3, 2, 'near'], 'runs from before the sprint\'s first day are left out, as session days are');
  assert.equal((await views.ticketView(1, sprint, sprint.tickets[0])).usage.usd, 3);
});

test('board: why each ticket is stuck, from its facts and one read of the event log for the sprint', async () => {
  const reads = [];
  const log = [{ at: '2026-12-02T12:00:00.000Z', kind: 'hq.ticket.status', key: 'DEMO-1', text: 'Status → blocked' }];
  const sprint = { start: '2026-12-01', end: '2099-12-31', tickets: [{ key: 'DEMO-1', title: 'a', status: 'blocked' }, { key: 'DEMO-2', title: 'b', status: 'PR' }, { key: 'DEMO-3', title: 'c', status: 'done' }] };
  const repo = { name: 'api', state: { stage: 'pushed', lastCommit: { date: '2026-12-01T10:00:00.000Z' } } };
  const views = createTicketViews({ hq: tmpdir(), root: () => tmpdir(), sprints: () => [], codeHost: () => host, ci: () => ci,
    ticketRepos: async t => (t.key === 'DEMO-2' ? [repo] : []),
    withRemotes: async repos => repos.map(() => ({ status: { prs: [{ state: 'OPEN', approvals: [], changesRequested: [], comments: 0, created: '2026-12-01T10:00:00.000Z' }] } })),
    ciState: () => 'FAILED', scanAt: () => null, sessionsByKey: () => new Map(), events: { read: async q => { reads.push(q); return log; } } });
  const board = await views.boardView(1, sprint);
  assert.deepEqual(reads.map(q => [q.since, q.kinds.includes('ci.failed')]), [['2026-12-01', true]], 'one read for the whole board, from the sprint start');
  assert.deepEqual(board.tickets.map(t => t.risks.map(r => [r.reason, r.since])), [
    [['blocked', '2026-12-02T12:00:00.000Z']],
    [['ci', null], ['review', '2026-12-01T10:00:00.000Z']],
    [],
  ]);
});

test('links: branches, PRs, builds, deploy jobs, sessions and notes of one ticket; no outside calls when asked', async () => {
  const remote = createRemote({ codeHost: () => host, ci: () => ({ ...ci, repoJobsOf: repo => ({ deploy: `https://ci.example.com/${repo}/deploy/` }) }), httpError });
  let asked = 0;
  const links = createLinks({
    ticketRepos: async () => [repo('feature/DEMO-1'), { ...repo(null), name: 'web', path: 'C:\\code\\web' }],
    withRemotes: async (repos, full) => { asked++; return remote.withRemotes(repos, full); },
    sessionsByKey: () => new Map([['1', [{ id: 's1', title: '', firstPrompt: 'DEMO-1: fix it\nmore', state: 'waiting' }]]]),
    ci: () => ({ repoJobsOf: repo => (repo === 'api' ? { deploy: 'https://ci.example.com/api/deploy/' } : null) }),
    notesFor: async key => [{ id: 'n1', title: `About ${key}`, list: 'To-do', href: '#/notes/list/todo/n1' }],
    pagesFor: (n, key) => [{ id: '7', title: `Spec of ${key} in ${n}`, url: 'https://wiki.example.com/7' }],
  });
  const l = await links.linksOf({ n: 57 }, { key: 'DEMO-1', planPath: 'sprint-57/DEMO-1.md' }, { full: true });
  assert.deepEqual(l.repos, [{ name: 'api', branch: 'feature/DEMO-1', worktree: null, stage: 'pushed' }], 'only repos with a ticket branch');
  assert.deepEqual(l.prs, [{ repo: 'api', id: 5, state: 'OPEN', url: 'https://git.example.com/pr/5' }]);
  assert.deepEqual(l.builds.map(b => [b.repo, b.state]), [['api', 'FAILURE']]);
  assert.deepEqual(l.deploys, [{ repo: 'api', job: 'https://ci.example.com/api/deploy/' }]);
  assert.deepEqual(l.sessions, [{ id: 's1', title: 'DEMO-1: fix it', state: 'waiting' }]);
  assert.deepEqual([l.plan.path, l.notes[0].title], ['sprint-57/DEMO-1.md', 'About DEMO-1']);
  assert.deepEqual(l.pages.map(p => p.title), ['Spec of DEMO-1 in 57']);
  const local = await links.linksOf({ n: 57 }, { key: 'DEMO-1' }, { remote: false });
  assert.equal(asked, 1, 'remote: false asks no code host or CI');
  assert.deepEqual([local.prs, local.builds, local.repos.length], [[], [], 1]);
});

test('wiki pages: link, unlink, carry-over from an earlier sprint, and a list that cannot be read is never overwritten', async () => {
  const hq = mkdtempSync(join(tmpdir(), 'hq-wiki-'));
  try {
    for (const n of [55, 56, 57]) mkdirSync(join(hq, `sprint-${n}`));
    const file = n => join(hq, `sprint-${n}`, 'DEMO-1-pages.json');
    const saved = n => JSON.parse(readFileSync(file(n), 'utf8')).map(p => p.id);
    let configured = false;
    const wiki = { name: 'Acme Wiki', configured: () => configured, pageId: s => /^(?:https:\/\/wiki\.example\.com\/)?(\d+)$/.exec(String(s ?? ''))?.[1] ?? null,
      page: async id => ({ id, title: `Page ${id}`, url: `https://wiki.example.com/${id}`, version: 1, markdown: 'text' }), search: async q => [{ id: '9', title: q, url: 'https://wiki.example.com/9', space: 'Demo' }] };
    const views = createWikiViews({ hq, sprints: () => [57, 56, 55], wiki: () => wiki, httpError });
    const t = { key: 'DEMO-1' };

    await assert.rejects(views.link(57, t, '1'), { status: 409 }, 'not set up');
    assert.deepEqual(await views.search('spec'), { configured: false, name: 'Acme Wiki' });
    configured = true;
    await assert.rejects(views.link(57, t, 'spec'), { status: 400 });

    await views.link(55, t, '1');
    await views.link(55, t, '1');
    assert.deepEqual(saved(55), ['1'], 'linked once');
    assert.deepEqual(views.ticket(57, t), { configured: true, name: 'Acme Wiki', pages: [{ id: '1', title: 'Page 1', url: 'https://wiki.example.com/1' }] });
    assert.deepEqual(views.pagesOf(54, 'DEMO-1'), [], 'a later sprint does not count');
    await views.link(57, t, '2');
    assert.deepEqual([saved(57), saved(55), existsSync(file(56))], [['1', '2'], ['1'], false], 'written to the sprint it was linked in');

    assert.equal(views.unlink(57, t, '1').title, 'Page 1');
    assert.throws(() => views.unlink(57, t, '1'), { status: 409 });
    views.unlink(57, t, '2');
    assert.deepEqual(views.pagesOf(57, 'DEMO-1'), [], 'an empty list is not replaced by the earlier sprint');

    for (const broken of ['[{ "id": "1", <<<<<<<', '{}', '[{ "id": "1", "title": "x", "url": "javascript:alert(1)" }]',
      '[{ "id": "../../x", "title": "x", "url": "https://wiki.example.com/1" }]']) {
      writeFileSync(file(57), broken);
      await assert.rejects(views.link(57, t, '3'), e => e.status === 409 && e.message.includes('sprint-57/DEMO-1-pages.json'));
      assert.equal(readFileSync(file(57), 'utf8'), broken);
      assert.throws(() => views.ticket(57, t), { status: 409 });
      assert.deepEqual(views.knownPages(57, 'DEMO-1'), []);
    }

    assert.deepEqual((await views.search(' https://wiki.example.com/5 ')).results, [{ id: '5', title: 'Page 5', url: 'https://wiki.example.com/5', space: '' }]);
    assert.equal((await views.search('2026')).results[0].title, '2026', 'a number is a search word, not a page id');
    await assert.rejects(views.search('https://other.example.com/5'), { status: 400 });
    await assert.rejects(views.search('x'.repeat(501)), { status: 400 });
  } finally { rmSync(hq, { recursive: true, force: true }); }
});

test('wiki pages for a session: copies as Markdown, the older copy when the wiki fails, never an error', async () => {
  const hq = mkdtempSync(join(tmpdir(), 'hq-wiki-'));
  try {
    mkdirSync(join(hq, 'sprint-57'));
    const list = join(hq, 'sprint-57', 'DEMO-1-pages.json');
    writeFileSync(list, JSON.stringify(['1', '2'].map(id => ({ id, title: `Old title ${id}`, url: `https://wiki.example.com/${id}` }))));
    let configured = false, down = [];
    const wiki = { name: 'Acme Wiki', configured: () => configured, page: async id => {
      if (down.includes(id)) throw httpError(502, 'Acme Wiki 503');
      return { id, title: `Page ${id}`, url: `https://wiki.example.com/${id}`, version: 4, markdown: '| a | b |' };
    } };
    const views = createWikiViews({ hq, sprints: () => [57], wiki: () => wiki, httpError });
    const none = { files: [], failed: [] };
    assert.deepEqual(await views.copies(57, 'DEMO-1'), none, 'not set up');
    configured = true;
    assert.deepEqual(await views.copies(57, 'DEMO-2'), none, 'nothing linked');
    assert.equal(existsSync(join(hq, 'wiki-cache')), false);

    down = ['2'];
    assert.deepEqual(await views.copies(57, 'DEMO-1'), { files: [{ title: 'Page 1', file: 'wiki-cache/1.md' }], failed: [{ title: 'Old title 2', error: 'Acme Wiki 503', copy: false }] });
    const text = readFileSync(join(hq, 'wiki-cache', '1.md'), 'utf8');
    assert.match(text, /^Copy of the wiki page "Page 1", version 4: https:\/\/wiki\.example\.com\/1\n/);
    assert.match(text, /\n\| a \| b \|\n$/);

    down = ['1', '2'];
    const later = await views.copies(57, 'DEMO-1');
    assert.deepEqual(later.files, [{ title: 'Old title 1', file: 'wiki-cache/1.md' }], 'the older copy still counts');
    assert.deepEqual(later.failed.map(p => p.copy), [true, false]);
    assert.equal(readFileSync(join(hq, 'wiki-cache', '1.md'), 'utf8'), text);

    writeFileSync(list, '<<<<<<<');
    const broken = await views.copies(57, 'DEMO-1');
    assert.match(broken.failed[0].error, /DEMO-1-pages\.json/);
    assert.deepEqual(broken.files, []);
  } finally { rmSync(hq, { recursive: true, force: true }); }
});

test('wiki publish: creates once, then replaces that page, and never one that changed since the dialog', async () => {
  const hq = mkdtempSync(join(tmpdir(), 'hq-wiki-'));
  try {
    for (const n of [57, 58]) mkdirSync(join(hq, `sprint-${n}`));
    const list = n => join(hq, `sprint-${n}`, 'DEMO-1-pages.json');
    const saved = n => JSON.parse(readFileSync(list(n), 'utf8'));
    const store = new Map(), writes = [];
    let configured = false;
    const out = p => ({ id: p.id, title: p.title, url: `https://wiki.example.com/${p.id}`, version: p.version });
    const wiki = { name: 'Acme Wiki', configured: () => configured, pageId: s => (/^\d+$/.test(s) ? s : null),
      page: async id => { if (!store.has(id)) throw httpError(502, 'Acme Wiki 404'); return { ...out(store.get(id)), updated: null, markdown: store.get(id).markdown }; },
      createPage: async ({ space, parent, title, markdown }) => { writes.push(['create', space, parent]); const p = { id: String(10 + store.size), title, markdown, version: 1 }; store.set(p.id, p); return out(p); },
      updatePage: async (id, version, { title, markdown }) => { writes.push(['update', id, version]); const p = { id, title, markdown, version: version + 1 }; store.set(id, p); return out(p); } };
    const views = createWikiViews({ hq, sprints: () => [58, 57], wiki: () => wiki, defaults: () => ({ space: 'TEAM' }), httpError });
    const t = { key: 'DEMO-1' }, first = { kind: 'release', id: null, title: ' DEMO-1 release info ', markdown: '# One', space: 'TEAM', parent: '5' };

    assert.deepEqual(await views.publishTarget(57, t, 'release'), { configured: false, name: 'Acme Wiki' });
    await assert.rejects(views.publish(57, t, first), { status: 409 });
    configured = true;
    await assert.rejects(views.publishTarget(57, t, 'plan'), { status: 400 });
    assert.deepEqual(await views.publishTarget(57, t, 'release'), { configured: true, name: 'Acme Wiki', page: null, space: 'TEAM', parent: '' });
    for (const wrong of [{ title: ' ' }, { title: 'x'.repeat(256) }, { markdown: '' }, { markdown: undefined }, { space: '' }, { parent: 'some page' }, { kind: 'plan' }])
      await assert.rejects(views.publish(57, t, { ...first, ...wrong }), { status: 400 }, JSON.stringify(wrong));
    writeFileSync(list(57), '<<<<<<<');
    await assert.rejects(views.publish(57, t, first), { status: 409 }, 'a list that cannot be read stops it before the wiki is asked');
    assert.deepEqual(writes, []);
    writeFileSync(list(57), '[{ "id": "3", "title": "Spec", "url": "https://wiki.example.com/3" }]');

    const made = await views.publish(57, t, first);
    assert.deepEqual([made.created, made.title, writes], [true, 'DEMO-1 release info', [['create', 'TEAM', '5']]]);
    assert.deepEqual(saved(57)[1], { id: '10', title: 'DEMO-1 release info', url: 'https://wiki.example.com/10', kind: 'release', version: 1 });
    await assert.rejects(views.publish(57, t, first), { status: 409 }, 'a second dialog does not create a second page');
    assert.deepEqual((await views.copies(57, 'DEMO-1')).failed.map(p => p.title), ['Spec'], 'a session does not get what HQ published');

    let target = (await views.publishTarget(58, t, 'release')).page;
    assert.deepEqual([target.id, target.version, target.edited, 'markdown' in target], ['10', 1, false, false]);
    await views.publish(58, t, { kind: 'release', id: '10', version: 1, title: 'New title', markdown: '# Two' });
    assert.deepEqual([store.get('10').markdown, saved(58)[1].version, saved(57)[1].version], ['# Two', 2, 1], 'a carried-over ticket updates the same page');
    assert.equal((await views.publishTarget(57, t, 'release')).page.edited, false, 'published from a later sprint is not edited by somebody');

    store.get('10').version = 3;
    target = (await views.publishTarget(58, t, 'release')).page;
    assert.equal(target.edited, true);
    const count = writes.length;
    await assert.rejects(views.publish(58, t, { kind: 'release', id: '10', version: 2, title: 'x', markdown: 'x' }), { status: 409 });
    assert.equal(writes.length, count, 'the dialog showed an older version: nothing sent');
    await views.publish(58, t, { kind: 'release', id: '10', version: 3, title: 'x', markdown: '# Three' });
    assert.equal((await views.publishTarget(58, t, 'release')).page.edited, false);

    assert.equal((await views.publishTarget(58, t, 'tests')).page, null, 'the test plan is a page of its own');
    store.delete('10');
    await assert.rejects(views.publishTarget(58, t, 'release'), /unlink it on the Plan tab and publish again/);
    views.unlink(58, t, '10');
    assert.equal((await views.publishTarget(58, t, 'release')).page, null);
  } finally { rmSync(hq, { recursive: true, force: true }); }
});

test('prChanges: an open PR with its files, threads and ticket; what cannot be read is said, the rest is shown', async () => {
  const open = { id: 5, title: 'x', url: 'u', author: { name: 'Ana' }, source: 'feature/DEMO-1', destination: 'main', commit: 'abc' };
  const comments = [{ id: 1, thread: 1, author: 'Ana', text: 'Rename this', path: 'src/a.js', line: 3, side: 'new', reply: false, at: null },
    { id: 2, thread: 2, author: 'Ben', text: 'Nice', path: null, line: null, side: null, reply: false, at: null }];
  const asked = [], heads = [];
  const gitHost = { ...host, openPrs: async (ref, o) => { asked.push(o.fresh); return [open]; }, prComments: async (ref, id, o) => { asked.push(o.fresh); heads.push(o.commit); return comments; },
    prDiff: async (ref, id, o) => { asked.push(o.fresh); return 'diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -3 +3 @@\n-old\n+new\n'; } };
  const prs = createPrs({ hq: tmpdir(), root: () => 'C:\\code', gitWorkspace: () => '', codeHost: () => gitHost, httpError, reviews: { marks: () => null },
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const sprint = { tickets: [{ key: 'DEMO-12' }, { key: 'DEMO-1' }] }, status = n => e => e.status === n;

  const d = await prs.prChanges(sprint, 'api', '5');
  assert.deepEqual([d.name, d.pr, d.ticket, d.reviewed, d.problems], ['Acme Git', open, 'DEMO-1', false, []]);
  assert.deepEqual(asked.splice(0), [false, true, true, true], 'the first time: all of it now');
  assert.deepEqual(d.files.map(f => [f.path, f.group, f.lines, f.read, f.threads.map(t => t.line)]), [['src/a.js', 0, undefined, undefined, [3]]], 'no lines in the list, no marks when they are off');
  assert.deepEqual([d.scope, d.tree, 'round' in d, d.review], ['all', 'abc', false, null]);
  const one = await prs.prFile('api', 5, { path: 'src/a.js' });
  assert.deepEqual([one.tree, one.whole, one.file.lines.map(l => l.text)], ['abc', false, ['@@ -3 +3 @@', 'old', 'new']]);
  await assert.rejects(prs.prFile('api', 5, { path: 'src/b.js' }), status(404));
  await assert.rejects(prs.prChanges(sprint, 'api', 5, { scope: 'local' }), status(400));
  asked.length = 0;
  assert.deepEqual(d.general.map(t => t.id), [2]);
  await prs.prChanges(sprint, 'api', 5);
  assert.deepEqual(asked.splice(0), [false, false, false], 'the same commit: from the cache');
  open.commit = 'def';
  await prs.prChanges(sprint, 'api', 5);
  assert.deepEqual([asked.splice(0), heads.at(-1)], [[false, true, true, true], 'def'], 'a new commit: the cached diff is of the old one');
  await prs.prChanges(sprint, 'api', 5, { fresh: true });
  assert.deepEqual(asked.splice(0), [true, true, true]);
  assert.equal((await prs.prChanges({ tickets: [{ key: 'DEMO-12' }] }, 'api', 5)).ticket, null);

  await assert.rejects(prs.prChanges(sprint, 'api', 6), e => e.status === 409 && /not open any more/.test(e.message));
  await assert.rejects(prs.prChanges(sprint, 'other', 5), status(400));
  await assert.rejects(prs.prChanges(sprint, 'api', 'x'), status(400));

  await assert.rejects(prs.prInsights('api', 5), status(409), 'a code host without reports');
  gitHost.insights = async (ref, commit) => [{ title: `Gate of ${commit}` }];
  assert.deepEqual(await prs.prInsights('api', 5), { commit: 'def', reports: [{ title: 'Gate of def' }] });

  gitHost.prDiff = async () => { throw new Error('The diff is too large'); };
  const noDiff = await prs.prChanges(sprint, 'api', 5);
  assert.deepEqual([noDiff.hasDiff, noDiff.files, noDiff.general.map(t => t.id), noDiff.problems], [false, [], [1, 2], ['Could not read the diff: The diff is too large']]);
  await assert.rejects(prs.prFile('api', 5, { path: 'src/a.js' }), status(502));
  asked.length = 0;
  await prs.prChanges(sprint, 'api', 5);
  assert.ok(asked.includes(true), 'after a failure the cache is not shown as if it were new');
  gitHost.openPrs = async (ref, { fresh }) => (fresh ? [open] : []);
  assert.equal((await prs.prChanges(sprint, 'api', 5)).pr, open, 'a PR the cached list does not have yet');
  gitHost.openPrs = async () => { throw new Error('Acme Git 503'); };
  await assert.rejects(prs.prChanges(sprint, 'api', 5), e => e.status === 502 && /503/.test(e.message));
});

test('replyTo: answers one comment; refuses what it cannot post, and passes on why the code host did not', async () => {
  const sent = [];
  let up = true, refuse = null;
  const gitHost = { ...host, configured: () => up, replyComment: async (...args) => { if (refuse) throw refuse; sent.push(args); } };
  const prs = createPrs({ hq: tmpdir(), root: () => 'C:\\code', gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const status = n => e => e.status === n;

  assert.deepEqual(await prs.replyTo('api', 5, { comment: 7, text: ' Done.\n\nSee MAX ' }), { ok: true });
  assert.deepEqual(sent, [[{ owner: 'acme', name: 'api' }, 5, 7, 'Done.\n\nSee MAX']]);
  for (const b of [{ comment: 7, text: ' \n' }, { comment: 7 }, { text: 'x' }, { comment: 1.5, text: 'x' }, { comment: 'x', text: 'x' }]) await assert.rejects(prs.replyTo('api', 5, b), status(400));
  await assert.rejects(prs.replyTo('other', 5, { comment: 7, text: 'x' }), status(400));
  await assert.rejects(prs.replyTo('api', 'x', { comment: 7, text: 'x' }), status(400));
  refuse = new Error('Acme Git 404: comment not found');
  await assert.rejects(prs.replyTo('api', 5, { comment: 7, text: 'x' }), e => e.status === 502 && /comment not found/.test(e.message));
  up = false;
  await assert.rejects(prs.replyTo('api', 5, { comment: 7, text: 'x' }), status(409));
  assert.equal(sent.length, 1);
});

test('threadText: one whole thread, asked now and short enough for a prompt; gone when it is resolved', async () => {
  const c = (id, thread, text, more = {}) => ({ id, thread, author: 'Ana', text, path: 'src/a.js', line: 3, side: 'new', reply: id !== thread, at: null, ...more });
  let comments = [c(1, 1, 'Rename this'), c(2, 2, 'Why remove it?', { side: 'old' }), c(3, 1, 'To what?', { author: 'Ben' }), c(4, 4, 'Nice', { path: null, line: null, side: null })];
  const asked = [];
  let up = true;
  const gitHost = { ...host, configured: () => up, openPrs: async () => [{ id: 5, url: 'https://git.example.com/pr/5' }], prComments: async (ref, id, o) => { asked.push(o?.fresh); return comments; } };
  const prs = createPrs({ hq: tmpdir(), root: () => 'C:\\code', gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/acme/api.git' } }]]) }) });
  const status = n => e => e.status === n;

  assert.equal(await prs.threadText('api', '5', '1'), 'api PR #5 (https://git.example.com/pr/5), src/a.js line 3. Ana: Rename this || (reply) Ben: To what?');
  assert.equal(await prs.threadText('api', '5', '3'), await prs.threadText('api', '5', '1'), 'any comment of the thread');
  assert.deepEqual((({ pr, text, ...r }) => ({ pr: pr.id, ...r }))(await prs.reviewThread('api', '5', '3')), { pr: 5, id: 1, path: 'src/a.js', line: 3 });
  assert.match(await prs.threadText('api', '5', '2'), /src\/a\.js line 3 of the file before the change\. Ana: Why remove it\?$/);
  assert.match(await prs.threadText('api', '5', '4'), /pr\/5\)\. Ana: Nice$/);
  comments.push(c(6, 6, 'Moved', { outdated: true }));
  assert.match(await prs.threadText('api', '5', '6'), /line 3 in an older version of the pull request, so find the place it means\. Ana: Moved$/);
  assert.ok(asked.every(fresh => fresh === true));

  comments = [c(1, 1, 'x'.repeat(9000)), ...Array.from({ length: 50 }, (_, i) => c(i + 2, 1, 'y'.repeat(900)))];
  const long = await prs.threadText('api', '5', '1');
  assert.ok(long.length < 5200 && /x… \|\| \(46 older replies left out\) \|\| \(reply\) Ana: y{400}… \|\|/.test(long), `${long.length}`);
  comments.push(c(60, 1, 'Agreed: only rename it'));
  assert.match(await prs.threadText('api', '5', '1'), /Agreed: only rename it$/, 'the newest reply is always there');

  await assert.rejects(prs.threadText('api', '5', '99'), e => e.status === 409 && /resolved or deleted/.test(e.message));
  await assert.rejects(prs.threadText('api', '6', '1'), e => e.status === 409 && /not open any more/.test(e.message));
  await assert.rejects(prs.threadText('api;x', '5', '1'), status(400));
  up = false;
  await assert.rejects(prs.threadText('api', '5', '1'), status(409));
});

test('openThreads: every open thread with its link and an id that does not depend on its text; nothing is written to the code host', async () => {
  const c = (id, thread, text, more = {}) => ({ id, thread, author: 'Ana', text, path: 'src/a.js', line: 3, side: 'new', outdated: false, reply: id !== thread, at: null, url: `https://git.example.com/pr/5#${id}`, ...more });
  const gitHost = { ...host, openPrs: async () => [{ id: 5, url: 'https://git.example.com/pr/5', source: 'feature/DEMO-1' }], prComments: async () => [c(1, 1, 'Rename'), c(2, 2, 'Why?', { url: null }), c(3, 1, 'To what?'), c(8, 7, 'the first one was deleted')] };
  const prs = createPrs({ hq: tmpdir(), root: () => 'C:\\code', gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    scans: async () => ({ known: [{ path: 'C:\\code\\api' }], map: new Map([['c:/code/api', { scan: { origin: 'https://git.example.com/Acme/api.git' } }]]) }) });
  const d = await prs.openThreads({ tickets: [{ key: 'DEMO-1' }] }, 'api', '5');
  assert.deepEqual([d.name, d.key], ['Acme Git', 'DEMO-1']);
  assert.deepEqual(d.threads.map(t => [t.id, t.url, t.comments.map(x => x.id)]), [['acme git/acme/api/5/1', 'https://git.example.com/pr/5#1', [1, 3]],
    ['acme git/acme/api/5/2', 'https://git.example.com/pr/5', [2]], ['acme git/acme/api/5/7', 'https://git.example.com/pr/5#8', [8]]]);
  gitHost.prComments = async () => { throw new Error('Acme Git 503'); };
  await assert.rejects(prs.openThreads({ tickets: [] }, 'api', 5), e => e.status === 502 && /503/.test(e.message));
});

test('resolved threads and the target branch: what a review reminder is checked against, read from origin as of the last fetch', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-tree-')), repo = join(root, 'api');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  mkdirSync(join(repo, '.github'), { recursive: true });
  mkdirSync(join(repo, 'src', 'orders'), { recursive: true });
  writeFileSync(join(repo, '.github', 'CODEOWNERS'), 'src/orders/ @orders-team\n');
  writeFileSync(join(repo, 'src', 'orders', 'OrderList.js'), 'x\n');
  run('init', '-q'); run('add', '.'); run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x'); run('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  const asked = [];
  const gitHost = { ...host, openPrs: async () => [{ id: 5, url: 'https://git.example.com/pr/5', source: 'feature/DEMO-1', destination: 'develop' }],
    prComments: async (ref, id, o) => { asked.push(o.resolved); return [{ id: 7, thread: 7, author: 'Ana', text: 'Add id as a second sort key', path: 'src/orders/OrderList.js', line: 3, side: 'new', outdated: false, reply: false, at: null, url: 'https://git.example.com/pr/5#7' }]; } };
  const prs = createPrs({ hq: tmpdir(), root: () => root, gitWorkspace: () => '', codeHost: () => gitHost, httpError,
    scans: async () => ({ known: [{ path: repo }], map: new Map([[normPath(repo), { scan: { origin: 'https://git.example.com/Acme/api.git' } }]]) }) });
  const d = await prs.openThreads({ tickets: [] }, 'api', '5', { resolved: true });
  assert.deepEqual([asked, d.to, d.threads.map(x => x.id)], [[true], 'develop', ['acme git/acme/api/5/7']]);
  const { tree, rules } = await prs.treeAt('api', 'develop');
  assert.deepEqual([tree, rules.map(r => [r.pattern, r.owners])], [['.github/CODEOWNERS', 'src/orders/OrderList.js'], [['src/orders/', ['@orders-team']]]]);
  await assert.rejects(prs.treeAt('other', 'develop'), e => e.status === 400);
  await assert.rejects(prs.treeAt('api', 'gone'));
});

test('work log service: the day from sessions, what is logged taken off, other tickets named; an entry sent twice is posted once', async () => {
  const day = new Date(Date.now() - 864e5).toLocaleDateString('sv-SE');
  const minute = hhmm => Date.parse(`${day}T${hhmm}:00`) / 60_000;
  const busy = (title, a, b) => { const m = Array.from({ length: minute(b) - minute(a) + 1 }, (_, i) => minute(a) + i); return { title, files: [], minutes: new Set(m), prompts: new Set(m) }; };
  const entries = [{ key: 'DEMO-1', started: new Date(`${day}T08:00:00`).toISOString(), seconds: 3600 }];
  let tracker = null, failFor = null;
  const sprint = { tickets: [{ key: 'DEMO-1', title: 'Export', plan: { title: 'Export invoices' } }] };
  const w = createWorklog({ hq: 'C:\\hq', ticketRepos: async () => [], httpError, trackerConfigured: () => !!tracker, tracker: () => tracker,
    trackerName: () => tracker?.name ?? 'the issue tracker', sessionsSince: async () => [busy('DEMO-1: export', '09:00', '10:59'), busy('DEMO-77: support', '13:00', '13:59')] });

  assert.deepEqual(await w.draft(sprint, day), { configured: false, supported: false, name: 'the issue tracker', day });
  await assert.rejects(w.log(sprint.tickets[0], {}), e => e.status === 409);
  tracker = { name: 'Acme Issues', capabilities: {}, browseUrl: k => `https://issues.example.com/${k}` };
  assert.equal((await w.draft(sprint, day)).supported, false);
  Object.assign(tracker, { capabilities: { worklog: true },
    worklogs: async (key, from, to) => { if (key === failFor) throw new Error('Acme 404'); return entries.filter(e => e.key === key && e.started >= from && e.started < to); },
    addWorklog: async (key, e) => { entries.push({ key, ...e }); } });

  const d = await w.draft(sprint, day);
  assert.deepEqual(d.rows.map(r => [r.key, r.title, r.from, r.seconds, r.logged, r.error]),
    [['DEMO-1', 'Export invoices', new Date(`${day}T10:00:00`).toISOString(), 3600, 3600, null]], 'two hours worked, one logged: the second hour');
  assert.deepEqual([d.small, d.offBoard], [[], [{ key: 'DEMO-77', seconds: 3600 }]]);
  failFor = 'DEMO-1';
  assert.deepEqual((await w.draft(sprint, day)).rows.map(r => [r.seconds, r.error]), [[7200, 'Acme 404']]);
  failFor = null;

  const row = { started: d.rows[0].from, seconds: 3600, comment: '- Add the CSV writer', logged: 3600 };
  assert.deepEqual(await w.log(sprint.tickets[0], row), { ok: true, day, seconds: 3600, url: 'https://issues.example.com/DEMO-1' });
  assert.equal((await w.log(sprint.tickets[0], row)).already, true, 'sent again after it got there: not posted twice');
  await assert.rejects(w.log(sprint.tickets[0], { ...row, seconds: 4500 }), e => e.status === 409 && /changed since the dialog opened/.test(e.message),
    'the hours were changed after it got there: refused, not posted twice');
  assert.equal(entries.length, 2);
  const manual = { key: 'DEMO-1', started: new Date(`${day}T12:00:00`).toISOString(), seconds: 3600 };
  entries.push(manual);
  assert.equal((await w.log(sprint.tickets[0], { ...row, started: manual.started, logged: 10800 })).already, undefined,
    'an entry of yours with the same start and length that the dialog already counted is not this row');
  assert.equal(entries.length, 4);
  for (const bad of [{ ...row, started: new Date(Date.now() + 6e5).toISOString() }, { ...row, started: 'soon' }, { ...row, seconds: 30 }, { ...row, seconds: 1.5 * 3600 + 0.5 }, { ...row, comment: 'x'.repeat(2001) }, { ...row, logged: -1 }])
    await assert.rejects(w.log(sprint.tickets[0], bad), e => e.status === 400);
  assert.equal(entries.length, 4);
});

test('work log service: a commit on two stacked ticket branches counts for the lower one only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-stack-'));
  const day = new Date(Date.now() - 864e5).toLocaleDateString('sv-SE');
  const env = at => ({ ...process.env, GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com', GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  const g = (at, ...args) => execFileSync('git', ['-C', dir, ...args], { env: env(at), stdio: 'pipe' });
  try {
    g('2026-01-01T09:00:00', 'init', '-q', '-b', 'main');
    g('2026-01-01T09:00:00', 'config', 'user.email', 'ada@example.com');
    g('2026-01-01T09:00:00', 'commit', '-q', '--allow-empty', '-m', 'base');
    g('2026-01-01T09:00:00', 'checkout', '-q', '-b', 'feature/DEMO-1');
    g(`${day}T10:00:00`, 'commit', '-q', '--allow-empty', '-m', 'DEMO-1 work');
    g(`${day}T10:00:00`, 'checkout', '-q', '-b', 'feature/DEMO-2');
    g(`${day}T14:00:00`, 'commit', '-q', '--allow-empty', '-m', 'DEMO-2 work');
    const branch = { 'DEMO-1': ['feature/DEMO-1', 1], 'DEMO-2': ['feature/DEMO-2', 2] };
    const w = createWorklog({ hq: 'C:\\hq', httpError, trackerConfigured: () => true, trackerName: () => 'Acme Issues', sessionsSince: async () => [],
      tracker: () => ({ name: 'Acme Issues', capabilities: { worklog: true }, worklogs: async () => [] }),
      ticketRepos: async t => [{ path: dir, state: { ref: branch[t.key][0], baseRef: 'main', stage: 'pushed', ahead: branch[t.key][1], lastCommit: { date: new Date().toISOString() } } }] });
    const d = await w.draft({ tickets: [{ key: 'DEMO-2', title: 'b' }, { key: 'DEMO-1', title: 'a' }] }, day);
    assert.deepEqual(d.rows.map(r => [r.key, r.seconds / 60, r.summary]), [['DEMO-1', 30, '- DEMO-1 work'], ['DEMO-2', 30, '- DEMO-2 work']]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('addTicketPlan: a scope change of the sprint, or a row on the Kanban board', () => {
  const ctx = { hq: 'C:\\hq', today: '2026-12-14', tracker: 'Jira' };
  const sprint = { n: 57, tickets: [] };
  const scrum = addTicketPlan(sprint, { keys: 'DEMO-7' }, ctx).prompt;
  assert.match(scrum, /add to Sprint 57 \(scope change, 2026-12-14\)/);
  assert.match(scrum, /Only write files inside sprint-57\//);
  setInstance({ projectKey: 'DEMO', method: 'kanban' });
  try {
    const kanban = addTicketPlan({ n: 1, tickets: [] }, { keys: 'DEMO-7' }, ctx).prompt;
    assert.match(kanban, /DEMO-7: add to the board\./);
    assert.match(kanban, /add the row to board\/README\.md\. Change no other row/);
    assert.match(kanban, /Only write files inside board\//);
    assert.doesNotMatch(kanban, /sprint-1|scope change|Sprint impact/);
  } finally { setInstance({ projectKey: 'DEMO' }); }
});

test('board: a done ticket stays while its README row, a move to done or its plan changed lately; nothing hides when the log cannot be read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-board-'));
  const old = '2020-01-01T09:00:00';
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com', GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old };
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { env, stdio: 'pipe' });
  const readme = join(dir, 'board', 'README.md');
  const board = (...statuses) => ['| Ticket | Status |', '|---|---|', ...statuses.map((s, i) => `| DEMO-${i + 1} | ${s} |`), ''].join('\n');
  const tickets = [1, 2, 3, 4].map(i => ({ key: `DEMO-${i}`, status: 'done', md: i === 1 ? '# a' : null, planPath: `board/DEMO-${i}.md` }));
  const sprint = { n: 1, tickets };
  const log = [{ key: 'DEMO-4', kind: 'hq.ticket.status', text: 'Status → done' }];
  setInstance({ projectKey: 'DEMO', method: 'kanban', keepDoneDays: 14 });
  try {
    mkdirSync(join(dir, 'board'));
    writeFileSync(readme, board('done', 'done', 'PR', 'done'));
    writeFileSync(join(dir, 'board', 'DEMO-1.md'), '# a');
    utimesSync(join(dir, 'board', 'DEMO-1.md'), new Date(old), new Date(old));
    g('init', '-q', '-b', 'main');
    g('add', '.');
    g('commit', '-q', '-m', 'board');
    writeFileSync(readme, board('done', 'done', 'done', 'done'));
    const views = createBoard({ hq: dir, events: { read: async () => log }, httpError });
    assert.deepEqual((await views.staleDone(sprint)).map(t => t.key), ['DEMO-1', 'DEMO-2'], 'DEMO-3 was set to done by hand just now, DEMO-4 through HQ');
    const unreadable = createBoard({ hq: dir, events: { read: async () => { throw new Error('locked'); } }, httpError });
    assert.deepEqual(await unreadable.staleDone(sprint), []);
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    assert.deepEqual(await views.staleDone(sprint), [], 'without git history, a README changed lately keeps them all');
    utimesSync(readme, new Date(old), new Date(old));
    assert.deepEqual((await views.staleDone(sprint)).map(t => t.key), ['DEMO-1', 'DEMO-2', 'DEMO-3']);
  } finally {
    setInstance({ projectKey: 'DEMO' });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('board tidy: when the README cannot be written, the archive is left as it was', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-tidy-'));
  const old = new Date('2020-01-01T09:00:00');
  const readme = join(dir, 'board', 'README.md'), archive = join(dir, 'board', 'done-2026-12.md');
  const text = '| Ticket | Status |\n|---|---|\n| DEMO-1 | done |\n';
  const sprint = { n: 1, readme: text, tickets: [{ key: 'DEMO-1', status: 'done', md: null, planPath: 'board/DEMO-1.md' }] };
  setInstance({ projectKey: 'DEMO', method: 'kanban', keepDoneDays: 14 });
  try {
    mkdirSync(join(dir, 'board'));
    writeFileSync(readme, text);
    utimesSync(readme, old, old);
    chmodSync(readme, 0o444);
    const views = createBoard({ hq: dir, events: { read: async () => [] }, httpError });
    await assert.rejects(views.tidy(1, sprint, ['DEMO-1'], '2026-12-14'));
    assert.ok(!existsSync(archive), 'a new archive is removed again');
    writeFileSync(archive, '# old\n');
    await assert.rejects(views.tidy(1, sprint, ['DEMO-1'], '2026-12-14'));
    assert.equal(readFileSync(archive, 'utf8'), '# old\n');
  } finally {
    setInstance({ projectKey: 'DEMO' });
    chmodSync(readme, 0o666);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('board: a board without a start date reads a year of the event log', async () => {
  const reads = [];
  const views = createTicketViews({ hq: tmpdir(), root: () => tmpdir(), sprints: () => [], codeHost: () => host, ci: () => ci, ticketRepos: async () => [], withRemotes: async () => [],
    ciState: () => null, scanAt: () => null, sessionsByKey: () => new Map(), events: { read: async q => { reads.push(q); return []; } } });
  await views.boardView(1, { tickets: [] });
  const days = (Date.now() - Date.parse(reads[0].since)) / 864e5;
  assert.ok(Math.abs(days - BOARD_EVENT_DAYS) < 1, reads[0].since);
});
