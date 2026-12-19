import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addLocalWork } from '../lib/services/issue-import.mjs';
import { readyCheck } from '../lib/ready.mjs';
import { handle } from '../lib/ws/product/routes.mjs';
import { inspect, readIdea } from '../lib/ws/product/ideas.mjs';

test('ready check blocks missing facts and XL, but a vague word only warns', () => {
  const issues = readyCheck({ size: 'XL', story: 'Fast results', questions: [{ answer: '' }] });
  assert.equal(issues.filter(f => f.level === 'error').length, 5);
  assert.equal(issues.filter(f => f.level === 'warning').length, 1);
  const draft = { title: 'Export', size: 'S', story: 'Make export easy', criteria: 'Given a filter when exporting then omit unmatched rows', repos: ['api'], impact: 'Reuse query' };
  assert.deepEqual(readyCheck(draft).map(f => f.level), ['warning']);
  assert.deepEqual(readyCheck({ ...draft, story: 'Finish in 3 seconds' }), []);
});

test('shaping launches in HQ, publishing uses the exact reviewed snapshot once and persists the link', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-product-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(new URL('./fixtures/hq/product', import.meta.url), join(root, 'product'), { recursive: true });
  const sent = [];
  const tracker = {
    name: 'Test', capabilities: { create: true, product: true }, browseUrl: key => 'https://example.test/browse/' + key,
    issueTypes: () => [{ id: '9', name: 'Story' }], search: () => [{ key: 'DEMO-111', summary: 'Export' }],
    createIssue(fields) { sent.push(fields); return { key: 'DEMO-123', url: this.browseUrl('DEMO-123') }; },
    delivery: () => ({ status: 'To do', sprint: null }),
    issue: () => ({ summary: 'Export filtered orders', description: 'Reviewed ticket' }),
  };
  const ctx = {
    root, app: process.cwd(), settings: {}, tracker: () => tracker, trackerConfigured: () => true,
    httpError: (status, message) => Object.assign(new Error(message), { status }),
    json: (_, status, data) => data,
    launchAgent: (agent, cwd, prompt) => { assert.equal(agent, 'codex'); assert.equal(cwd, root); assert.match(prompt, /product\/ideas\/export-orders\.md/); },
  };
  const current = () => readIdea(root, 'export-orders');
  const call = (action, data = {}, method = 'POST') => handle({ method }, null, 'ideas/export-orders/' + action,
    { ...ctx, readBody: () => ({ version: current().version, index: 0, ...data }) });
  await call('shape', { agent: 'codex' });
  await assert.rejects(call('review'), /blocking/);
  await call('answer', { answer: 'All pages' });
  const old = await call('review');
  await call('answer', { answer: 'Every page' });
  await assert.rejects(call('publish', { token: old.token }), /changed/);
  const preview = await call('review');
  assert.equal(preview.duplicates[0].key, 'DEMO-111');
  assert.equal(sent.length, 0);
  assert.ok(!preview.fields.description.includes('yesterday'));
  const body = { token: preview.token, summary: 'unreviewed' };
  await call('publish', body);
  await assert.rejects(call('publish', body), /Review/);
  assert.deepEqual(sent, [preview.fields]);
  assert.equal(inspect(current()).stage, 'pushed');
  assert.equal(current().tickets[0].key, 'DEMO-123');
  assert.deepEqual(await call('delivery/0', {}, 'GET'), { status: 'To do', sprint: null });
  const linked = await handle({ method: 'GET' }, null, 'ticket/DEMO-123', { ...ctx, sprintForKey: () => null });
  assert.equal(linked.source, 'export-orders');
  assert.equal(linked.linked, true);
  assert.equal(linked.sprint, null);
  assert.equal(linked.description, 'Reviewed ticket');
  assert.equal(sent.length, 1);
});

test('a failed Product link rolls back the new local plan and board row', t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-product-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'sprint-57');
  cpSync(new URL('./fixtures/hq/sprint-57', import.meta.url), dir, { recursive: true });
  const board = () => readFileSync(join(dir, 'README.md'), 'utf8');
  const before = board();
  assert.throws(() => addLocalWork(root, 57, { title: 'Export', description: 'Selected orders' }, [], () => {
    throw new Error('Idea changed');
  }), /Idea changed/);
  assert.equal(board(), before);
  assert.equal(existsSync(join(dir, 'DEMO-L1.md')), false);
});
