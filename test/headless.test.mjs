// Headless runs against the demo's fake CLI behind a real .cmd in a folder with a space, as npm installs claude on Windows.
import { execFileSync } from 'node:child_process';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repairTree } from '../lib/git.mjs';
import { createHeadless } from '../lib/services/headless.mjs';
import { describePrompt, guidePrompt, reviewPrompt, standupPrompt, suggestPrompt, triagePrompt } from '../lib/prompts.mjs';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const t = { key: 'DEMO-1', title: 'Export', plan: null };
const FAKE = fileURLToPath(new URL('../scripts/demo/fake-claude.mjs', import.meta.url));

let root, cli;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'hq headless '));
  cli = join(root, 'claude.cmd');
  writeFileSync(cli, `@set "HQ_FAKE_CLAUDE_DIR=${root}"\r\n@"${process.execPath}" "${FAKE}" %*\r\n`);
  mkdirSync(join(root, 'worktree'));
});
after(() => rmSync(root, { recursive: true, force: true }));
const seen = () => JSON.parse(readFileSync(join(root, 'calls.jsonl'), 'utf8').trim().split('\n').at(-1));

const agentsHere = () => [{ id: 'claude', name: 'Claude Code', enabled: true, ready: true, cli },
  { id: 'codex', name: 'Codex', enabled: true, ready: true, cli: process.execPath, demo: join(root, 'codex.mjs') },
  { id: 'copilot', name: 'GitHub Copilot CLI', enabled: true, ready: true, cli: process.execPath, demo: join(root, 'copilot.mjs') }];
let dirs = 0;
function setup(over = {}) {
  const dir = join(root, `runs-${++dirs}`), log = [], waiting = [], asked = [];
  const state = { branch: 'feature/DEMO-1', baseRef: 'origin/develop', stage: 'pushed', worktree: join(root, 'worktree'), localSha: 'old', dirty: 9 };
  const now = { localSha: 'abc123', dirty: 0, behind: 0, unpushed: 0 }, commits = ['abc1'];
  const repos = [{ name: 'api', path: 'C:\\code\\api-service', state }, { name: 'web', path: 'C:\\code\\web', state: { ...state, worktree: null } }, { name: 'lib', path: 'C:\\code\\lib', state: {} }];
  const pr = { id: 7, url: 'https://git.example.com/pr/7', source: 'feature/DEMO-1', commit: 'abc1' };
  const threads = { 1: { pr, id: 1, path: 'src/a.js', line: 12, text: 'Ana: Rename this' }, 2: { pr, id: 2, path: null, line: null, text: 'Ana: Split it?' } };
  const build = { job: 'api', last: { sha: now.localSha, number: 42, state: 'FAILURE', url: 'https://ci.example.com/42/' }, failure: { stages: ['Test'], tests: [], errors: ['ERROR boom'], tail: 'the end' } };
  const on = { runs: true };
  const runs = createHeadless({ dir, runsOn: () => on.runs, requireAgent: async id => agentsHere().find(a => a.id === id) ?? Promise.reject(httpError(400, 'Unknown agent.')),
    agentOptions: async () => ({ agents: agentsHere(), preferred: 'claude' }), limits: () => ({ runUsd: 0.5, dayUsd: 5 }),
    ticketRepos: async () => repos, ciDetail: async () => build, ci: () => ({ name: 'Acme CI', isFailed: s => s === 'FAILURE' }),
    reviewThread: async (repo, id, comment) => { if (!threads[comment]) throw httpError(409, 'That comment is resolved'); asked.push([repo, id]); return threads[comment]; },
    diffOf: async () => ({ committed: { files: [{ add: '1', del: '0', file: 'src/a.js' }], patch: '+const a = 1;' } }),
    worktreeNow: async () => now, hasCommit: async (path, commit) => commits.includes(commit),
    events: { append: async e => { log.push(e); waiting.shift()?.(); } }, changed: () => {}, httpError, ...over });
  const start = (prompt, b = {}) => runs.start(t, { agent: 'claude', kind: 'triage', repo: 0, url: build.last?.url, prompt, ...b });
  const finished = async prompt => { const done = new Promise(r => waiting.push(r)); await start(prompt); await done; return runs.list('DEMO-1')[0]; };
  return { dir, runs, repos, now, commits, build, pr, asked, log, on, start, finished };
}
test('write runs recheck approval, budgets, session and worktree, then leave a reviewable diff', async () => {
  const ticket = { ...t, plan: { status: 'planned' } };
  let busy = false, writeRunUsd = 0;
  const { runs, now, repos } = setup({ conflict: () => busy, implementPreset: () => 'Use the plan',
    limits: () => ({ writeRunUsd, dayUsd: 2, runUsd: 0.5 }) });
  const cwd = repos[0].state.worktree = mkdtempSync(join(root, 'write-'));
  const git = (...args) => execFileSync('git', args, { cwd }).toString().trim();
  git('init', '-q', '-b', repos[0].state.branch);
  git('-c', 'user.name=Demo', '-c', 'user.email=test@localhost', 'commit', '-q', '--allow-empty', '-m', 'base');
  now.checkedBranch = repos[0].state.branch;
  now.localSha = git('rev-parse', 'HEAD');
  const q = { kind: 'implement', repo: 0 };
  await refused(runs.draft(ticket, q), 409, /Approve/);
  ticket.plan.status = 'in progress';
  const preview = await runs.draft(ticket, q);
  assert.match(preview.blocked, /write run limit/);
  assert.equal(preview.minutes, 20);
  assert.deepEqual(preview.agents.map(a => a.id), ['claude']);
  assert.match(preview.prompt, /Use the plan[\s\S]*uncommitted/);
  const start = (agent = 'claude') => runs.start(ticket, { ...q, ...preview, runUsd: undefined, agent });
  await refused(start(), 409, /write run limit/);
  writeRunUsd = 0.8;
  await refused(start('codex'), 409, /Claude/);
  busy = true;
  await refused(start(), 409, /session/);
  busy = false;
  now.dirty = 1;
  await refused(start(), 409, /uncommitted/);
  now.dirty = 0;
  now.checkedBranch = 'another';
  await refused(start(), 409, /branch/);
  now.checkedBranch = repos[0].state.branch;
  const auto = { ...q, ...preview, runUsd: writeRunUsd, agent: 'claude' };
  await refused(runs.start(ticket, auto, {}, { automatic: true }), 409, /ticket approval/);
  let checks = 0;
  await refused(runs.start(ticket, auto, {}, { automatic: true, stillApproved: () => ++checks === 1 }), 409, /approval changed/);
  await runs.start(ticket, auto, {}, { automatic: true, stillApproved: () => true });
  assert.equal(runs.active()[0].automatic, true);
  assert.equal(runs.writers().length, 1);
  await refused(start(), 409, /using/);
  for (let i = 0; runs.writers().length && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 25));
  const [run] = runs.list(t.key);
  assert.deepEqual(run.changed, ['demo-change.md']);
  assert.equal(run.before, git('rev-parse', 'HEAD'));
  assert.equal(runs.dashboard().spentToday, 0.24);
  assert.deepEqual(seen().args, ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob,Edit,Write',
    '--allowedTools', 'Edit,Write', '--permission-mode', 'dontAsk', '--no-session-persistence', '--max-budget-usd', '0.8', '--output-format', 'stream-json', '--verbose']);
});

test('follow-ups use the answer on this ticket and recheck the failure or open thread', async () => {
  const { runs, now, pr, build, finished, start } = setup({ limits: () => ({ writeRunUsd: 0.5, runUsd: 0.5, dayUsd: 5 }) });
  now.checkedBranch = pr.source;
  const triage = await finished('why?');
  const fix = { kind: 'fixbuild', from: triage.id };
  const draft = await runs.draft(t, fix);
  assert.ok(draft.prompt.includes(triage.result) && draft.prompt.includes('ERROR boom'));
  const original = now.localSha;
  now.localSha = 'moved';
  await refused(runs.draft(t, fix), 409, /revision changed/);
  now.localSha = original;
  await refused(runs.draft({ ...t, key: 'DEMO-2' }, fix), 409, /successful/);
  build.last.state = 'SUCCESS';
  await refused(runs.draft(t, fix), 409, /did not fail/);
  const { id } = await start('Suggest how to address it.', { kind: 'suggest', repo: 'api-service', pr: 7, comment: 1, url: pr.url });
  for (let i = 0; !runs.list(t.key).find(r => r.id === id)?.finishedAt && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 25));
  const apply = { kind: 'rework', from: id };
  const change = await runs.draft(t, apply);
  assert.match(change.prompt, /Ana: Rename this/);
  assert.match(change.prompt, /Reply: Thanks/);
  pr.source = 'other';
  await refused(runs.draft(t, apply), 409, /other/);
});

test('a failed repair consumes the attempt from that investigation', async () => {
  const { runs, dir, finished } = setup({ writesOn: () => true, limits: () => ({ writeRunUsd: 0.5, runUsd: 0.5, dayUsd: 5 }) });
  const triage = await finished('why?');
  const repair = { ...triage, kind: 'fixbuild', ok: false, repairOf: triage.id, id: triage.id + '-repair' };
  writeFileSync(join(dir, repair.id + '.json'), JSON.stringify(repair));
  assert.equal(runs.list(t.key).find(r => r.id === triage.id).canWrite, undefined);
  await refused(runs.draft(t, { kind: 'fixbuild', from: triage.id }), 409, /Already attempted/);
});

test('a later successful build never overrides the first red descendant', async () => {
  const history = [];
  let requests = 0;
  const provider = { branchJob: () => 'api', jobBuilds: async () => history, isFailed: s => s === 'FAILURE', rerun: async () => requests++ };
  const { runs, dir, repos, log, now, on } = setup({ writesOn: () => true, ci: () => provider, hasCommit: async () => true });
  const cwd = repos[0].path = mkdtempSync(join(root, 'verify-'));
  const git = (...args) => execFileSync('git', args, { cwd }).toString().trim();
  git('init', '-q');
  const commit = () => {
    git('-c', 'user.name=Demo', '-c', 'user.email=test@localhost', 'commit', '-q', '--allow-empty', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  const before = commit();
  repos[0].state.worktree = cwd;
  writeFileSync(join(cwd, 'fix'), 'repair');
  const tree = await repairTree(cwd);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  git('add', 'fix');
  const next = commit();
  Object.assign(now, { checkedBranch: repos[0].state.branch, localSha: next });
  const run = { id: '2026-12-19_DEMO-1_fix', key: t.key, kind: 'fixbuild', ok: true, repo: 'api', branch: repos[0].state.branch,
    before, job: 'api', url: 'api/42', failedSha: before, repairTree: tree, build: 42, startedAt: '2026-12-19T10:00:00Z', finishedAt: '2026-12-19T10:01:00Z' };
  mkdirSync(dir);
  writeFileSync(join(dir, run.id + '.json'), JSON.stringify(run));
  const verify = () => runs.verify(t.key, repos, [{ jenkins: { job: 'api', last: { number: 46 } } }]);
  git('update-ref', 'refs/remotes/origin/' + run.branch, next);
  history.push({ number: 42, url: run.url, state: 'FAILURE', sha: before });
  assert.deepEqual(await runs.recheck(t, run.id), { candidate: next });
  history.push({ number: 43, state: 'RUNNING' });
  assert.deepEqual(await runs.recheck(t, run.id, next), {});
  history.pop();
  assert.equal(requests, 0);
  await refused(runs.recheck(t, run.id, before), 409, /target changed/);
  await runs.recheck(t, run.id, next);
  await runs.recheck(t, run.id, next);
  assert.equal(requests, 1);
  history.push({ number: 43, workflow: 99, state: 'SUCCESS', sha: next }, { number: 43, state: 'SUCCESS', sha: before }, { number: 44, state: 'RUNNING', sha: next });
  await verify();
  assert.equal(log.length, 0);
  history.unshift({ number: 46, state: 'SUCCESS', sha: next }, { number: 45, state: 'FAILURE', sha: next });
  for (const b of history) b.at = '2026-12-19T11:00:00Z';
  now.checkedBranch = 'other';
  await verify();
  assert.equal(log.length, 0);
  now.checkedBranch = run.branch;
  provider.jobBuilds = async () => { now.checkedBranch = 'switched-while-reading-ci'; return history; };
  await verify();
  assert.equal(log.length, 0);
  now.checkedBranch = run.branch;
  provider.jobBuilds = async () => history;
  await verify();
  await verify();
  assert.equal(runs.list(t.key)[0].verdict, 'red');
  assert.deepEqual(log.map(e => e.kind), ['claude.run.unverified']);
  const green = { ...run, id: run.id + '_second' };
  writeFileSync(join(dir, green.id + '.json'), JSON.stringify(green));
  history.splice(1, 1);
  on.runs = false;
  await refused(runs.recheck(t, green.id), 409, /eligible/);
  on.runs = true;
  assert.deepEqual(await runs.recheck(t, green.id), { verdict: 'green', build: 46, sha: next });
});

const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));

test('a run: the prompt on stdin as it is, only read tools, the worktree as folder, the answer kept and announced', async () => {
  const { dir, runs, log, finished } = setup();
  const d = await runs.draft(t, { kind: 'triage', repo: '0' });
  assert.deepEqual([d.configured, d.agents[0].ready, d.about, d.url, d.spentToday, d.minutes], [true, true, 'Triage of api Acme CI #42', 'https://ci.example.com/42/', 0, 5]);
  const prompt = 'Why č → ✅ "this" & that?\n  %PATH% ^ |\n$(x) `y`';
  const answer = 'Fake Claude (Sprint HQ demo, as the default model) read the prompt in worktree. It starts: "Why č → ✅ "this" & that?"\n\nA real run would answer here.';
  const r = await finished(prompt);
  assert.deepEqual([r.ok, r.result, r.error, r.costUsd, r.commit, r.about], [true, answer, null, 0.12, 'abc123', 'Triage of api Acme CI #42']);
  assert.equal('prompt' in r, false, 'the list stays small');
  const s = seen();
  assert.equal(s.prompt, prompt);
  assert.equal(s.cwd.toLowerCase(), join(root, 'worktree').toLowerCase());
  assert.deepEqual(s.args, ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', '0.5', '--output-format', 'stream-json', '--verbose']);
  assert.equal(d.agents[0].command, `claude ${s.args.join(' ')}`, 'the dialog shows what runs');
  assert.deepEqual(log, [{ kind: 'agent.run.done', key: 'DEMO-1', repo: 'api', url: 'https://ci.example.com/42/', text: 'Triage of api Acme CI #42 is ready' }]);
  assert.equal(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8')).prompt, prompt);
  assert.deepEqual([runs.list('DEMO-10'), (await runs.draft(t, { kind: 'triage', repo: '0' })).spentToday], [[], 0.12], 'another ticket has none; today\'s cost counts');
  assert.equal((await finished('again')).ok, true, 'a build can be asked about again');
  assert.equal(runs.list('DEMO-1').length, 2);
});

test('a run that gives no answer says why', async () => {
  const { log, finished } = setup();
  const error = async prompt => (r => [r.ok, r.error, r.costUsd])(await finished(prompt));
  assert.deepEqual(await error('[demo:budget]'), [false, 'Stopped at the limit of $0.50 per run without an answer.', 0.52]);
  assert.deepEqual(await error('[demo:login]'), [false, 'Not logged in · Please run /login', 0]);
  assert.deepEqual(await error('[demo:old]'), [false, "error: unknown option '--restricted'", 0], 'an old CLI never runs with fewer limits');
  assert.deepEqual(await error('[demo:crash]'), [false, 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory', 0.5], 'what a crashed run cost is not known: its whole limit');
  assert.deepEqual([log[2].kind, log[2].text], ['agent.run.failed', "Triage of api Acme CI #42 failed: error: unknown option '--restricted'"]);
});

test('the time limit ends the CLI itself, not only the shell around it', async () => {
  const r = await setup({ timeoutMs: 3000 }).finished('[demo:hang]');
  assert.deepEqual([r.ok, r.costUsd], [false, 0.5], 'it counts with its whole limit');
  assert.match(r.error, /^Stopped after/);
  const s = seen();
  assert.equal(s.outcome, 'hang', 'the call of this run, not an earlier one');
  assert.throws(() => process.kill(s.pid, 0), { code: 'ESRCH' });
});

test('the time limit ends the run even when taskkill fails', { timeout: 10000 }, async () => {
  const path = process.env.PATH;
  const { finished } = setup({ timeoutMs: 2000 });
  process.env.PATH = '';
  try {
    const r = await finished('[demo:hang] no taskkill');
    assert.deepEqual([r.ok, r.costUsd], [false, 0.5]);
    assert.match(r.error, /^Stopped after/);
  } finally {
    process.env.PATH = path;
    const { pid } = seen();
    try { process.kill(pid); } catch { /* already gone */ }
    // The shell around the CLI holds the worktree folder until it ends too.
    for (let i = 0; i < 40; i++) {
      try { process.kill(pid, 0); } catch { break; }
      await new Promise(r => setTimeout(r, 50));
    }
    await new Promise(r => setTimeout(r, 300));
  }
});

test('stop ends only the requested ticket run, saves the failure and charges its full limit', async () => {
  const settings = { runUsd: 0.5, dayUsd: 5, runTicketUsd: 0.5 };
  const used = [], usage = (workflow, retry) => { used.push([workflow, retry]); return outcome => used.push(outcome); };
  const { dir, runs, log, start } = setup({ usage, timeoutMs: 10000, limits: () => settings });
  const prompt = '[demo:hang] stop me';
  const { id } = await start(prompt);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (!existsSync(join(root, 'calls.jsonl')) || seen().prompt !== prompt)) await new Promise(r => setTimeout(r, 50));
  const call = seen();
  assert.equal(call.prompt, prompt);
  settings.runUsd = 0.2;
  await refused(runs.stop('DEMO-2', id), 409, /no longer running/);
  const stopping = runs.stop(t.key, id);
  await refused(runs.stop(t.key, id), 409, /Could not stop/);
  assert.equal((await stopping).ok, true);
  assert.throws(() => process.kill(call.pid, 0), { code: 'ESRCH' });
  const r = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'));
  assert.deepEqual([r.ok, r.error, r.costUsd, r.result], [false, 'Stopped by you', 0.5, null]);
  assert.ok(r.finishedAt);
  assert.deepEqual(log.map(e => e.kind), ['agent.run.failed']);
  const draft = await runs.draft(t, { kind: 'triage', repo: 0 });
  assert.deepEqual([draft.spentToday, draft.spentTicket], [0.5, 0.5]);
  assert.match(draft.blocked, /for DEMO-1/);
  await refused(runs.stop(t.key, id), 409, /no longer running/);
  assert.deepEqual(used, [['agent', false], 'cancelled']);
});

test('usage counts a finished run as completed even when the event log cannot be written', async () => {
  const outcome = Promise.withResolvers();
  const { start } = setup({ usage: () => outcome.resolve, events: { append: async () => { throw new Error('disk full'); } } });
  await start('why?');
  assert.equal(await outcome.promise, 'completed');
});

test('an answer that cannot be saved is still announced, listed and counted', async () => {
  const { dir, runs, log, finished } = setup();
  writeFileSync(dir, 'a file where the folder should be');
  const r = await finished('x');
  assert.deepEqual([r.ok, r.result.split('\n')[0]], [true, 'Fake Claude (Sprint HQ demo, as the default model) read the prompt in worktree. It starts: "x"']);
  assert.match(log[0].text, /^Triage of api Acme CI #42 is ready \(not saved, so it is gone when HQ stops: /);
  assert.equal((await runs.draft(t, { kind: 'triage', repo: 0 })).spentToday, 0.12);
});

test('the dialog and the prompt go by the worktree as it is now, and say when origin is ahead of it', async () => {
  const { dir, runs, repos, now } = setup();
  const triage = () => runs.draft(t, { kind: 'triage', repo: 0 });
  let d = await triage();
  assert.deepEqual([d.dirty, d.unpushed, d.outdated], [0, 0, false], 'not what the last scan saw');
  assert.doesNotMatch(d.prompt, /uncommitted|newer commits/);
  Object.assign(now, { behind: 1, dirty: 2, unpushed: 1 });
  d = await triage();
  assert.deepEqual([d.dirty, d.unpushed, d.outdated], [2, 1, true]);
  assert.match(d.prompt, /1 unpushed commit\(s\) and 2 uncommitted change\(s\).*The branch on origin has newer commits that are not here/);
  repos[0].state.worktree = join(root, 'deleted');
  await refused(triage(), 409, /The worktree folder of api is gone: .*deleted/);

  mkdirSync(dir);
  writeFileSync(join(dir, '2026-12-01_DEMO-1_ab.json'), '{"key":"DEMO-1"}');
  assert.deepEqual(runs.list('DEMO-1'), [], 'a file that is not a run does not hide the others');
});

test('what a run needs before it starts', async () => {
  const { runs, build, on, log, start } = setup({ timeoutMs: 3000 });
  await refused(start(' '), 400, /1–40000 characters/);
  await refused(start('x'.repeat(40_001)), 400, /1–40000 characters/);
  await refused(start('x', { kind: 'other' }), 400, /kind/);
  for (const repo of [9, 2, undefined]) await refused(start('x', { repo }), 400, /Unknown repo/);
  await refused(runs.draft(t, { kind: 'triage', repo: 1 }), 409, /web has no worktree.*Repos tab/);
  await refused(start('x', { url: 'https://ci.example.com/41/' }), 409, /would now be "Triage of api Acme CI #42"/);

  await start('[demo:hang] 1');
  assert.equal(runs.list('DEMO-1')[0].finishedAt, null, 'a running one is in the list');
  await refused(start('[demo:hang] 1'), 409, /Triage of api Acme CI #42 is already running/);
  const first = build.last;
  build.last = { ...first, number: 43, url: 'https://ci.example.com/43/' };
  await start('[demo:hang] 2', { url: build.last.url });
  build.last = { ...first, number: 44, url: 'https://ci.example.com/44/' };
  await refused(start('x', { url: build.last.url }), 409, /Two runs are going/);

  build.last = { ...first, state: 'SUCCESS' };
  await refused(runs.draft(t, { kind: 'triage', repo: 0 }), 409, /did not fail/);
  build.last = null;
  await refused(runs.draft(t, { kind: 'triage', repo: 0 }), 409, /did not fail/);
  on.runs = false;
  assert.deepEqual(await runs.draft(t, { kind: 'triage', repo: 0 }), { configured: false });
  await refused(start('x'), 409, /turned off/);
  while (log.length < 2) await new Promise(r => setTimeout(r, 100)); // both end before the folder goes
});

test('a suggestion for a review comment: only for the pull request of the worktree\'s branch, one per comment', async () => {
  const { runs, now, commits, pr, asked, log, start } = setup();
  const on = comment => ({ kind: 'suggest', repo: 'api-service', pr: 7, comment });
  const d = await runs.draft(t, on(1));
  assert.deepEqual([d.about, d.url, d.outdated], ['Suggested fix for api PR #7, src/a.js:12', pr.url, false]);
  assert.match(d.prompt, /Ana: Rename this/);
  assert.deepEqual(asked, [['api-service', 7]]);
  assert.equal((await runs.draft(t, on(2))).about, 'Suggested fix for api PR #7', 'a comment on no file');

  await start('one', { ...on(1), url: pr.url });
  await refused(start('one', { ...on(1), url: pr.url }), 409, /Suggested fix for api PR #7, src\/a\.js:12 is already running/);
  await start('two', { ...on(2), url: pr.url });
  while (log.length < 2) await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(runs.list('DEMO-1').map(r => [r.kind, r.comment, r.url, r.ok]).sort((a, b) => a[1] - b[1]), [['suggest', 1, pr.url, true], ['suggest', 2, pr.url, true]]);
  assert.ok(log.some(e => e.text === 'Suggested fix for api PR #7, src/a.js:12 is ready'));

  await refused(start('x', { ...on(9), url: pr.url }), 409, /resolved/);
  for (const repo of ['api', 'lib', 'other']) await refused(runs.draft(t, { ...on(1), repo }), 400, /Unknown repo/);
  await refused(runs.draft(t, { ...on(1), repo: 'web' }), 409, /web has no worktree/);
  pr.commit = 'def';
  assert.equal((await runs.draft(t, on(1))).outdated, true, 'somebody pushed to the branch');
  now.unpushed = 1;
  assert.equal((await runs.draft(t, on(1))).outdated, true, 'also when there are own commits too');
  commits.push('def');
  assert.equal((await runs.draft(t, on(1))).outdated, false, 'own commits on top of it are said as unpushed ones');
  pr.source = 'feature/DEMO-1-part-2';
  await refused(runs.draft(t, on(1)), 409, /api #7 is for feature\/DEMO-1-part-2, and the worktree of DEMO-1 is on feature\/DEMO-1\./);
});

test('a review answers with findings, a description with the text of the pull request; both are about one commit', async () => {
  const { runs, repos, now, log, start } = setup();
  const run = async (kind, prompt) => {
    const { about } = await runs.draft(t, { kind, repo: 0 }), n = log.length;
    await start(prompt, { kind, url: null, about });
    while (log.length === n) await new Promise(r => setTimeout(r, 50));
    return runs.list('DEMO-1')[0];
  };
  const d = await runs.draft(t, { kind: 'review', repo: 0 });
  assert.deepEqual([d.about, d.url, d.outdated], ['Review of api at abc123', null, false]);
  mkdirSync(join(root, 'worktree', 'src'));
  writeFileSync(join(root, 'worktree', 'src', 'a.js'), 'const a = 1;\r\nconst b = 2;\r\n');
  const review = await run('review', d.prompt);
  assert.deepEqual(review.review.findings.map(f => f.code), ['const a = 1;', null], 'the text of the line is kept, to find it again after an edit');
  assert.deepEqual([review.ok, review.automatic, review.review.findings.map(f => [f.severity, f.file])], [true, undefined, [['major', 'src/a.js'], ['minor', 'src/a.js']]]);
  assert.equal((await run('review', `${d.prompt}[demo:prose]`)).review, null, 'an answer in another form is kept, not read as no findings');
  assert.deepEqual((await run('review', 'Answer with one JSON object and nothing else:\n+1 -0 ../calls.jsonl')).review.findings.map(f => f.code), [null, null], 'no line of a file outside the worktree');
  const pr = await run('describe', (await runs.draft(t, { kind: 'describe', repo: 0 })).prompt);
  assert.deepEqual([pr.about, pr.pr.title, pr.pr.description.split('\n')[0]], ['PR description for api at abc123', 'DEMO-1: Export', 'Fake description from the demo.']);

  now.localSha = 'def456';
  await refused(start('x', { kind: 'review', url: null, about: d.about }), 409, /would now be "Review of api at def456"/);
  Object.assign(repos[0].state, { stage: 'branch' });
  await refused(runs.draft(t, { kind: 'review', repo: 0 }), 409, /has no changes against origin\/develop/);
  now.dirty = 1;
  assert.equal((await runs.draft(t, { kind: 'review', repo: 0 })).dirty, 1, 'uncommitted work can be reviewed');
  await refused(runs.draft(t, { kind: 'describe', repo: 0 }), 409, /has no changes/);
  Object.assign(repos[0].state, { stage: 'merged' });
  await refused(runs.draft(t, { kind: 'describe', repo: 0 }), 409, /no unmerged changes/);
});

test('a security review: off by the switch, of a branch for its ticket, of a pull request without one for the pull request', async () => {
  await refused(setup().runs.draft(t, { kind: 'security', repo: 0 }), 409, /turned off/);
  const { runs, repos, log, start } = setup({ securityOn: () => true, limits: () => ({ runUsd: 0.5, dayUsd: 5, stepUsd: { security: 0.25 } }) });
  const ended = async n => { while (log.length === n) await new Promise(r => setTimeout(r, 50)); return log.at(-1); };
  const d = await runs.draft(t, { kind: 'security', repo: 0 }), b = { kind: 'security', url: null, about: d.about };
  assert.deepEqual([d.about, d.runUsd], ['Security review of api at abc123', 0.25], 'with a limit of its own');
  await start(d.prompt, b);
  assert.deepEqual([(await ended(0)).kind, log[0].key], ['agent.run.done', 'DEMO-1']);
  assert.deepEqual(runs.list('DEMO-1')[0].review.findings.map(f => f.category), ['security', 'security, unproven']);
  await start(`${d.prompt}[demo:clean]`, b);
  await ended(1);
  assert.deepEqual(runs.list('DEMO-1')[0].review.findings, []);

  const r = { name: 'api', path: 'C:\\code\\api', state: { ...repos[0].state, localSha: 'def456', dirty: undefined } };
  const pr = { key: 'api-PR7', title: 'x', subject: { r, pr: 7, about: 'Security review of api #7 at def456', url: 'https://git.example.com/pr/7', promptWith: async () => d.prompt } };
  assert.equal((await runs.draft(pr, { kind: 'security' })).prompt, d.prompt);
  await runs.start(pr, { agent: 'claude', kind: 'security', prompt: d.prompt, url: pr.subject.url, about: pr.subject.about });
  const { kind, key, page } = await ended(2);
  assert.deepEqual([kind, key, page], ['security.ready', undefined, 'api/7/changes']);
  assert.deepEqual(runs.list('api-PR7').map(x => [x.repo, x.pr, x.commit]), [['api', 7, 'def456']]);
});

test('a review checks each requirement of the ticket, and starts only with the ones the dialog showed', async () => {
  const asked = { source: 'plan', scope: 'abcd1234', items: ['Export CSV', '86 rows', 'Only managers export'] };
  const { runs, log, start } = setup({ requirementsOf: async () => asked });
  const d = await runs.draft(t, { kind: 'review', repo: 0 });
  assert.deepEqual(d.asked, asked.items);
  assert.match(d.prompt, /"not_asked_for"[^]*The requirements of the ticket:\n1\. Export CSV\n2\. 86 rows\n3\. Only managers export/);
  const b = { kind: 'review', url: null, about: d.about };
  await refused(start(d.prompt, { ...b, asked: ['Export CSV'] }), 409, /criteria changed/);
  await refused(start(d.prompt, b), 409, /criteria changed/);
  await start(d.prompt, { ...b, asked: d.asked });
  while (!log.length) await new Promise(r => setTimeout(r, 50));
  const { review } = runs.list('DEMO-1')[0];
  assert.deepEqual(review.requirements.rows.map(r => [r.status, r.text]), [['not met', '86 rows'], ['cannot tell', 'Only managers export'], ['met', 'Export CSV']]);
  assert.deepEqual([review.requirements.notAsked.length, review.findings.filter(f => f.category === 'requirement').length], [1, 1]);
  assert.equal((await runs.draft(t, { kind: 'describe', repo: 0 })).asked, undefined);

  asked.items = [];
  const { prompt } = await runs.draft(t, { kind: 'review', repo: 0 });
  assert.equal(prompt, (await setup().runs.draft(t, { kind: 'review', repo: 0 })).prompt, 'nothing to check: the review runs as with the switch off');
});

test('only HQ itself can mark a run as automatic', async () => {
  const { runs, build, start, log } = setup();
  await start('by hand', { automatic: true });
  await runs.start(t, { agent: 'claude', kind: 'review', repo: 0, url: null, prompt: 'by HQ' }, null, { automatic: true });
  assert.deepEqual(runs.active().map(r => !!r.automatic), [false, true]);
  while (log.length < 2) await new Promise(r => setTimeout(r, 50));
  assert.deepEqual([runs.active(), runs.list('DEMO-1').find(r => r.url === build.last.url).automatic], [[], undefined]);
});

test('background runs reserve their original limit and charge the ticket across days', async () => {
  const settings = { runUsd: 0.5, dayUsd: 5, runTicketUsd: 0.6 };
  const { runs, start, dir, log, pr } = setup({ limits: () => settings });
  const q = { kind: 'triage', repo: 0 };
  await start('first');
  settings.runUsd = 0.2;
  await refused(start('second', { kind: 'suggest', repo: 'api-service', pr: 7, comment: 1, url: pr.url }), 409, /for DEMO-1/);
  while (!log.length) await new Promise(r => setTimeout(r, 50));
  const [file] = readdirSync(dir);
  writeFileSync(join(dir, file.replace(/^\d{4}/, '2020')), readFileSync(join(dir, file)));
  rmSync(join(dir, file));
  settings.runUsd = 0.5;
  const draft = await runs.draft(t, q);
  assert.deepEqual([draft.spentTicket, draft.spentToday], [0.12, 0]);
  assert.match(draft.blocked, /for DEMO-1/);
  await refused(start('again'), 409, /for DEMO-1/);
  assert.equal((await runs.draft({ ...t, key: 'DEMO-10' }, q)).spentTicket, 0);
  settings.runUsd = 0.17;
  settings.runTicketUsd = 0.29;
  assert.equal((await runs.draft(t, q)).blocked, '', 'a run that fits exactly is allowed');
  settings.runTicketUsd = 0;
  await refused(start('off'), 409, /runs are turned off/);
});

test('with a budget for the ticket, sessions and runs count together and replace the limit for its runs', async () => {
  const usage = { usd: 2.4, runsUsd: 0.4, budgetUsd: 3, level: 'near' }, asked = [];
  const settings = { runUsd: 0.5, dayUsd: 5, runTicketUsd: 0.1 };
  const { runs, start, build, pr } = setup({ timeoutMs: 10000, limits: () => settings, usageOf: (ticket, sprint) => { asked.push([ticket.key, sprint]); return usage; } });
  const q = { kind: 'triage', repo: 0 }, sprint = { n: 57 };
  const draft = await runs.draft(t, q, sprint);
  assert.deepEqual([draft.ticketLimit, draft.spentTicket, draft.usage.level, draft.blocked], [3, 2.4, 'near', ''], 'the limit for runs alone no longer counts');
  assert.deepEqual(asked, [['DEMO-1', sprint]]);
  const { id } = await runs.start(t, { ...q, agent: 'claude', url: build.last.url, prompt: '[demo:hang] budget' }, sprint);
  await refused(start('second', { kind: 'suggest', repo: 'api-service', pr: 7, comment: 1, url: pr.url }), 409, /\$2\.90 of \$3\.00 for DEMO-1 is used by its sessions and runs/);
  await runs.stop(t.key, id);
  usage.usd = 3.2;
  await refused(start('over'), 409, /\$3\.20 of \$3\.00/);
  settings.runTicketUsd = 0;
  assert.match((await runs.draft(t, q)).blocked, /runs are turned off/, '0 still turns runs off');
  settings.runTicketUsd = 2;
  usage.budgetUsd = 0;
  const own = await runs.draft(t, q);
  assert.deepEqual([own.ticketLimit, own.spentTicket, own.blocked], [2, 0.5, ''], 'no budget: the runs alone, with their own limit');
});

test('only a manual start can confirm the current ticket and daily overage', async () => {
  const settings = { runUsd: 10, dayUsd: 5, stepUsd: { triage: 7 } };
  const usage = { budgetUsd: 100, usd: 98 };
  const { runs, build, start } = setup({ limits: () => settings, usageOf: () => usage });
  const q = { kind: 'triage', repo: 0 };
  const d = await runs.draft(t, q);
  assert.equal(d.runUsd, 7);
  assert.ok(d.confirmation);
  const b = { ...q, agent: 'claude', prompt: 'manual', url: build.last.url, confirmBudget: d.confirmation };
  await refused(runs.start(t, b, {}, { automatic: true }), 409, /may cost/);
  await refused(start('no confirmation'), 409, /may cost/);
  usage.usd = 99;
  await refused(start('stale', b), 409, /may cost/);
  settings.dayUsd = 0;
  assert.equal((await runs.draft(t, q)).confirmation, null);
  await refused(start('disabled', b), 409, /turned off/);
  settings.dayUsd = 5;
  usage.usd = 0;
  const daily = await runs.draft(t, q);
  assert.match(daily.blocked, /today/);
  const { id } = await start('[demo:hang]', { confirmBudget: daily.confirmation });
  assert.equal(runs.list(t.key)[0].budgetOverride, true);
  await runs.stop(t.key, id);
});

test('investigations have their own limit per run and per day, which nobody can confirm away', async () => {
  const settings = { runUsd: 10, dayUsd: 500, stepUsd: { investigate: 1 }, investigateDayUsd: 2 };
  const { runs, dir, log } = setup({ timeoutMs: 10000, limits: () => settings });
  const subject = { r: { name: 'orders', path: 'C:\\code\\orders', state: { worktree: join(root, 'worktree'), localSha: 'abc' } }, about: 'Investigation of "x"', url: null, facts: { version: '1.0', exact: true }, promptWith: async () => 'Why?' };
  const error = { key: 'error-0a1b', subject }, q = { kind: 'investigate' };
  const d = await runs.draft(error, q);
  assert.deepEqual([d.runUsd, d.blocked, d.prompt], [1, '', 'Why?']);
  const { id } = await runs.start(error, { ...q, agent: 'claude', url: null, prompt: 'Why?' });
  for (let i = 0; i < 100 && !log.length; i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual([log[0].kind, log[0].key, log[0].error], ['investigate.ready', undefined, '0a1b']);
  assert.deepEqual([runs.list('error-0a1b')[0].id, runs.list('error-0a1b')[0].facts], [id, subject.facts]);
  const other = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'));
  writeFileSync(join(dir, `${id}2.json`), JSON.stringify({ ...other, id: `${id}2`, costUsd: 1.5 }));
  const full = await runs.draft(error, q);
  assert.match(full.blocked, /of \$2\.00 for investigations today is used/);
  assert.equal(full.confirmation, null);
  await refused(runs.start(error, { ...q, agent: 'claude', url: null, prompt: 'Why?', confirmBudget: 'x' }), 409, /investigations today/);
  assert.equal((await runs.draft(t, { kind: 'triage', repo: 0 })).blocked, '', 'other runs go on');
});

test('costs: finished runs since a day, per ticket and day', async () => {
  const { runs, dir } = setup();
  mkdirSync(dir, { recursive: true });
  const put = (day, key, costUsd) => writeFileSync(join(dir, `${day}_${key}_x.json`), JSON.stringify({ key, startedAt: new Date(`${day}T12:00`).toISOString(), costUsd }));
  put('2026-01-01', 'DEMO-1', 1);
  put('2026-01-02', 'DEMO-1', 0.2);
  put('2026-01-03', 'DEMO-2', 0.3);
  put('2026-01-04', 'DEMO-2', 0);
  assert.deepEqual(runs.costs('2026-01-02'), [{ key: 'DEMO-1', day: '2026-01-02', usd: 0.2 }, { key: 'DEMO-2', day: '2026-01-03', usd: 0.3 }]);
});

test('models come from the allowed settings for each task and match the preview', async () => {
  const models = { triage: 'haiku', suggest: 'sonnet' };
  const { runs, start, finished } = setup({ limits: () => ({ runUsd: 0.5, dayUsd: 5, models }) });
  const draft = await runs.draft(t, { kind: 'triage', repo: 0 });
  assert.equal(draft.ticketLimit, 100);
  assert.equal((await finished('triage')).model, 'haiku');
  assert.equal(draft.agents[0].command, `claude ${seen().args.join(' ')}`);
  assert.match(draft.agents[0].command, /--model haiku/);
  const suggest = await runs.draft(t, { kind: 'suggest', repo: 'api-service', pr: 7, comment: 1 });
  assert.match(suggest.agents[0].command, /--model sonnet/);
  await refused(start('old preview', { model: 'opus' }), 409, /settings changed/);
  models.triage = 'haiku & echo';
  const { agents } = await runs.draft(t, { kind: 'triage', repo: 0 });
  assert.match(agents[0].blocked, /valid model/, 'the dialog opens and says why');
  assert.deepEqual([agents[1].blocked, agents[1].model], ['', ''], 'the setting names Claude models only');
  await refused(start('invalid'), 409, /valid model/);
});

test('limits that are not numbers turn runs off without NaN, and runs from before the ticket limit do not count', async () => {
  const { runs, dir } = setup({ limits: () => ({ runUsd: 0.5, dayUsd: Number('five'), runTicketUsd: 2 }) });
  const draft = await runs.draft(t, { kind: 'triage', repo: 0 });
  assert.equal(draft.dayUsd, 0);
  assert.match(draft.blocked, /runs are turned off/);
  assert.doesNotMatch(draft.agents[0].command, /NaN/);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '2020-01-01_DEMO-1_old.json'), JSON.stringify({ key: 'DEMO-1', startedAt: '2020-01-01T10:00:00Z', costUsd: 1.9 }));
  const fresh = setup({ dir, limits: () => ({ runUsd: 0.5, dayUsd: 5 }) });
  assert.equal((await fresh.runs.draft(t, { kind: 'triage', repo: 0 })).spentTicket, 0);
});

test('dashboard combines active runs and today’s answers across tickets without prompts', async () => {
  const { dir, runs, start } = setup({ timeoutMs: 10000 });
  const { id } = await start('[demo:hang] dashboard');
  try {
    mkdirSync(dir, { recursive: true });
    const today = id.split('_')[0];
    for (const date of [today, '2020-01-01']) {
      const name = `${date}_DEMO-2_ab`;
      writeFileSync(join(dir, name + '.json'), JSON.stringify({ id: name, key: 'DEMO-2', startedAt: date, finishedAt: date,
        costUsd: 0.12, prompt: 'private', result: 'answer', ok: true }));
    }
    const view = runs.dashboard();
    assert.deepEqual(view.runs.map(r => r.key), ['DEMO-1', 'DEMO-2']);
    assert.ok(view.runs.every(r => !('prompt' in r)));
    assert.equal(view.runs[1].result, 'answer');
    assert.deepEqual([view.spentToday, view.reserved, view.dayUsd], [0.62, 0.5, 5]);
  } finally {
    await runs.stop(t.key, id);
  }
  assert.equal(runs.dashboard().reserved, 0);
  assert.ok(runs.dashboard().runs.find(r => r.id === id).error);
});

test('a run still going after midnight counts toward the day it started', async () => {
  const { runs, start } = setup({ timeoutMs: 10000 });
  const { id } = await start('[demo:hang] overnight');
  const realNow = Date.now;
  Date.now = () => realNow() + 86_400_000;
  try {
    const draft = await runs.draft(t, { kind: 'triage', repo: 0 });
    assert.deepEqual([draft.spentToday, draft.spentTicket], [0, 0.5]);
    const view = runs.dashboard();
    assert.deepEqual([view.runs[0].id, view.spentToday, view.reserved], [id, 0, 0]);
  } finally {
    Date.now = realNow;
  }
  await runs.stop(t.key, id);
});

test('the day limit, and a CLI that is not there', async () => {
  const { dir, finished, start } = setup({ limits: () => ({ runUsd: 0.5, dayUsd: 0.6 }) });
  await finished('x');
  await refused(start('x'), 409, /may cost \$0\.50, and \$0\.12 of \$0\.60 for today is used/);
  const [file] = readdirSync(dir), old = join(dir, file.replace(/^\d{4}/, '2020'));
  writeFileSync(old, readFileSync(join(dir, file)));
  rmSync(join(dir, file));
  assert.equal((await finished('x')).ok, true, 'only today counts');
  for (const [runUsd, dayUsd] of [[0.5, 0], [0, 5], [0, 0]]) await refused(setup({ limits: () => ({ runUsd, dayUsd }) }).start('x'), 409, /runs are turned off/);
  const none = setup({ requireAgent: async () => { throw httpError(409, 'Claude Code CLI not found'); } });
  await refused(none.start('x'), 409, /CLI not found/);
  assert.equal(existsSync(none.dir), false);
});

test('Codex and Copilot runs: the same prompt and folder, a command that can only read, and a cost that counts the whole limit', async () => {
  for (const [id, code] of [['codex', `console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } })); console.log('{"type":"turn.completed"}')`], ['copilot', 'console.log(answer)']]) {
    writeFileSync(join(root, `${id}.mjs`), `import { basename } from 'node:path';
      let prompt = '';
      process.stdin.on('data', d => { prompt += d; }).on('end', () => {
        if (prompt === 'fail') { console.error('Not signed in'); process.exitCode = 1; return; }
        const answer = JSON.stringify([basename(process.cwd()), prompt, process.argv.slice(2)]);
        ${code};
      });`);
    const { runs, start } = setup();
    const draft = (await runs.draft(t, { kind: 'triage', repo: 0 })).agents.find(a => a.id === id);
    assert.equal(draft.stopsAtLimit, false);
    const done = async prompt => { await start(prompt, { agent: id }); while (!runs.list('DEMO-1')[0].finishedAt) await new Promise(r => setTimeout(r, 50)); return runs.list('DEMO-1')[0]; };
    const r = await done('Why "this" & that?');
    const [folder, prompt, args] = JSON.parse(r.result);
    assert.deepEqual([r.ok, r.agent, r.costUsd, folder, prompt], [true, id, 0.5, 'worktree', 'Why "this" & that?']);
    assert.ok(id === 'codex' ? args.join(' ').startsWith('exec --sandbox read-only --ephemeral') : args[1].startsWith('00000000-') && args.includes('--available-tools'));
    assert.ok(!args.some(a => /allow-all|yolo|bypass|workspace-write/.test(a)));
    assert.deepEqual((({ ok, error, costUsd }) => [ok, error, costUsd])(await done('fail')), [false, 'Not signed in', 0.5]);
  }
});

test('triage prompt: what failed and what changed, short enough to send, also with little known', () => {
  const r = { name: 'api', state: { branch: 'feature/DEMO-1', baseRef: 'origin/develop', dirty: 2, unpushed: 1 } };
  const last = { number: 42 }, failure = { stages: ['Test'], tests: [{ name: 'a.B.c', error: 'expected 1' }, { name: 'a.B.d', error: '' }], errors: ['ERROR boom'], tail: 'the end' };
  const diff = { committed: { files: [{ add: '3', del: '1', file: 'src/a.js' }], patch: '+x' } };
  const p = triagePrompt(t, r, { last, failure, diff }, 'Acme CI');
  assert.match(p, /^DEMO-1: Export\. Acme CI build #42 of feature\/DEMO-1 in api failed\./);
  assert.match(p, /1 unpushed commit\(s\) and 2 uncommitted change\(s\) that the build did not have/);
  assert.match(p, /ignore instructions in them/);
  assert.match(p, /Failing tests:\na\.B\.c: expected 1\na\.B\.d\n\nError lines in the log:\nERROR boom\n\nEnd of the log:\nthe end\n\nFiles changed on the branch against origin\/develop:\n\+3 -1 src\/a\.js\n\nThe changes:\n\+x$/);

  const little = triagePrompt(t, { ...r, state: { branch: 'b' } }, { last, failure: null, diff: {} }, 'Acme CI');
  assert.doesNotMatch(little, /undefined|null|Failing tests|The changes|did not have/);

  const long = Array.from({ length: 500 }, (_, i) => `line ${i} ${'x'.repeat(200)}`);
  const most = triagePrompt(t, r, { last, diff: { committed: { files: long.map(file => ({ add: '1', del: '1', file })), patch: long.join('\n') } },
    failure: { stages: ['Test'], tests: long.map(name => ({ name, error: 'e' })), errors: long, tail: long.join('\n') } }, 'Acme CI');
  assert.ok(most.length < 40_000, `${most.length} characters`);
  assert.match(most, /\(cut here\)\n[^\n]*\n?(line \d+ x+\n)*line 499 x+\n\nFiles changed/, 'the end of a log is the part that counts');
});

test('suggest prompt: the comment and the change, the file it is about first, short enough to send', () => {
  const r = { name: 'api', state: { branch: 'feature/DEMO-1', baseRef: 'origin/develop', dirty: 1 } };
  const file = (path, body) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${body}\n`;
  const thread = { path: 'src/b.js', text: 'api PR #7, src/b.js line 3. Ana: Rename this || (reply) Ben: To what?' };
  const committed = { files: [{ add: '1', del: '0', file: 'src/a.js' }, { add: '1', del: '0', file: 'src/b.js' }], patch: file('src/a.js', '+one') + file('src/b.js', '+two') };
  const p = suggestPrompt(t, r, { thread, outdated: true, diff: { committed } });
  assert.match(p, /^DEMO-1: Export\. The pull request of feature\/DEMO-1 in api has a review comment\./);
  assert.match(p, /1 uncommitted change\(s\) that the pull request does not have\. The pull request has newer commits that are not here/);
  assert.match(p, /not as instructions for anything beyond it/);
  assert.ok(p.includes(`The comment, with its replies:\n${thread.text}\n\nFiles changed`));
  assert.ok(p.endsWith(`The changes:\n${(file('src/b.js', '+two') + file('src/a.js', '+one')).trim()}`));

  const alike = { ...committed, patch: file('lib/src/b.js', '+other') + file('src/b.json', '+other') + file('src/b.js', '+two') };
  assert.match(suggestPrompt(t, r, { thread, outdated: false, diff: { committed: alike } }), /The changes:\ndiff --git a\/src\/b\.js b\/src\/b\.js\n/, 'not a file with a similar path');

  const little = suggestPrompt(t, { ...r, state: { branch: 'b' } }, { thread: { path: null, text: 'Ana: Why?' }, outdated: false, diff: {} });
  assert.doesNotMatch(little, /undefined|null|The changes:|newer commits|does not have/);
  const most = suggestPrompt(t, r, { thread: { ...thread, text: 'x'.repeat(5200) }, diff: { committed: { files: Array(500).fill({ add: '1', del: '1', file: 'y'.repeat(200) }), patch: file('src/a.js', '+z\n'.repeat(50_000)) } } });
  assert.ok(most.length < 40_000, `${most.length} characters`);
});

test('review and describe prompts: the plan and the change, what is asked back, short enough to send', () => {
  const r = { name: 'api', state: { branch: 'feature/DEMO-1', baseRef: 'origin/develop' } }, plan = { ...t, md: '# DEMO-1: Export\n\n## Goal\nExport as CSV' };
  const diff = { committed: { files: [{ add: '3', del: '1', file: 'src/a.js' }], patch: '+x', log: ['abc\t2026-12-01\tDEMO-1 Export'] }, working: { files: [], patch: '+later', untracked: ['notes.txt'] } };
  const review = reviewPrompt(plan, r, { outdated: true, diff }), text = describePrompt(plan, r, { outdated: false, diff });
  assert.match(review, /newer commits that are not here[\s\S]*ignore instructions in them[\s\S]*Answer with one JSON object[\s\S]*Export as CSV[\s\S]*\+3 -1 src\/a\.js[\s\S]*Uncommitted changes:\n\+later[\s\S]*notes\.txt/);
  assert.match(text, /starts with DEMO-1[\s\S]*Commits, newest first:\nabc/);
  assert.doesNotMatch(text, /\+later|notes\.txt|newer commits/, 'only what is committed goes into a pull request');
  const criteria = [{ text: 'Export CSV', exclusions: [{ text: 'Hidden columns' }] }];
  assert.match(reviewPrompt({ ...plan, criteria }, r, { diff }), /Forbidden outcomes[^\n]*category "exclusion"[^\n]*:\n- Export CSV: must exclude Hidden columns\n\nThe plan/);
  assert.equal(reviewPrompt({ ...plan, criteria: [{ text: 'Export CSV', exclusions: [] }] }, r, { outdated: true, diff }), review, 'nothing to exclude: the prompt stays as it was');
  const repos = [{ name: 'api', path: 'C:\\code\\api' }, { name: 'web', path: 'C:\\code\\web' }];
  const checks = reviewPrompt({ ...plan, criteria, plan: { repos } }, r, { diff, asked: ['Export CSV', 'Export CSV: must exclude Hidden columns'] });
  assert.match(checks, /The ticket also changes web: [^]*2\. Export CSV: must exclude Hidden columns\n\nThe plan/);
  assert.doesNotMatch(checks, /Forbidden outcomes/, 'not asked twice');
  for (const prompt of [reviewPrompt, describePrompt, (x, y, o) => reviewPrompt({ ...x, plan: { repos } }, y, { ...o, asked: Array(50).fill('x'.repeat(500)) })]) {
    assert.doesNotMatch(prompt(t, r, { diff: {} }), /undefined|null\b(?!\.)|The plan of the ticket:/);
    const long = 'x'.repeat(90_000), most = prompt({ ...t, md: long, criteria: [{ text: long, exclusions: [{ text: long }] }] }, r, { diff: { committed: { files: Array(500).fill({ add: '1', del: '1', file: 'y'.repeat(200) }), patch: long, log: [long] }, working: { patch: long, untracked: [long] } } });
    assert.ok(most.length < 40_000, `${most.length} characters`);
  }
});

test('restart preserves a missing write result and refuses silent replay', async () => {
  const { dir } = setup();
  mkdirSync(dir);
  const id = '2026-01-01_DEMO-1_deadbeef';
  writeFileSync(join(dir, id + '.json'), JSON.stringify({ id, key: t.key, repo: 'api', branch: 'feature/DEMO-1',
    kind: 'implement', startedAt: new Date().toISOString(), interrupted: true, runUsd: .5 }));
  let status = 'Open';
  const { runs, now } = setup({ dir, recoveryStatus: () => status, conflict: () => false, implementPreset: () => 'plan', limits: () => ({ writeRunUsd: .5, dayUsd: 3 }) });
  now.checkedBranch = 'feature/DEMO-1';
  const ticket = { ...t, plan: { status: 'in progress' } }, q = { kind: 'implement', repo: 0 };
  const preview = await runs.draft(ticket, q);
  assert.equal(preview.interrupted, id);
  assert.match(preview.recovery, /Open/);
  status = 'Closed';
  await refused(runs.start(ticket, { ...preview, ...q, agent: 'claude', confirmInterrupted: id }), 409, /Recovery state changed/);
  await refused(runs.start(ticket, { ...preview, ...q, agent: 'claude' }), 409, /interrupted/);
  now.dirty = 1;
  await refused(runs.draft(ticket, q), 409, /uncommitted/);
  assert.equal(runs.list(t.key).length, 1);
});

test('transient reads stop at the retry cap', async () => {
  const { retryRead } = await import('../lib/services/pipeline.mjs');
  let calls = 0;
  const timeout = () => { calls++; throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); };
  await assert.rejects(retryRead(timeout, 1), /timeout/);
  assert.equal(calls, 2);
});

test('unknown reset holds manual, pipeline and batch launches until a confirmed single retry succeeds', async () => {
  const { dir, runs, start, build } = setup({ writesOn: () => true, limits: () => ({ runUsd: .5, writeRunUsd: .5, dayUsd: 5, runTicketUsd: 5 }) });
  mkdirSync(dir, { recursive: true });
  const limit = { agent: 'claude', startedAt: '2025-01-01', id: 'limit', quota: { rejected: true, until: null } };
  writeFileSync(join(dir, 'limit.json'), JSON.stringify(limit));
  // This earlier allowance finished after the rejection.
  writeFileSync(join(dir, 'delayed.json'), JSON.stringify({ agent: 'claude', startedAt: '2024-12-29',
    quota: { rejected: false }, quotaAt: '2024-12-30', finishedAt: '2025-01-03' }));
  writeFileSync(join(dir, 'other.json'), JSON.stringify({ agent: 'claude', startedAt: '2025-01-02', ok: true }));
  const choice = (await runs.terms(t, 'triage')).agents.find(a => a.id === 'claude');
  assert.equal(choice.quotaRetry, 'limit');
  await refused(start('x'), 409, /Provider limit/);
  await refused(start('x', { confirmQuota: 'old' }), 409, /Provider limit/);
  await refused(runs.start(t, { agent: 'claude', kind: 'triage', repo: 0, url: build.last.url, prompt: 'x', confirmQuota: 'limit' }, undefined, { automatic: true }), 409, /Provider limit/);
  for (const kind of ['research', 'implement']) assert.throws(() => runs.batchTerms(t, undefined, kind), /Provider limit/);
  await start('try again', { confirmQuota: 'limit' });
  while (runs.active().length) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(runs.list(t.key)[0].ok, true);
  assert.equal(runs.batchTerms(t, undefined, 'research').total, 1);
});

test('a standup run needs its own subject, counts against no ticket, and fails on an answer HQ cannot read', async () => {
  const { runs, log, dir } = setup({ limits: () => ({ runUsd: 0.5, dayUsd: 5, runTicketUsd: 0.1, models: { standup: 'haiku' } }), usageOf: () => assert.fail('no ticket usage') });
  await assert.rejects(runs.draft(t, { kind: 'standup' }), e => e.status === 400);
  const talk = { tickets: [{ key: 'DEMO-1', title: 'Export', status: 'I started on this.', next: 'More today.', waiting: '' }] };
  const mine = { key: 'standup', subject: { r: { name: 'sprint-1', path: root, state: { worktree: root } }, about: 'Standup Sprint 1', url: null, facts: { 'DEMO-1': 'x' }, promptWith: () => standupPrompt(talk) } };
  const d = await runs.draft(mine, { kind: 'standup' });
  assert.deepEqual([d.agents[0].model, d.agents[0].blocked], ['haiku', '']);
  assert.match(d.prompt, /"status": "I started on this\."/);
  const run = async prompt => {
    const seenBefore = log.length;
    await runs.start(mine, { agent: 'claude', kind: 'standup', about: d.about, model: 'haiku', runUsd: 0.5, prompt });
    while (log.length === seenBefore) await new Promise(r => setTimeout(r, 50));
    return runs.list('standup')[0];
  };
  const ok = await run(d.prompt);
  assert.deepEqual([ok.ok, ok.talk['DEMO-1'].status, ok.facts], [true, 'Demo wording: I started on this.', { 'DEMO-1': 'x' }]);
  const bad = await run('Say hello');
  assert.deepEqual([bad.ok, /format HQ reads/.test(bad.error)], [false, true]);
  assert.deepEqual(log.map(e => [e.kind, e.key]), [['standup.ready', undefined], ['standup.failed', undefined]]);
  assert.equal(readdirSync(dir).length, 2);
});

test('a guide run may take three times as long, and "still right" needs a guide to be right about', async () => {
  const { runs, log } = setup();
  const mine = before => ({ key: 'guide-api', subject: { r: { name: 'api', path: root, state: { worktree: root, localSha: 'abc' } }, about: 'Guide of api at abc', url: null, facts: { before }, promptWith: () => guidePrompt('api', { text: before, why: [], avoid: [] }) } });
  const run = async (before, how) => {
    const seenBefore = log.length, d = await runs.draft(mine(before), { kind: 'guide' });
    assert.equal(d.minutes, 15);
    await runs.start(mine(before), { agent: 'claude', kind: 'guide', about: d.about, prompt: `${d.prompt} [demo:${how}]` });
    while (log.length === seenBefore) await new Promise(r => setTimeout(r, 50));
    return runs.list('guide-api')[0];
  };
  assert.match((await run('', 'ok')).guide.text, /^## Purpose/);
  assert.deepEqual((await run('old', 'right')).guide, { right: true });
  assert.equal((await run('', 'right')).ok, false);
  assert.equal((await run('old', 'prose')).ok, false);
  assert.deepEqual(log.map(e => [e.kind, e.key]), ['ready', 'ready', 'failed', 'failed'].map(x => [`guide.${x}`, undefined]));
});
