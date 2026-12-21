import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createDelegation } from '../lib/services/delegation.mjs';
import { createHeadless } from '../lib/services/headless.mjs';
import { unsupportedPatch } from '../lib/services/group-work.mjs';

function fixture(ctx) {
  const root = mkdtempSync(join(tmpdir(), 'hq delegation '));
  ctx.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = join(root, 'source'), worktree = join(root, 'ticket'), branch = 'feature/DEMO-1';
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', source);
  writeFileSync(join(source, 'package.json'), JSON.stringify({ scripts: { test: 'node check.cjs' } }));
  writeFileSync(join(source, 'check.cjs'), "for (const file of ['api.js','ui.js','contract.test.js']) require('./' + file);");
  git('-C', source, 'add', '.');
  git('-C', source, '-c', 'user.name=HQ', '-c', 'user.email=hq@example.org', 'commit', '-qm', 'fixture');
  git('-C', source, 'worktree', 'add', '-qb', branch, worktree, 'HEAD');
  const demo = join(root, 'fake.cjs');
  writeFileSync(demo, `
    const fs = require('node:fs'), prompt = fs.readFileSync(0, 'utf8');
    if (prompt.includes('simulate failure')) process.exitCode = 1;
    const write = process.argv.includes('--allowedTools');
    if (!write && process.argv.some(arg => arg.includes('Write'))) process.exitCode = 1;
    if (write) {
      if (!prompt.includes('Approved contract: Cursor pagination')) process.exitCode = 1;
      const path = prompt.split('descendants: ')[1].split('\\n')[0];
      fs.writeFileSync(prompt.includes('stray edit') ? 'other.js' : path,
        prompt.includes('bad integration') ? 'process.exit(1);' : 'module.exports = 42;');
    }
    console.log(JSON.stringify({type:'result',subtype:'success',result:'cursor report SECRET',total_cost_usd:0.08}));`);
  const t = { key: 'DEMO-1', md: 'Pagination', plan: { status: 'in progress' } };
  const sprint = { tickets: [t] };
  const limits = { runUsd: 0.2, writeRunUsd: 0.5, dayUsd: 5, runTicketUsd: 3, writeMinutes: 1 };
  const redact = s => s.replaceAll('SECRET', '[redacted]');
  const flags = new Set(['delegation']);
  const headless = createHeadless({ dir: join(root, 'runs'), runsOn: () => true, writesOn: () => flags.has('workers'), redact,
    requireAgent: () => ({ id: 'claude', cli: process.execPath, demo }), limits: () => limits,
    httpError: (status, message) => Object.assign(new Error(message), { status }), changed() {}, events: { async append() {} } });
  const options = { dir: join(root, 'groups'), root: () => root, enabled: id => flags.has(id), headless, redact,
    ticketRepos: () => [{ name: 'api', path: source, state: { branch, worktree } }], busy: () => false, repoList: () => [] };
  const service = createDelegation(options);
  const input = { repo: 'api', jobs: ['API', 'UI'].map(role => ({ role, access: 'read', input: 'pagination', output: 'fields' })) };
  const preview = (data = input) => service.preview(t, sprint, data);
  const view = () => service.view(t);
  const act = (action, data = {}) => service.act(t, sprint, { version: view().version, reportToken: view().reportToken, action, ...data });
  const wait = async () => {
    for (let i = 0; headless.active().length && i < 300; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(headless.active().length, 0);
    return view();
  };
  async function start() {
    await act('start', { ...input, token: (await preview()).token });
    return wait();
  }
  return { t, input, limits, preview, act, view, wait, start, flags, headless, worktree, options, git };
}

test('reject modified links, submodules and deleted links without blocking regular text patches', () => {
  for (const header of ['index abc..def 120000', 'index abc..def 160000', 'deleted file mode 120000', 'new file mode 160000'])
    assert.equal(unsupportedPatch(header + '\n'), true);
  assert.equal(unsupportedPatch('index abc..def 100644\n+index abc..def 120000\n'), false);
});

test('a plan change while preparing the clones prevents dispatch and spend', async ctx => {
  const { options, t, input, headless } = fixture(ctx);
  const sprint = { tickets: [t] };
  let reads = 0;
  const service = createDelegation({ ...options, readSprint: () =>
    ++reads < 3 ? sprint : { tickets: [{ ...t, md: 'changed while preparing' }] } });
  const { token } = await service.preview(t, sprint, input);
  await assert.rejects(service.act(t, sprint, { ...input, action: 'start', token }), /changed during preparation/);
  assert.deepEqual(headless.list(t.key), []);
  assert.deepEqual(service.view(t), {});
});

test('delegation uses only read tools and requires two reports plus explicit sign-off', async ctx => {
  const { t, flags, input, limits, preview, act, view, start, headless, options } = fixture(ctx);
  flags.clear();
  assert.throws(view, /Enable delegated/);
  flags.add('delegation');
  t.plan.fields = { 'Blocked by': 'DEMO-1' };
  await assert.rejects(preview(), /dependency cycle/);
  delete t.plan.fields;
  await assert.rejects(preview({ ...input, jobs: [...input.jobs, input.jobs[0]] }), /exactly two/);
  await assert.rejects(preview({ ...input, jobs: [{ ...input.jobs[0], access: 'write' }, input.jobs[1]] }), /read-only/);
  limits.dayUsd = 0.3;
  await assert.rejects(preview(), /Both run limits/);
  limits.dayUsd = 5;
  const { token } = await preview();
  t.md = 'changed';
  await assert.rejects(act('start', { ...input, token }), /Preview changed/);
  const p = await start();
  await assert.rejects(act('workers'), /Enable coordinated/);
  flags.add('workers');
  await assert.rejects(act('workers'), /Approve/);
  flags.delete('workers');
  assert.equal(p.research.length, 2);
  assert.ok(p.research.every(j => j.report === 'cursor report [redacted]' && j.state === 'ready'));
  assert.notEqual(p.research[0].cwd, p.research[1].cwd);
  await assert.rejects(act('approve', { contract: 'cursor', reportToken: 'stale' }), /reports changed/);
  await assert.rejects(act('approve', { contract: '  ' }), /required/);
  await act('approve', { contract: 'Cursor pagination' });
  assert.equal(createDelegation(options).view(t).contract, 'Cursor pagination');
  assert.equal(headless.list(t.key).length, 2);
  await assert.rejects(act('archive', { version: p.version }), /Refresh/);
  await act('archive');
  input.jobs[1].input = 'simulate failure';
  await start();
  await assert.rejects(act('approve', { contract: 'cursor' }), /Both research/);
  const recovered = createDelegation({ ...options, headless: { list: () => [] } });
  assert.equal(recovered.view(t).research[0].state, 'interrupted');
  await assert.rejects(recovered.act(t, { tickets: [t] }, { action: 'archive', version: view().version }), /interrupted processes/);
});

const assignments = () => ['api.js', 'ui.js', 'contract.test.js'].map((output, i) =>
  ({ role: ['API', 'UI', 'Tests'][i], input: 'Implement pagination', output }));

test('three workers require approval, disjoint ownership, two waves, a clean combined test and explicit apply', async ctx => {
  const { t, flags, limits, preview, act, start, wait, git, worktree, options, headless } = fixture(ctx);
  await start();
  const signed = await act('approve', { contract: 'Cursor pagination' });
  const data = { action: 'workers', version: signed.version, jobs: assignments() };
  await assert.rejects(preview(data), /Enable coordinated/);
  flags.add('workers');
  const altered = createDelegation({ ...options, headless: { list: key => headless.list(key).map(r => ({ ...r, result: 'different' })) } });
  await assert.rejects(altered.preview(t, { tickets: [t] }, data), /Approved research reports changed/);
  for (const output of ['API.js/child', '../secret', '.git/config', 'package.json', 'C:/path', 'api.js.']) {
    const jobs = assignments();
    jobs[1].output = output;
    await assert.rejects(preview({ ...data, jobs }), /paths/);
  }
  limits.dayUsd = 1.5;
  await assert.rejects(preview(data), /budget/);
  limits.dayUsd = 5;
  const { token, terms } = await preview(data);
  assert.equal(terms.total, 1.5);
  await assert.rejects(act('workers', { ...data, token: 'stale' }), /preview changed/);
  await act('workers', { ...data, token });
  await assert.rejects(act('workers', { ...data, token }), /Refresh/);
  const first = await wait();
  assert.deepEqual(first.workers.map(j => j.state), ['ready', 'ready', 'pending']);
  assert.equal(headless.list(t.key).length, 4);
  assert.ok(first.thirdPrompt.includes('contract.test.js'));
  await assert.rejects(act('review'), /All three/);
  limits.writeRunUsd = 0.6;
  await assert.rejects(act('third'), /approved model/);
  limits.writeRunUsd = 0.5;
  limits.runTicketUsd = 0.6;
  await assert.rejects(act('third'), /limit|budget|used/);
  limits.runTicketUsd = 3;
  await act('third');
  await wait();
  assert.equal(headless.list(t.key).length, 5);
  await assert.rejects(act('apply'), /in order/);
  const reviewed = await act('review');
  assert.equal(reviewed.patches.length, 3);
  const tested = await act('test');
  assert.equal(tested.result.passed, true);
  assert.equal(git('-C', worktree, 'status', '--porcelain'), '');
  flags.delete('workers');
  await assert.rejects(act('apply'), /Enable coordinated/);
  flags.add('workers');
  const api = join(first.workers[0].cwd, 'api.js');
  writeFileSync(api, 'changed');
  await assert.rejects(act('apply'), /patch changed/);
  writeFileSync(api, 'module.exports = 42;');
  t.md = 'stale';
  await assert.rejects(act('apply'), /plan or worktree changed/);
  t.md = 'Pagination';
  await act('apply');
  assert.ok(createDelegation(options).view(t).applied);
  for (const { output } of assignments()) assert.equal(readFileSync(join(worktree, output), 'utf8'), 'module.exports = 42;');
  await assert.rejects(act('apply'), /No pending/);
});

test('a failing combined test cannot be retried silently or applied to the ticket', async ctx => {
  const { flags, start, act, preview, wait, git, worktree } = fixture(ctx);
  flags.add('workers');
  await start();
  const { version } = await act('approve', { contract: 'Cursor pagination' });
  const data = { action: 'workers', version, jobs: assignments() };
  data.jobs[2].input = 'bad integration';
  await act('workers', { ...data, token: (await preview(data)).token });
  await wait();
  await act('third');
  await wait();
  await act('review');
  assert.equal((await act('test')).result.passed, false);
  await assert.rejects(act('apply'), /in order/);
  await assert.rejects(act('test'), /in order/);
  assert.equal(git('-C', worktree, 'status', '--porcelain'), '');
});

test('an unowned edit or failed worker holds reconciliation, ownership and spend until archive', async ctx => {
  const { flags, act, preview, start, wait, headless, t } = fixture(ctx);
  flags.add('workers');
  for (const input of ['stray edit', 'simulate failure']) {
    await start();
    const { version } = await act('approve', { contract: 'Cursor pagination' });
    const data = { action: 'workers', version, jobs: assignments() };
    data.jobs[1].input = input;
    await act('workers', { ...data, token: (await preview(data)).token });
    const p = await wait();
    await assert.rejects(act('third'), /unowned|finish successfully/);
    await assert.rejects(preview({ ...data, version: p.version }), /already assigned/);
    await act('archive');
  }
  assert.equal(headless.list(t.key).length, 8);
});
