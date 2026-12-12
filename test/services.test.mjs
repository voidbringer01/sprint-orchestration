// Services against fake ports: no vendor, no network, no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemote } from '../lib/services/remote.mjs';
import { createTrackerViews } from '../lib/services/tracker.mjs';
import { sessionPresets } from '../lib/prompts.mjs';
import { createObserver } from '../lib/services/observer.mjs';
import { createTicketViews, timelineRow } from '../lib/services/ticket.mjs';
import { createPolls } from '../lib/services/polls.mjs';
import { createPrs } from '../lib/services/prs.mjs';
import { createLinks } from '../lib/services/links.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });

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
  assert.deepEqual((await remote.ciDetail(repos[0])).failure.stages, ['test']);

  await assert.rejects(remote.runCiJob(repos[0], 'deploy'), e => e.status === 409 && /no origin base branch/.test(e.message));
  assert.deepEqual(await remote.runCiJob(repo('feature/DEMO-1', { baseRef: 'origin/main' }), 'deploy'), { queued: 'q/1', repo: 'api', branch: 'main' });
  assert.deepEqual(runs.at(-1), ['api', 'deploy', 'main']);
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
  const prs = createPrs({ hq: dir, root: () => dir, gitWorkspace: () => '', codeHost: () => gitHost, ci: () => build, which: async () => null, httpError,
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
  const t = { key: 'DEMO-1', title: 'T', planPath: 'sprint-1/DEMO-1.md', releasePath: 'sprint-1/DEMO-1-release.md', testPlanPath: 'sprint-1/DEMO-1-test-plan.md', plan: null };
  const ctx = { hq: 'C:\\hq', worktreeRoot: 'C:\\code\\_worktrees', tracker: null, ci: 'Acme CI', today: '2026-12-11' };
  const presets = Object.fromEntries(sessionPresets(t, [], null, ['Acme CI api #3 failed'], [], ctx).map(p => [p.id, p]));
  assert.match(presets.fixbuild.prompt, /Acme CI fails on this ticket's branches\. Acme CI api #3 failed\./);
  assert.equal(presets.refresh.label, 'Refresh plan from the issue tracker');
  assert.match(presets.release.prompt, /with the issue tracker MCP tools/);
  assert.doesNotMatch(Object.values(presets).map(p => p.prompt).join(' '), /Jenkins|Bitbucket|Jira/);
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
    trackerDrift: async () => ({ configured: true, name: 'Acme Tracker', drift: { status: [{ key: 'DEMO-1', tracker: world.tracker }] } }),
    fetchJob: () => null,
  });
  const obs = make();
  await obs.run({ remote: true });
  assert.deepEqual(logged, [], 'baseline');
  assert.ok(obs.remoteAt() > 0);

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
  const session = { id: 's1', title: 'Fix', startedAt: '2026-12-02T09:00:00.000Z', lastAt: '2026-12-02T09:01:00.000Z', state: 'idle',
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
  assert.equal(timelineRow({ kind: 'ci.passed', text: 'x' }), null);
  assert.equal(timelineRow({ kind: 'ticket.status', at: 'x', text: 'Jira status: A → B' }).kind, 'status');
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
  });
  const l = await links.linksOf({}, { key: 'DEMO-1', planPath: 'sprint-57/DEMO-1.md' }, { full: true });
  assert.deepEqual(l.repos, [{ name: 'api', branch: 'feature/DEMO-1', worktree: null, stage: 'pushed' }], 'only repos with a ticket branch');
  assert.deepEqual(l.prs, [{ repo: 'api', id: 5, state: 'OPEN', url: 'https://git.example.com/pr/5' }]);
  assert.deepEqual(l.builds.map(b => [b.repo, b.state]), [['api', 'FAILURE']]);
  assert.deepEqual(l.deploys, [{ repo: 'api', job: 'https://ci.example.com/api/deploy/' }]);
  assert.deepEqual(l.sessions, [{ id: 's1', title: 'DEMO-1: fix it', state: 'waiting' }]);
  assert.deepEqual([l.plan.path, l.notes[0].title], ['sprint-57/DEMO-1.md', 'About DEMO-1']);
  const local = await links.linksOf({}, { key: 'DEMO-1' }, { remote: false });
  assert.equal(asked, 1, 'remote: false asks no code host or CI');
  assert.deepEqual([local.prs, local.builds, local.repos.length], [[], [], 1]);
});
