// Local usage events: fixed fields only, one outcome per attempt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventLog } from '../lib/runtime/events.mjs';
import { createUsage } from '../lib/runtime/usage.mjs';

test('an attempt logs its start, retry and first outcome, and nothing but fixed fields', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-usage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'usage');
  const usage = createUsage(dir);
  const end = usage('task', true);
  await end('failed');
  assert.equal(end('completed'), undefined);
  assert.equal(usage('agent')('DEMO-1 secret'), undefined);
  assert.equal(usage('DEMO-1'), undefined);
  const rows = (await createEventLog({ dir }).read()).filter(e => e.workflow === 'task');
  assert.deepEqual(rows.map(e => e.kind).sort(), ['failed', 'retry', 'started']);
  assert.equal(new Set(rows.map(e => e.attempt)).size, 1);
  for (const e of rows) assert.deepEqual(Object.keys(e).sort(), ['at', 'attempt', 'kind', 'workflow']);
});

test('usage events can be switched off', () => {
  const dir = join(tmpdir(), 'hq-usage-off');
  assert.equal(createUsage(dir, false)('task'), undefined);
  assert.equal(existsSync(dir), false);
});

test('weekly report reads real recorder output without exposing attempt IDs', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'events', 'usage');
  await createUsage(dir, true)('agent', true)('completed');
  await createEventLog({ dir }).append({ at: '2001-01-01T00:00:00.000Z', kind: 'started', workflow: 'task' });
  const { execFileSync } = await import('node:child_process');
  const report = execFileSync(process.execPath, ['scripts/usage-weekly.mjs', root], { encoding: 'utf8' });
  assert.match(report, /agent.*1.*1.*1/);
  assert.doesNotMatch(report, /task|[a-f0-9]{8}-/);
});

test('daily report includes only the Budapest day across the spring clock change', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-day-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = createEventLog({ dir: join(root, 'events', 'usage') });
  for (const [at, workflow] of [
    ['2025-03-29T22:59:59Z', 'task'], ['2025-03-29T23:00:00Z', 'agent'],
    ['2025-03-30T21:59:59Z', 'workflow'], ['2025-03-30T22:00:00Z', 'standup'],
  ]) await log.append({ at, workflow, kind: 'started' });
  const { execFileSync } = await import('node:child_process');
  const report = execFileSync(process.execPath, ['scripts/usage-weekly.mjs', root, '--day=2025-03-30'], { encoding: 'utf8' });
  assert.match(report, /agent/);
  assert.match(report, /'workflow'/);
  assert.doesNotMatch(report, /task|standup/);
});
