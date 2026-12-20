import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundaryCases, readLimit } from '../public/ws/sprint/boundary.js';

const rows = limit => boundaryCases(limit).cases.map(c => [c.name, c.suggested]);
const dates = limit => rows({ kind: 'dates', what: 'Orders', ...limit }).map(([name, suggested]) => [/dated (.*?), range/.exec(name)[1], suggested]);

test('a page size of 50 is tried with 0, 1, 49, 50 and 51 matches; what nothing found shows is left to the person', () => {
  assert.deepEqual(rows({ kind: 'page', what: 'matches', size: '50' }), [
    ['Number of matches: 0, page size 50', ''],
    ['Number of matches: 1, page size 50', '1 page, 1 on it'],
    ['Number of matches: 49, page size 50', '1 page, 49 on it'],
    ['Number of matches: 50, page size 50', '1 page, 50 on it'],
    ['Number of matches: 51, page size 50', '2 pages, 50 on the first and 1 on the second'],
  ]);
  assert.equal(rows({ kind: 'page', what: 'matches', size: '1' }).length, 3);
});

test('counts: around each limit; outside it, and for none when no smallest is stated, HQ suggests nothing', () => {
  const numbers = limit => rows({ kind: 'count', what: 'files', ...limit }).map(([name, suggested]) => [Number(/: (\d+),/.exec(name)[1]), suggested]);
  assert.deepEqual(numbers({ max: '10' }), [[0, ''], [1, 'Accepted'], [9, 'Accepted'], [10, 'Accepted'], [11, '']]);
  assert.deepEqual(numbers({ min: '2', max: '3' }), [[0, ''], [1, ''], [2, 'Accepted'], [3, 'Accepted'], [4, '']]);
  assert.deepEqual(numbers({ min: '0', max: '1' }), [[0, 'Accepted'], [1, 'Accepted'], [2, '']]);
  assert.equal(rows({ kind: 'count', what: 'files', min: '2', max: '3' })[0][0], 'Number of files: 0, at least 2 and at most 3');
});

test('date ranges: the day before, both edges and the day after, with the last date in or out; month ends, leap days and clock changes', () => {
  assert.deepEqual(dates({ from: '2026-03-01', to: '2026-03-31', end: 'included' }), [
    ['2026-02-28 at 23:59', 'Not in the result'], ['2026-03-01 at 00:00', 'In the result'], ['2026-03-31 at 23:59', 'In the result'], ['2026-04-01 at 00:00', 'Not in the result']]);
  assert.deepEqual(dates({ from: '2026-03-01', to: '2026-03-31', end: 'not included' }).slice(2), [['2026-03-30 at 23:59', 'In the result'], ['2026-03-31 at 00:00', 'Not in the result']]);
  assert.deepEqual(dates({ from: '2028-02-01', to: '2028-03-01', end: 'included' }).map(r => r[0]),
    ['2028-01-31 at 23:59', '2028-02-01 at 00:00', '2028-02-29 (leap day)', '2028-03-01 at 23:59', '2028-03-02 at 00:00']);
  assert.deepEqual(dates({ from: '2028-01-01', to: '2028-02-28', end: 'included' }).slice(2).map(r => r[0]), ['2028-02-28 at 23:59', '2028-02-29 at 00:00']);
  assert.deepEqual(dates({ from: '2026-03-29', to: '2026-03-29', end: 'included' }).map(r => r[0]),
    ['2026-03-28 at 23:59', '2026-03-29 at 00:00', '2026-03-29 at 23:59', '2026-03-30 at 00:00'], 'a day of 23 hours in much of Europe moves no date');
});

test('an unclear limit gives a question, never cases', () => {
  for (const limit of [{}, { kind: 'page', size: '50' }, { kind: 'page', what: 'matches' }, { kind: 'page', what: 'matches', size: '0' }, { kind: 'count', what: 'files' }, { kind: 'count', what: 'files', max: '2.5' },
    { kind: 'count', what: 'files', min: '5', max: '2' }, { kind: 'dates', what: 'Orders', from: '2026-01-01', to: '2026-01-31' }, { kind: 'dates', what: 'Orders', from: '2026-02-30', to: '2026-03-31', end: 'included' },
    { kind: 'dates', what: 'Orders', from: '2026-02-01', to: '2026-02-01', end: 'not included' }]) {
    const { cases, error } = boundaryCases(limit);
    assert.deepEqual([cases, typeof error], [undefined, 'string'], JSON.stringify(limit));
  }
});

test('a limit is read from a criterion only when it states exactly one', () => {
  const read = { 'The order list has a page size of 50': { kind: 'page', size: '50' }, 'Shows up to 50 matches per page.': { kind: 'page', size: '50' }, 'Results come in **pages of 25**': { kind: 'page', size: '25' },
    'An upload has at most 10 files': { kind: 'count', max: '10' }, 'Needs at least 2 approvals': { kind: 'count', min: '2' },
    'Orders from 2026-03-01 to 2026-03-31 are in the export': { kind: 'dates', from: '2026-03-01', to: '2026-03-31' }, 'between 2026-03-01 and 2026-03-31': { kind: 'dates', from: '2026-03-01', to: '2026-03-31' } };
  for (const [text, limit] of Object.entries(read)) assert.deepEqual(readLimit(text), limit, text);
  for (const text of ['The export button shows only for users who may export', 'The list is paged', 'A customer with 86 orders has 86 order rows', 'At least 2 letters and at most 5 files', 'Pages of 50, at most 1000 in all', 'between 1 and 10 rows',
    'at most 10,000 rows', '10,000 rows per page', 'at most 2.5 seconds', 'up to 50 % of them', 'valid up to 2026-03-31', 'up to 50-100 rows', 'decided on 2026-01-01, changed on 2026-02-01']) assert.equal(readLimit(text), null, text);
});
