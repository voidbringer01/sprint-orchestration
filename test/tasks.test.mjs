import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { parseReposMd } from '../lib/parse.mjs';
import { checkout, discover } from '../lib/services/task-commands.mjs';
import { auditSummary, capture, createTasks, inconsistentTests, requiredResults, tapCases } from '../lib/services/tasks.mjs';

test('TAP retries keep the midnight failure on the same clean revision and environment', () => {
  const run = { head: 'a', dirty: 0, commandId: 'test', environment: 'UTC', started: 1, state: 'failed', cases: tapCases('not ok 1 - midnight\nok 2 - slow # SKIP') };
  const retry = { ...run, started: 2, state: 'passed', cases: tapCases('ok 1 - midnight') };
  assert.deepEqual(inconsistentTests([retry, run])[0].failures, [1]);
  for (const patch of [{ dirty: 1 }, { commandId: 'other' }, { commandId: null }, { casesIncomplete: true }, { cases: [...retry.cases, ...retry.cases] }, { environment: 'local' }, { head: 'b' }])
    assert.deepEqual(inconsistentTests([run, { ...retry, ...patch }]), []);
});

test('dependency audits are fixed read-only commands with a bounded severity summary', t => {
  const cwd = temporary(t);
  pkg(cwd, {});
  assert.equal(discover({ cwd }).choices.length, 0);
  writeFileSync(join(cwd, 'package-lock.json'), '{}');
  assert.deepEqual(discover({ cwd }).choices[0].args.slice(1), ['audit', '--json']);
  const metadata = { vulnerabilities: { critical: 1, moderate: 0, high: 0, low: 1, info: 0 } };
  const vulnerabilities = { minor: { severity: 'low' }, major: { severity: 'critical' } };
  assert.match(auditSummary(JSON.stringify({ metadata, vulnerabilities })), /1 critical.*major.*minor/);
  assert.equal(auditSummary('{"error":"unavailable"}'), null);
});

test('each repository requires its own current checks and missing commands never pass', () => {
  const [api, ui] = parseReposMd('| Repo | Path | Required checks |\n|---|---|---|\n| api | `api` | test |\n| ui | `ui` | lint, build |');
  const choices = [{ id: 'test' }, { id: 'lint' }];
  const receipts = [{ task: 'test', state: 'passed', head: 'abc123', freshness: 'current' }];
  assert.deepEqual(requiredResults(api.requiredChecks, choices, receipts), [{ task: 'test', state: 'passed', head: 'abc123' }]);
  assert.deepEqual(requiredResults(ui.requiredChecks, choices, receipts), [{ task: 'lint', state: 'missing' }, { task: 'build', state: 'unavailable' }]);
  receipts[0].freshness = 'stale';
  assert.equal(requiredResults(api.requiredChecks, choices, receipts)[0].state, 'stale');
  assert.deepEqual(requiredResults(api.requiredChecks, choices, undefined), []);
});

const temporary = t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'HQ task test ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  return root;
};
const pkg = (cwd, scripts) => writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }));
const ticket = { key: 'DEMO-123' };

test('task discovery respects optional REPOS.md columns and script names', t => {
  const cwd = temporary(t);
  const md = '| Repo | Path | Base | What it is | Test | Lint | Build |\n|---|---|---|---|---|---|---|\n| demo | `C:\\code\\demo` | main | web | `npm run test:ci` | - | |';
  const [row] = parseReposMd(md);
  assert.deepEqual(row.tasks, { test: 'npm run test:ci', lint: '-', build: '' });
  pkg(cwd, { test: 'watch', 'test:ci': 'once', lint: 'check', build: 'compile' });
  const detected = discover({ cwd });
  assert.deepEqual(detected.choices.map(c => c.command), ['npm run test:ci', 'npm run lint', 'npm run build']);
  const choices = discover({ cwd }, row.tasks).choices;
  assert.deepEqual(choices.map(c => c.source), ['REPOS.md', 'package.json']);
  assert.equal(choices[0].script, 'test:ci: once');
  for (const test of ['npm run test & whoami', 'npm run --silent', 'npm run ../../other', 'npm run missing', 'cmd.exe']) {
    const d = discover({ cwd }, { test });
    assert.ok(d.issues.length);
    assert.ok(!d.choices.some(c => c.id === 'test'));
  }
});

test('Maven wrapper takes precedence, mixed roots need an explicit choice and invalid manifests stay isolated', t => {
  const cwd = temporary(t);
  writeFileSync(join(cwd, 'pom.xml'), '<project/>');
  assert.equal(discover({ cwd }, {}, () => null).choices.length, 0);
  writeFileSync(join(cwd, 'mvnw.cmd'), '@echo off');
  const mvn = discover({ cwd });
  assert.deepEqual(mvn.choices.map(c => c.id), ['test', 'build']);
  assert.match(mvn.choices[0].command, /mvnw.cmd" -B test$/);
  pkg(cwd, { test: 'one' });
  assert.deepEqual(discover({ cwd }).choices.map(c => c.id), ['build']);
  writeFileSync(join(cwd, 'package.json'), '{');
  const result = discover({ cwd }, { lint: 'mvn -B checkstyle:check' });
  assert.equal(result.choices.length, 3);
  assert.match(result.issues[0], /package.json/);
});

test('streaming strips terminal escapes and redacts credentials split across UTF-8 reads', async () => {
  const stream = new PassThrough();
  let text = '';
  capture(stream, s => { text += s; }, s => s.replaceAll('sample-key', '[redacted]'));
  const bytes = Buffer.from('✅ \x1b[31msample-key\x1b[0m\nend');
  for (const b of bytes) stream.write(Buffer.from([b]));
  stream.end();
  await once(stream, 'end');
  assert.equal(text, '✅ [redacted]\nend');
});

function fixture(t) {
  const root = temporary(t);
  const path = join(root, 'main'), cwd = join(root, 'ticket tree'), branch = 'feature/DEMO-123';
  const git = (...args) => execFileSync('git', args, { windowsHide: true });
  git('init', '-q', '-b', 'main', path);
  git('-C', path, '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-qm', 'initial', '--allow-empty');
  git('-C', path, 'worktree', 'add', '-q', '-b', branch, cwd);
  pkg(cwd, { test: 'node -v' });
  const r = { name: 'demo', path, scan: { commonDir: path }, state: { branch, worktree: cwd } };
  const events = [];
  const options = { ticketRepos: async () => [r], repoList: () => [], notify: e => events.push(e), redact: s => s };
  return { r, cwd, path, events, options };
}

function fake() {
  return Object.assign(new EventEmitter(), { pid: 123, stdout: new PassThrough(), stderr: new PassThrough() });
}

test('task receipts survive restart without logs, locks or cross-ticket access', async t => {
  const { options, path, cwd } = fixture(t);
  writeFileSync(join(cwd, 'pom.xml'), '<project/>');
  writeFileSync(join(cwd, 'mvnw.cmd'), '@echo off'); // a wrapper, so the build choice does not depend on an installed Maven
  const file = join(path, 'receipts.json');
  const child = fake();
  const restart = () => createTasks({ ...options, receiptFile: file, start: () => child });
  const tasks = restart();
  const row = async service => (await service.list(ticket)).repos[0];
  const choice = (await row(tasks)).choices[0];
  await tasks.run(ticket, { repo: 0, task: choice.id, fingerprint: choice.fingerprint });
  child.stdout.write('PRIVATE LOG\n');
  try {
    const fresh = restart();
    assert.equal((await row(fresh)).receipts[0].state, 'interrupted');
    assert.equal(fresh.busy(cwd), false);
  } finally { child.emit('close', 0); }
  const saved = (await row(restart())).receipts[0];
  assert.equal(saved.freshness, 'unknown');
  assert.equal(saved.task, 'build');
  assert.equal(saved.code, 0);
  assert.equal(saved.state, 'passed');
  assert.match(saved.head, /^[a-f0-9]{40}$/);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /PRIVATE LOG|ticket tree/);
  assert.deepEqual((await restart().list({ key: 'DEMO-456' })).repos[0].receipts, []);
  assert.equal((await row(createTasks(options))).receipts, undefined);
  const disabled = createTasks({ ...options, receiptFile: file, historyEnabled: () => false });
  assert.equal((await row(disabled)).receipts, undefined);
  writeFileSync(file, JSON.stringify(Array.from({ length: 205 }, (_, i) => ({ ...saved, id: String(i) }))));
  assert.equal((await row(restart())).receipts.length, 200);
});

test('task evidence follows the revision and cannot verify local edits or a missing checkout', async t => {
  const { options, path, cwd, r } = fixture(t);
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { windowsHide: true });
  const commit = () => {
    git('add', '.');
    git('-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-qm', 'fixture');
  };
  commit();
  const child = fake();
  const tasks = createTasks({ ...options, receiptFile: join(path, 'history.json'), start: () => child });
  const row = async () => (await tasks.list(ticket)).repos[0];
  const { id, fingerprint } = (await row()).choices[0];
  await tasks.run(ticket, { repo: 0, task: id, fingerprint });
  child.emit('close', 0);
  assert.equal((await row()).run.freshness, 'current');
  const disabled = createTasks({ ...options, receiptFile: join(path, 'history.json'),
    repoList: () => [{ path, tasks: { test: '-' } }] });
  assert.equal((await disabled.list(ticket)).repos[0].receipts[0].freshness, 'unknown');
  writeFileSync(join(cwd, 'parser.js'), 'export default 42;');
  assert.equal((await row()).run.freshness, 'unknown');
  commit();
  assert.equal((await row()).run.freshness, 'stale');
  assert.equal((await row()).receipts[0].freshness, 'stale');
  r.state.worktree = null;
  assert.equal((await row()).receipts[0].freshness, 'unknown');
});

test('task lock, stale preview, cursor recovery, cancellation and ticket ownership', async t => {
  const { r, path, cwd, options, events } = fixture(t);
  await assert.rejects(checkout({ ...r, state: { worktree: path, branch: 'main' } }));
  await assert.rejects(checkout({ ...r, state: { ...r.state, branch: 'other' } }));
  const child = fake();
  let calls = 0;
  const used = [], usage = (workflow, retry) => { used.push([workflow, retry]); return outcome => used.push(outcome); };
  const tasks = createTasks({ ...options, usage, tail: 8, start: () => { calls++; return child; }, kill: async pid => {
    assert.equal(pid, child.pid);
    child.emit('close', 1);
    return true;
  } });
  const preview = async () => ({ repo: 0, task: 'test', fingerprint: (await tasks.list(ticket)).repos[0].choices[0].fingerprint });
  const stale = await preview();
  pkg(cwd, { test: 'node --version' });
  await assert.rejects(tasks.run(ticket, stale), { status: 409 });
  const b = await preview();
  const attempts = await Promise.allSettled([tasks.run(ticket, b), tasks.run(ticket, b)]);
  const run = attempts.find(a => a.status === 'fulfilled').value;
  assert.equal(attempts.find(a => a.status === 'rejected').reason.status, 409);
  assert.equal(calls, 1);
  assert.equal(tasks.busy(cwd), true);
  await assert.rejects(tasks.run({ key: 'DEMO-456' }, b), { status: 409 });
  await assert.rejects(tasks.cleanup(path, () => assert.fail()), { status: 409 });
  assert.throws(() => tasks.output({ key: 'DEMO-456' }, run.id, 0), { status: 404 });
  await assert.rejects(tasks.cancel(ticket, { id: run.id, repo: 'other' }), { status: 409 });
  child.stdout.write('one\n');
  const first = tasks.output(ticket, run.id, 0);
  child.stderr.write('two\n');
  assert.equal(tasks.output(ticket, run.id, first.cursor).text, 'two\n');
  child.stdout.write('xyz\n');
  const out = tasks.output(ticket, run.id, 0);
  assert.equal(out.reset, true);
  assert.equal(out.text, 'two\nxyz\n');
  assert.equal((await tasks.cancel(ticket, run)).state, 'stopped');
  assert.equal(tasks.busy(cwd), false);
  await tasks.cleanup(path, async () => assert.rejects(tasks.run(ticket, b), { status: 409 }));
  await delay(140);
  assert.equal(events.at(-1).state, 'stopped');
  assert.deepEqual(used, [['task', false], 'cancelled']);
  assert.ok(events.every(e => !('text' in e)));
});

test('failed launch releases lock, timeout keeps it until close and a new run replaces old output', async t => {
  const { options } = fixture(t);
  let attempt = 0;
  const child = fake();
  const tasks = createTasks({ ...options, timeoutMs: 10, start() {
    if (!attempt++) throw new Error('launch failed');
    return child;
  }, kill: async () => true });
  const b = { repo: 0, task: 'test', fingerprint: (await tasks.list(ticket)).repos[0].choices[0].fingerprint };
  const failed = await tasks.run(ticket, b);
  assert.equal(failed.state, 'failed');
  const run = await tasks.run(ticket, b);
  assert.throws(() => tasks.output(ticket, failed.id, 0), { status: 404 });
  await delay(40);
  assert.equal(tasks.output(ticket, run.id, 0).state, 'stopping');
  await assert.rejects(tasks.run(ticket, b), { status: 409 });
  child.emit('close', 1);
  assert.equal(tasks.output(ticket, run.id, 0).state, 'timed out');
});

test('Windows wrapper receives only fixed arguments in the worktree, with no HQ environment', { skip: process.platform !== 'win32' }, async t => {
  const { options, cwd } = fixture(t);
  writeFileSync(join(cwd, 'pom.xml'), '<project/>');
  const wrapper = join(cwd, 'mvnw.cmd');
  const script = '@echo off\r\nif defined HQ_PROJECT_KEY exit /b 2\r\necho %cd%\r\necho %*\r\nexit /b 7\r\n';
  writeFileSync(wrapper, script);
  const tasks = createTasks(options);
  const preview = async () => (await tasks.list(ticket)).repos[0].choices.find(c => c.id === 'build');
  const b = { repo: 0, task: 'build', fingerprint: (await preview()).fingerprint };
  writeFileSync(wrapper, script + 'rem edited\r\n');
  await assert.rejects(tasks.run(ticket, b), { status: 409 });
  const run = await tasks.run(ticket, { ...b, fingerprint: (await preview()).fingerprint });
  let result;
  for (let i = 0; i < 100; i++) {
    result = tasks.output(ticket, run.id, 0);
    if (result.ended) break;
    await delay(50);
  }
  assert.equal(result.code, 7, JSON.stringify(result));
  assert.ok(result.text.includes('ticket tree'));
  assert.match(result.text, /-B package/);
});

test('repair repeats only the failed command once on the reviewed branch', async t => {
  for (const exit of [0, 1]) {
    const { path, r, options } = fixture(t);
    let child;
    const used = [], usage = (workflow, retry) => { used.push([workflow, retry]); return outcome => used.push(outcome); };
    const repair = { id: 'fix', repairOf: 'analysis', ok: true, repo: r.name };
    const service = createTasks({ ...options, usage, repairs: () => [repair], receiptFile: join(path, 'history.json'), start: () => (child = fake()) });
    const row = async () => (await service.list(ticket)).repos[0];
    const first = await row();
    const input = { task: first.choices[0].id, repo: 0, fingerprint: first.choices[0].fingerprint };
    const failed = await service.run(ticket, input);
    child.emit('close', 1);
    Object.assign(repair, { before: first.head, startedAt: new Date().toISOString() });
    const retry = { ...input, retryOf: failed.id, repair: repair.id };
    await assert.rejects(service.run(ticket, retry), { status: 409 });
    repair.branch = first.branch;
    await service.run(ticket, retry);
    child.emit('close', exit);
    assert.equal((await row()).receipts[0].state, exit ? 'failed' : 'passed');
    assert.deepEqual(used, [['task', false], 'failed', ['task', true], exit ? 'failed' : 'completed']);
    await assert.rejects(service.run(ticket, retry), { status: 409 });
  }
});

test('stderr and truncated names cannot supply passing assertions', async t => {
  assert.deepEqual(tapCases('ok 1 - ' + 'a'.repeat(201)), []);
  assert.equal(tapCases(Array.from({ length: 201 }, (_, i) => 'ok ' + i + ' - test' + i).join('\n')).length, 201);
  const { options, path } = fixture(t);
  const child = fake();
  const tasks = createTasks({ ...options, receiptFile: join(path, 'history.json'), start: () => child });
  const row = async () => (await tasks.list(ticket)).repos[0];
  const { id, fingerprint } = (await row()).choices[0];
  await tasks.run(ticket, { repo: 0, task: id, fingerprint });
  child.stdout.write('ok 1 - real\n');
  child.stdout.write('# diagnostic\n'.repeat(25000));
  child.stderr.write('ok 2 - diagnostic\n');
  child.emit('close', 0);
  assert.deepEqual((await row()).receipts[0].cases, [{ name: 'real', passed: true }]);
});

test('a TAP bailout cannot supply a complete report even if the command exits successfully', async t => {
  const { options, path } = fixture(t);
  const child = fake();
  const tasks = createTasks({ ...options, receiptFile: join(path, 'history.json'), start: () => child });
  const { id, fingerprint } = (await tasks.list(ticket)).repos[0].choices[0];
  await tasks.run(ticket, { repo: 0, task: id, fingerprint });
  child.stdout.write('ok 1 - all pages\nBail out! database disconnected\n');
  child.emit('close', 0);
  assert.equal((await tasks.list(ticket)).repos[0].receipts[0].casesIncomplete, true);
});

test('large TAP reports preserve bounded cases and flag truncation after restart', async t => {
  const { options, path } = fixture(t);
  const child = fake();
  const config = { ...options, receiptFile: join(path, 'history.json'), start: () => child };
  const tasks = createTasks(config);
  const { id, fingerprint } = (await tasks.list(ticket)).repos[0].choices[0];
  await tasks.run(ticket, { repo: 0, task: id, fingerprint });
  child.stdout.write(Array.from({ length: 4100 }, (_, i) => 'ok ' + (i + 1) + ' - test' + i + '\n').join(''));
  child.emit('close', 0);
  const receipt = (await createTasks(config).list(ticket)).repos[0].receipts[0];
  assert.equal(receipt.cases.length, 4096);
  assert.equal(receipt.casesIncomplete, true);
});
