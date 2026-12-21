import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvidence, criteriaOf } from '../lib/services/evidence.mjs';
import { verdict } from '../public/ws/sprint/evidence.js';
import { replay } from '../public/ws/sprint/replay.js';

test('a deterministic export replay identifies missing rows despite the same count', () => {
  const a = { build: 'old', scenario: 'filtered orders', ids: [1, 2, 3] };
  const b = { ...a, build: 'new', ids: [3, 1, 1] };
  assert.deepEqual(replay(a, b), { missing: ['2'], added: [], duplicatesBefore: 0, duplicatesAfter: 1, orderChanged: true });
  assert.throws(() => replay(a, { ...b, scenario: 'all orders' }));
  assert.throws(() => replay(a, a));
});

test('each promise needs a separate comparison even with a green suite', () => {
  assert.deepEqual(criteriaOf('## Acceptance criteria\n\n- All pages\n- Unique IDs\n\n## Plan\n- Implement'), ['All pages', 'Unique IDs']);
  const entry = { source: 'ids.csv', state: 'passed', freshness: 'current' };
  assert.equal(verdict(null, '86', '86'), 'unknown');
  assert.equal(verdict(entry, '86', ''), 'unknown');
  assert.equal(verdict(entry, '86', '50'), 'values differ');
  assert.equal(verdict(entry, '86', '86'), 'values match');
  assert.equal(verdict({ ...entry, freshness: 'stale' }, '86', '86'), 'unknown');
  assert.equal(verdict({ ...entry, state: 'failed' }, '86', '86'), 'values match');
});

test('manual criterion links require specific current evidence and go stale with the plan or checkout', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const receipt = { id: 'r1', repo: 'api', state: 'passed', head: 'abc123', freshness: 'current' };
  const ticket = { key: 'DEMO-1', md: 'All orders', testPlan: 'CSV' };
  let on = true;
  const receipts = [receipt];
  const tasks = { list: async () => ({ repos: [{ receipts }] }) };
  const service = createEvidence({ dir, tasks, enabled: () => on, httpError: (status, message) => Object.assign(new Error(message), { status }) });
  const { revision, entries } = await service.view(ticket);
  assert.deepEqual(entries, []);
  const b = { revision, run: 'r1', criterion: '86 distinct matching IDs', test: 'export.unique', source: 'orders.test.js:42' };
  await assert.rejects(service.save(ticket, { ...b, source: '' }), { status: 400 });
  await service.save(ticket, b);
  const first = async () => (await service.view(ticket)).entries[0];
  assert.equal((await first()).head, 'abc123');
  assert.equal((await first()).freshness, 'current');
  assert.deepEqual((await service.view({ ...ticket, key: 'DEMO-2' })).entries, []);
  receipts.unshift({ ...receipt, id: 'newer', state: 'failed' });
  assert.equal((await first()).freshness, 'superseded');
  await assert.rejects(service.save(ticket, b), { status: 409 });
  receipts[0].state = 'running';
  assert.equal((await first()).freshness, 'superseded');
  receipts.shift();
  receipt.freshness = 'stale';
  assert.equal((await first()).freshness, 'stale');
  await assert.rejects(service.save(ticket, b), { status: 409 });
  ticket.md = 'Current page only';
  assert.equal((await first()).freshness, 'plan changed');
  on = false;
  assert.equal(await service.view(ticket), null);
  await assert.rejects(service.save(ticket, b), { status: 409 });
});

test('read-only verdict follows the exact TAP assertion and never accepts a self-reported pass', async () => {
  const { assertionVerdict } = await import('../lib/services/evidence.mjs');
  const entry = { test: 'all rows', repo: 'orders', head: 'abc', run: 'x', source: 'export.test.js:12', assertion: 'met' };
  const run = { task: 'test', id: 'x', repo: 'orders', head: 'abc', state: 'passed', cases: [] };
  const read = () => assertionVerdict(entry, run, 'current');
  assert.equal(read(), 'unknown');
  run.cases.push({ name: 'all rows', passed: false });
  assert.equal(read(), 'unknown');
  run.cases[0].passed = true;
  assert.equal(read(), 'unknown');
  assert.deepEqual(criteriaOf('## Acceptance criteria\n- All rows\n  - Must exclude: Repeated IDs'), ['All rows']);
  assert.equal(assertionVerdict(entry, run, 'current', [{ check: null }]), 'unknown');
  assert.equal(assertionVerdict(entry, run, 'current', [{ check: { result: 'violated' } }]), 'unmet');
  assert.equal(assertionVerdict(entry, run, 'stale'), 'unknown');
  run.cases.push(run.cases[0]);
  assert.equal(read(), 'unknown');
});

test('a passing case cannot certify an unrelated promise. Review requires a real committed line and expires on relink', async ctx => {
  const cwd = mkdtempSync(join(tmpdir(), 'hq-coverage-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(cwd, 'orders.js'), 'assert.equal(new Set(ids).size, 86);');
  git('add', 'orders.js');
  git('-c', 'user.name=HQ', '-c', 'user.email=hq@example.org', 'commit', '-qm', 'assertion');
  const receipt = { id: 'run', repo: 'api', head: git('rev-parse', 'HEAD'), task: 'test', freshness: 'current',
    state: 'passed', cases: [{ name: 'button is blue', passed: true }, { name: 'all pages', passed: true }] };
  const t = { key: 'DEMO-1', md: '## Acceptance criteria\n- Export 86 distinct IDs' };
  const tasks = { list: async () => ({ repos: [{ name: 'api', cwd, receipts: [receipt] }] }) };
  let on = true;
  let allow = false;
  const service = createEvidence({ dir: join(cwd, 'store'), tasks, enabled: () => on,
    confirm: async message => { assert.match(message, /new Set\(ids\)/); return allow; },
    httpError: (status, msg) => Object.assign(new Error(msg), { status }) });
  const first = async () => (await service.view(t)).entries[0];
  const b = { revision: (await service.view(t)).revision, run: 'run', criterion: 'Export 86 distinct IDs',
    test: 'button is blue', source: 'missing.js:999', review: { reason: 'self-certified' } };
  await service.save(t, b);
  assert.equal((await first()).assertion, 'unknown');
  const review = async () => service.review(t, { binding: (await first()).binding, reason: 'Checks distinct ID count' });
  await assert.rejects(review(), /existing nonempty/);
  b.test = 'all pages';
  b.source = 'orders.js:2';
  await service.save(t, b);
  await assert.rejects(review(), /existing nonempty/);
  b.source = 'orders.js:1';
  await service.save(t, b);
  await assert.rejects(review(), /Desktop confirmation/);
  assert.equal((await first()).assertion, 'unknown');
  allow = true;
  const original = (await first()).binding;
  await review();
  assert.equal((await first()).assertion, 'met');
  receipt.cases[1].passed = false;
  assert.equal((await first()).assertion, 'unmet');
  receipt.freshness = 'stale';
  assert.equal((await first()).assertion, 'unknown');
  receipt.freshness = 'current';
  await service.save(t, b);
  await assert.rejects(service.review(t, { binding: original, reason: 'stale dialog' }), /current plan/);
  assert.equal((await first()).assertion, 'unknown');
  on = false;
  await assert.rejects(service.review(t, {}), { status: 409 });
});
