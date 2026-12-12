// Headless runs against a fake CLI: a real .cmd in a folder with a space, as npm installs claude on Windows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHeadless } from '../lib/services/headless.mjs';
import { triagePrompt } from '../lib/prompts.mjs';

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const t = { key: 'DEMO-1', title: 'Export', plan: null };
const FAKE = `
import { readFileSync, writeFileSync } from 'node:fs';
const prompt = readFileSync(0, 'utf8'), dir = import.meta.dirname;
writeFileSync(dir + '/seen.json', JSON.stringify({ args: process.argv.slice(2), prompt, cwd: process.cwd(), pid: process.pid }));
const say = (o, code = 0) => { console.log(JSON.stringify({ type: 'result', ...o })); process.exitCode = code; };
if (prompt.includes('BUDGET')) say({ is_error: true, subtype: 'error_max_budget_usd', total_cost_usd: 0.52, errors: ['Reached maximum budget ($0.5)'] }, 1);
else if (prompt.includes('LOGIN')) say({ is_error: true, subtype: 'success', total_cost_usd: 0, result: 'Not logged in' }, 1);
else if (prompt.includes('OLD')) { console.error("error: unknown option '--restricted'"); process.exitCode = 1; }
else if (prompt.includes('SLOW')) setTimeout(() => say({ is_error: false, result: 'too late' }), 30_000);
else say({ is_error: false, subtype: 'success', total_cost_usd: 0.12, result: 'Cause: č → <b>x</b>' });
`;

let root, cli;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'hq headless '));
  cli = join(root, 'claude.cmd');
  writeFileSync(join(root, 'fake.mjs'), FAKE);
  writeFileSync(cli, `@"${process.execPath}" "%~dp0fake.mjs" %*\r\n`);
  mkdirSync(join(root, 'worktree'));
});
after(() => rmSync(root, { recursive: true, force: true }));
const seen = () => JSON.parse(readFileSync(join(root, 'seen.json'), 'utf8'));

let dirs = 0;
function setup(over = {}) {
  const dir = join(root, `runs-${++dirs}`), log = [], waiting = [];
  const state = { branch: 'feature/DEMO-1', baseRef: 'origin/develop', worktree: join(root, 'worktree'), localSha: 'abc123', dirty: 0 };
  const repos = [{ name: 'api', state }, { name: 'web', state: { ...state, worktree: null } }, { name: 'lib', state: {} }];
  const build = { last: { number: 42, state: 'FAILURE', url: 'https://ci.example.com/42/' }, failure: { stages: ['Test'], tests: [], errors: ['ERROR boom'], tail: 'the end' } };
  const on = { claude: true };
  const runs = createHeadless({ dir, claude: 'claude', which: async () => cli, claudeOn: () => on.claude, limits: () => ({ runUsd: 0.5, dayUsd: 5 }),
    ticketRepos: async () => repos, ciDetail: async () => build, ci: () => ({ name: 'Acme CI', isFailed: s => s === 'FAILURE' }),
    diffOf: async () => ({ committed: { files: [{ add: '1', del: '0', file: 'src/a.js' }], patch: '+const a = 1;' } }),
    events: { append: async e => { log.push(e); waiting.shift()?.(); } }, changed: () => {}, httpError, ...over });
  const start = (prompt, b = {}) => runs.start(t, { kind: 'triage', repo: 0, build: build.last?.url, prompt, ...b });
  const finished = async prompt => { const done = new Promise(r => waiting.push(r)); await start(prompt); await done; return runs.list('DEMO-1')[0]; };
  return { dir, runs, repos, build, log, on, start, finished };
}
const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));

test('a run: the prompt on stdin as it is, only read tools, the worktree as folder, the answer kept and announced', async () => {
  const { dir, runs, log, finished } = setup();
  const d = await runs.draft(t, 'triage', '0');
  assert.deepEqual([d.configured, d.cli, d.about, d.build, d.spentToday, d.minutes], [true, true, 'api Acme CI #42', 'https://ci.example.com/42/', 0, 5]);
  const prompt = 'Why "this" & that?\n  %PATH% ^ | č → ✅\n$(x) `y`';
  const r = await finished(prompt);
  assert.deepEqual([r.ok, r.result, r.error, r.costUsd, r.commit, r.about], [true, 'Cause: č → <b>x</b>', null, 0.12, 'abc123', 'api Acme CI #42']);
  assert.equal('prompt' in r, false, 'the list stays small');
  const s = seen();
  assert.equal(s.prompt, prompt);
  assert.equal(s.cwd.toLowerCase(), join(root, 'worktree').toLowerCase());
  assert.deepEqual(s.args, ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', '0.5', '--output-format', 'json']);
  assert.equal(d.command, `claude ${s.args.join(' ')}`, 'the dialog shows what runs');
  assert.deepEqual(log, [{ kind: 'claude.run.done', key: 'DEMO-1', repo: 'api', url: 'https://ci.example.com/42/', text: 'Triage of api Acme CI #42 is ready' }]);
  assert.equal(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8')).prompt, prompt);
  assert.deepEqual([runs.list('DEMO-10'), (await runs.draft(t, 'triage', '0')).spentToday], [[], 0.12], 'another ticket has none; today\'s cost counts');
  assert.equal((await finished('again')).ok, true, 'a build can be asked about again');
  assert.equal(runs.list('DEMO-1').length, 2);
});

test('a run that gives no answer says why', async () => {
  const { log, finished } = setup();
  const error = async prompt => (r => [r.ok, r.error, r.costUsd])(await finished(prompt));
  assert.deepEqual(await error('BUDGET'), [false, 'Stopped at the limit of $0.50 per run without an answer.', 0.52]);
  assert.deepEqual(await error('LOGIN'), [false, 'Not logged in', 0]);
  assert.deepEqual(await error('OLD'), [false, "error: unknown option '--restricted'", 0], 'an old CLI never runs with fewer limits');
  assert.deepEqual([log[2].kind, log[2].text], ['claude.run.failed', "Triage of api Acme CI #42 failed: error: unknown option '--restricted'"]);
});

test('the time limit ends the CLI itself, not only the shell around it', async () => {
  rmSync(join(root, 'seen.json'), { force: true });
  const r = await setup({ timeoutMs: 3000 }).finished('SLOW');
  assert.deepEqual([r.ok, r.costUsd], [false, 0.5], 'it counts with its whole limit');
  assert.match(r.error, /^Stopped after/);
  assert.throws(() => process.kill(seen().pid, 0), { code: 'ESRCH' });
});

test('what a run needs before it starts', async () => {
  const { runs, build, on, log, start } = setup({ timeoutMs: 3000 });
  await refused(start(' '), 400, /1–40000 characters/);
  await refused(start('x'.repeat(40_001)), 400, /1–40000 characters/);
  await refused(start('x', { kind: 'other' }), 400, /kind/);
  for (const repo of [9, 2, undefined]) await refused(start('x', { repo }), 400, /Unknown repo/);
  await refused(runs.draft(t, 'triage', 1), 409, /web has no worktree.*Repos tab/);
  await refused(start('x', { build: 'https://ci.example.com/41/' }), 409, /another failed build by now \(#42\)/);

  await start('SLOW 1');
  assert.equal(runs.list('DEMO-1')[0].finishedAt, null, 'a running one is in the list');
  await refused(start('SLOW 1'), 409, /already being looked at/);
  const first = build.last;
  build.last = { ...first, number: 43, url: 'https://ci.example.com/43/' };
  await start('SLOW 2', { build: build.last.url });
  build.last = { ...first, number: 44, url: 'https://ci.example.com/44/' };
  await refused(start('x', { build: build.last.url }), 409, /Two runs are going/);

  build.last = { ...first, state: 'SUCCESS' };
  await refused(runs.draft(t, 'triage', 0), 409, /did not fail/);
  build.last = null;
  await refused(runs.draft(t, 'triage', 0), 409, /did not fail/);
  on.claude = false;
  assert.deepEqual(await runs.draft(t, 'triage', 0), { configured: false });
  await refused(start('x'), 409, /turned off/);
  while (log.length < 2) await new Promise(r => setTimeout(r, 100)); // both end before the folder goes
});

test('the day limit, and a CLI that is not there', async () => {
  const { dir, finished, start } = setup({ limits: () => ({ runUsd: 0.5, dayUsd: 0.6 }) });
  await finished('x');
  await refused(start('x'), 409, /may cost \$0\.50, and \$0\.12 of \$0\.60 for today is used/);
  const [file] = readdirSync(dir), old = join(dir, file.replace(/^\d{4}/, '2020'));
  writeFileSync(old, readFileSync(join(dir, file)));
  rmSync(join(dir, file));
  assert.equal((await finished('x')).ok, true, 'only today counts');
  await refused(setup({ limits: () => ({ runUsd: 0.5, dayUsd: 0 }) }).start('x'), 409, /\$0\.00 for today/);
  const none = setup({ which: async () => null });
  assert.equal((await none.runs.draft(t, 'triage', 0)).cli, false);
  await refused(none.start('x'), 409, /CLI not found/);
  assert.equal(existsSync(none.dir), false);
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
