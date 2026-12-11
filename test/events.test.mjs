// Event log: append, read with filters, month files, a partial last line, listeners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, appendFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventLog } from '../lib/runtime/events.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-events-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'events');
};

test('append fills in the time and writes one file per month; read is newest first', async t => {
  const dir = tempDir(t);
  let clock = new Date('2026-11-30T23:59:00Z');
  const log = createEventLog({ dir, now: () => clock });
  await log.append({ kind: 'hq.ticket.status', key: 'DEMO-1', text: 'Status → in progress' });
  clock = new Date('2026-12-01T08:00:00Z');
  const second = await log.append({ kind: 'pr.approved', key: 'DEMO-2', text: 'PR #4 approved' });
  assert.equal(second.at, '2026-12-01T08:00:00.000Z');
  assert.deepEqual(readdirSync(dir).sort(), ['2026-11.jsonl', '2026-12.jsonl']);
  assert.deepEqual((await log.read()).map(e => e.key), ['DEMO-2', 'DEMO-1']);
});

test('read filters by since, key and kinds, and caps at limit', async t => {
  const log = createEventLog({ dir: tempDir(t) });
  await log.append({ at: '2026-10-05T10:00:00.000Z', kind: 'ci.failed', key: 'DEMO-1', text: 'a' });
  await log.append({ at: '2026-12-02T10:00:00.000Z', kind: 'ci.passed', key: 'DEMO-1', text: 'b' });
  await log.append({ at: '2026-12-03T10:00:00.000Z', kind: 'ci.failed', key: 'DEMO-2', text: 'c' });
  assert.deepEqual((await log.read({ since: '2026-12-01T00:00:00.000Z' })).map(e => e.text), ['c', 'b']);
  assert.deepEqual((await log.read({ key: 'DEMO-1' })).map(e => e.text), ['b', 'a']);
  assert.deepEqual((await log.read({ kinds: ['ci.failed'] })).map(e => e.text), ['c', 'a']);
  assert.deepEqual((await log.read({ limit: 1 })).map(e => e.text), ['c']);
});

test('read skips a partial line, and a missing folder reads as no events', async t => {
  const dir = tempDir(t);
  const log = createEventLog({ dir });
  assert.deepEqual(await log.read(), []);
  await log.append({ at: '2026-12-02T10:00:00.000Z', kind: 'ci.passed', text: 'whole' });
  appendFileSync(join(dir, '2026-12.jsonl'), '{"at":"2026-12-02T11:00');
  assert.deepEqual((await log.read()).map(e => e.text), ['whole']);
});

test('appends keep their order, a bad kind is refused, listeners get each event', async t => {
  const log = createEventLog({ dir: tempDir(t) });
  const seen = [];
  const off = log.on(e => seen.push(e.text));
  const offBroken = log.on(() => { throw new Error('a closed page'); });
  await assert.rejects(log.append({ kind: 'Not a kind', text: 'x' }), /Not an event kind/);
  await log.append({ kind: 'hq.test', text: '0' });
  offBroken();
  await Promise.all(Array.from({ length: 19 }, (_, i) => log.append({ kind: 'hq.test', text: String(i + 1) })));
  assert.deepEqual(seen, Array.from({ length: 20 }, (_, i) => String(i)));
  off();
  await log.append({ kind: 'hq.test', text: 'after off' });
  assert.equal(seen.length, 20);
  assert.equal((await log.read()).length, 21);
});
