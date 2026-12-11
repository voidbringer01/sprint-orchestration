'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pastedLines } = require('../public/ws/notes/core/util.js');

test('pastedLines splits a pasted list into clean titles', () => {
  const text = ['- Two Sum', '* Valid Anagram', '• Group Anagrams', '1. Top K Frequent', '2) Product of Array', '[x] Done one', '- [ ] Open one', '', '   ', 'Plain line  '].join('\r\n');
  assert.deepEqual(pastedLines(text), [
    'Two Sum',
    'Valid Anagram',
    'Group Anagrams',
    'Top K Frequent',
    'Product of Array',
    'Done one',
    'Open one',
    'Plain line',
  ]);
});

test('pastedLines keeps dashes and numbers that are part of the text', () => {
  assert.deepEqual(pastedLines('3Sum\nRead-write lock\n2024 review'), ['3Sum', 'Read-write lock', '2024 review']);
});
