import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareCanary, replayInventory, cohorts, inventory } from '../public/ws/sprint/release-evidence.js';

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
