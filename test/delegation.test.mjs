import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createDelegation } from '../lib/services/delegation.mjs';
import { createHeadless } from '../lib/services/headless.mjs';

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
  const act = (action, data = {}) => service.act(t, sprint, { version: view().version, action, ...data });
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

test('delegation uses only read tools and requires two reports plus explicit sign-off', async ctx => {
  const { t, flags, input, limits, preview, act, view, start, headless, options } = fixture(ctx);
  flags.clear();
  assert.throws(view, /Enable delegated/);
  flags.add('delegation');
  await assert.rejects(preview({ ...input, jobs: [...input.jobs, input.jobs[0]] }), /exactly two/);
  await assert.rejects(preview({ ...input, jobs: [{ ...input.jobs[0], access: 'write' }, input.jobs[1]] }), /read-only/);
  limits.dayUsd = 0.3;
  await assert.rejects(preview(), /Both run limits/);
  limits.dayUsd = 5;
  const { token } = await preview();
  t.md = 'changed';
  await assert.rejects(act('start', { ...input, token }), /Preview changed/);
  const p = await start();
  assert.equal(p.research.length, 2);
  assert.ok(p.research.every(j => j.report === 'cursor report [redacted]' && j.state === 'ready'));
  assert.notEqual(p.research[0].cwd, p.research[1].cwd);
  await assert.rejects(act('approve', { contract: '  ' }), /required/);
  await act('approve', { contract: 'Cursor pagination' });
  assert.equal(createDelegation(options).view(t).contract, 'Cursor pagination');
  assert.equal(headless.list(t.key).length, 2);
  await assert.rejects(act('archive', { version: p.version }), /Refresh/);
  await act('archive');
  input.jobs[1].input = 'simulate failure';
  await start();
  await assert.rejects(act('approve', { contract: 'cursor' }), /Both research/);
});
