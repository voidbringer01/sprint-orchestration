import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveStatus, compareCanary, replayInventory, cohorts, inventory } from '../public/ws/sprint/release-evidence.js';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flagRegister } from '../lib/release-flags.mjs';
import { projectKey, sprintDir } from '../lib/project.mjs';

test('a missing archived sprint does not hide other overdue flags', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hq-flag-register-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, sprintDir(1)));
  writeFileSync(join(root, sprintDir(1), projectKey() + '-123-release.md'),
    'HQ flag | legacy.csv | Ana | 2026-01-10 | pending | All tenants migrated | 2026-01-01');
  const result = await flagRegister(root, [2, 1], '2026-01-10');
  assert.deepEqual(result.unreadable, [sprintDir(2)]);
  assert.equal(result.flags[0].due, true);
});

test('archive checks compare original file bytes and reject edited inputs', async () => {
  const file = Buffer.from(JSON.stringify(inventory) + '\r\n');
  const digest = createHash('sha256').update(file).digest('hex');
  assert.match(await archiveStatus(file, digest), /matches/);
  assert.match(await archiveStatus(file, ''), /Unverified/);
  await assert.rejects(archiveStatus(file.subarray(0, -2), digest), /mismatch/);
  await assert.rejects(archiveStatus(undefined, digest), /original/);
});

test('the export mix can create a gap even with identical within-segment timeout rates', () => {
  const report = compareCanary(cohorts);
  assert.match(report, /different customer mix/);
  assert.match(report, /9.10% timed out/);
  assert.match(report, /1.90% timed out/);
  assert.match(report, /timed out 0.00 pp/);
  const pilot = [{ segment: 'large', pilot: [1000, 800, 200], control: [1000, 900, 100] }];
  assert.match(compareCanary(pilot), /timed out 10.00 pp/);
  assert.match(compareCanary([{ ...pilot[0], pilot: [8, 8, 0] }]), /small samples/);
  assert.throws(() => compareCanary([...pilot, ...pilot]), /unique/);
  assert.throws(() => compareCanary([{ ...pilot[0], pilot: [10, 8, 5] }]), /disjoint/);
});

test('Monday download has a known UI and unknown exporter after an out-of-band deployment', () => {
  const at = '2026-12-14T10:00:00Z';
  const before = JSON.stringify(inventory);
  const report = replayInventory(inventory, at);
  assert.match(report, /exporter · unknown/);
  assert.match(report, /ui · v7/);
  assert.match(replayInventory(inventory, '2026-12-14T08:00:00Z'), /exporter · v2/);
  assert.match(replayInventory(inventory, '2026-12-14T12:00:00Z'), /ui · unknown/);
  const plus = r => ({ ...inventory, receipts: [r, ...inventory.receipts] });
  const fresh = { ...inventory.receipts[0], id: 'r3', at, version: 'v3' };
  assert.match(replayInventory(plus(fresh), at), /exporter · v3/);
  assert.match(replayInventory(plus({ ...fresh, service: 'ui' }), at), /conflicting receipts/);
  assert.throws(() => replayInventory(plus({ ...fresh, environment: 'prod' }), at), /environment/);
  assert.throws(() => replayInventory(plus(inventory.receipts[0]), at), /IDs/);
  assert.throws(() => replayInventory(inventory, '2026-02-30T08:00:00Z'), /UTC/);
  assert.equal(JSON.stringify(inventory), before);
});
