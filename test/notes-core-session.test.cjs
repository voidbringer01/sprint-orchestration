'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startSession, currentEntry, isFinished, reveal, skip, rate, undo, summary } = require('../public/ws/notes/core/session.js');

const entry = (itemId) => ({ collectionId: 't', itemId });
const QUEUE = [entry('a'), entry('b'), entry('c')];

test('a session walks through the queue', () => {
  let s = startSession(QUEUE);
  assert.deepEqual(currentEntry(s), entry('a'));
  assert.equal(s.revealed, false);
  s = reveal(s);
  assert.equal(s.revealed, true);
  s = rate(s, 'good', 't1');
  assert.deepEqual(currentEntry(s), entry('b'));
  assert.equal(s.revealed, false);
  s = rate(rate(s, 'easy', 't2'), 'hard', 't3');
  assert.equal(isFinished(s), true);
  assert.equal(currentEntry(s), null);
  assert.deepEqual(summary(s), { total: 3, again: 0, hard: 1, good: 1, easy: 1 });
});

test('startSession does not share the queue array with its caller', () => {
  const queue = [entry('a')];
  const s = rate(startSession(queue), 'again', 't1');
  assert.equal(queue.length, 1);
  assert.equal(s.queue.length, 2);
});

test('an item rated again comes back once at the end', () => {
  let s = startSession(QUEUE);
  s = rate(s, 'again', 't1');
  assert.deepEqual(s.queue.map((e) => e.itemId), ['a', 'b', 'c', 'a']);
  s = rate(rate(s, 'good', 't2'), 'good', 't3');
  assert.deepEqual(currentEntry(s), entry('a'));
  s = rate(s, 'again', 't4');
  assert.equal(s.queue.length, 4);
  assert.equal(isFinished(s), true);
  // The final rating per item is what the summary reports.
  assert.deepEqual(summary(s), { total: 3, again: 1, hard: 0, good: 2, easy: 0 });
});

test('undo steps back and takes a requeued entry with it', () => {
  let s = startSession(QUEUE);
  s = rate(s, 'again', 't1');
  s = undo(s);
  assert.deepEqual(s.queue.map((e) => e.itemId), ['a', 'b', 'c']);
  assert.equal(s.index, 0);
  assert.deepEqual(s.log, []);
  assert.deepEqual(s.requeued, []);
  // After undo the item can be requeued again.
  s = rate(s, 'again', 't2');
  assert.equal(s.queue.length, 4);
  assert.deepEqual(undo(startSession(QUEUE)), startSession(QUEUE));
});

test('skip drops the current entry without logging it', () => {
  let s = rate(startSession(QUEUE), 'good', 't1');
  s = skip(s);
  assert.deepEqual(s.queue.map((e) => e.itemId), ['a', 'c']);
  assert.deepEqual(currentEntry(s), entry('c'));
  s = undo(s);
  assert.deepEqual(currentEntry(s), entry('a'));
});
