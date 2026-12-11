// Ticket keys in text (project key DEMO from test/setup.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keysIn, leadingKey, keyRegex, parseKeys } from '../lib/keys.mjs';

test('keysIn: every mention once, in order, any case, in branches and paths', () => {
  assert.deepEqual(keysIn('DEMO-12 then demo-7, DEMO-12 again'), ['12', '7']);
  assert.deepEqual(keysIn('feature/DEMO-4094'), ['4094']);
  assert.deepEqual(keysIn('C:\\code\\_worktrees\\DEMO-4122-payment\\src'), ['4122']);
  assert.deepEqual(keysIn('OTHER-5 and DEMO-'), []);
  assert.deepEqual(keysIn(null), []);
});

test('leadingKey: only a key at the start counts', () => {
  assert.equal(leadingKey('  DEMO-4094: work on this'), '4094');
  assert.equal(leadingKey('Plan DEMO-4094'), null);
  assert.equal(leadingKey('DEMO-12abc'), null);
  assert.equal(leadingKey(undefined), null);
});

test('keyRegex: a number or a full key, never a longer key', () => {
  for (const key of ['4094', 'DEMO-4094']) {
    const re = keyRegex(key);
    assert.ok(re.test('feature/DEMO-4094'));
    assert.ok(re.test('demo-4094-hub'));
    assert.ok(!re.test('feature/DEMO-40941'));
  }
});

test('parseKeys: typed input to full keys', () => {
  assert.deepEqual(parseKeys('DEMO-12, 13 demo-14;DEMO-12 x OTHER-1'), ['DEMO-12', 'DEMO-13', 'DEMO-14']);
  assert.deepEqual(parseKeys(''), []);
});
