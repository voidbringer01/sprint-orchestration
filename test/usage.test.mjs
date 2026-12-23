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
