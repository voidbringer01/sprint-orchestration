import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contractChanges } from '../lib/contracts.mjs';
import { combinations, consumerFields, impacted } from '../public/ws/sprint/contracts.js';

test('changes to a tracked JSON schema identify consumers of removed fields', async t => {
  const path = mkdtempSync(join(tmpdir(), 'hq-schema-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: path, windowsHide: true }).toString().trim();
  git('init', '-q', '-b', 'main');
  function commit(field) {
    writeFileSync(join(path, 'orders.schema.json'), JSON.stringify({ properties: { [field]: {}, date: {} } }));
    git('add', '.');
    git('-c', 'user.name=HQ', '-c', 'user.email=hq@example.com', 'commit', '-qm', field);
    return git('rev-parse', 'HEAD');
  }
  const baseRef = commit('orderId'), head = commit('id');
  const [change] = await contractChanges({ path, baseRef }, head);
  assert.deepEqual(change.removed, ['orderId']);
  const clients = consumerFields('UI: orderId'), newer = consumerFields('UI: id');
  assert.deepEqual(combinations(change, clients, newer), [
    { label: 'Old · UI', checks: ['Fields present', 'Missing orderId'] },
    { label: 'New · UI', checks: ['Missing id', 'Fields present'] },
  ]);
  assert.deepEqual(combinations({ ...change, after: null }, clients, [])[0].checks, ['Fields present', 'Unknown']);
  assert.deepEqual(impacted(change.removed, consumerFields('Importer: orderId, date\nCalendar: date')), ['Importer']);
  assert.deepEqual(await contractChanges({ path, baseRef }, null), []);
});
