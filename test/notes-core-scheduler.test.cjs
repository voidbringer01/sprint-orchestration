'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { schedule, previewIntervals, CONFIG, RATINGS } = require('../public/ws/notes/core/scheduler.js');

// Local noon by default, so the calendar day is the same in every time zone.
const at = (day, hour = 12) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour).toISOString();
};
const log = (...entries) => entries.map(([day, rating, hour]) => ({ at: at(day, hour), rating }));

test('an item without reviews is new and never due', () => {
  const expected = { state: 'new', intervalDays: 0, due: null, isDue: false, lastRating: null, lastDay: null, firstDay: null, reviewCount: 0 };
  assert.deepEqual(schedule([], '2026-10-04'), expected);
  assert.deepEqual(schedule(undefined, '2026-10-04'), expected);
});

test('the first review sets the interval by rating', () => {
  for (const [rating, days, due] of [
    ['again', 1, '2026-10-02'],
    ['hard', 2, '2026-10-03'],
    ['good', 3, '2026-10-04'],
    ['easy', 7, '2026-10-08'],
  ]) {
    const s = schedule(log(['2026-10-01', rating]), '2026-10-01');
    assert.equal(s.intervalDays, days, rating);
    assert.equal(s.due, due, rating);
    assert.equal(s.state, 'learning', rating);
    assert.equal(s.isDue, false, rating);
    assert.equal(s.lastRating, rating);
    assert.equal(s.firstDay, '2026-10-01');
    assert.equal(s.lastDay, '2026-10-01');
  }
});

test('good reviews on schedule grow 3, 7, 16, 37 and stop at the cap', () => {
  const reviews = [];
  const expected = [
    ['2026-10-01', 3, '2026-10-04'],
    ['2026-10-04', 7, '2026-10-11'],
    ['2026-10-11', 16, '2026-10-27'],
    ['2026-10-27', 37, '2026-12-03'],
    ['2026-12-03', 60, '2027-02-01'],
  ];
  for (const [day, interval, due] of expected) {
    reviews.push(...log([day, 'good']));
    const s = schedule(reviews, day);
    assert.equal(s.intervalDays, interval, day);
    assert.equal(s.due, due, day);
  }
  assert.equal(CONFIG.maxInterval, 60);
  assert.equal(schedule(reviews, '2026-12-03').reviewCount, 5);
});

test('later reviews: again resets, hard grows slightly, easy grows fastest', () => {
  const base = log(['2026-10-01', 'good']); // interval 3, due 2026-10-04
  assert.equal(schedule([...base, ...log(['2026-10-04', 'again'])], '2026-10-04').intervalDays, 1);
  assert.equal(schedule([...base, ...log(['2026-10-04', 'hard'])], '2026-10-04').intervalDays, 4);
  assert.equal(schedule([...base, ...log(['2026-10-04', 'easy'])], '2026-10-04').intervalDays, 11);
  const two = [...base, ...log(['2026-10-04', 'good'])]; // interval 7
  assert.equal(schedule([...two, ...log(['2026-10-11', 'hard'])], '2026-10-11').intervalDays, 8);
});

test('only the last review of a day counts', () => {
  const s = schedule(log(['2026-10-01', 'good', 9], ['2026-10-01', 'again', 18]), '2026-10-01');
  assert.equal(s.intervalDays, 1);
  assert.equal(s.lastRating, 'again');
  assert.equal(s.reviewCount, 1);
});

test('reviewing early cannot inflate the interval', () => {
  // easy -> 7 days; reviewed again after only 2 days: base is 2, not 7
  const s = schedule(log(['2026-10-01', 'easy'], ['2026-10-03', 'good']), '2026-10-03');
  assert.equal(s.intervalDays, 5);
  assert.equal(s.due, '2026-10-08');
});

test('reviewing late gives no bonus', () => {
  const s = schedule(log(['2026-10-01', 'good'], ['2026-10-20', 'good']), '2026-10-20');
  assert.equal(s.intervalDays, 7);
});

test('state is solid from an interval of 14 days', () => {
  const two = log(['2026-10-01', 'good'], ['2026-10-04', 'good']);
  assert.equal(schedule(two, '2026-10-04').state, 'learning');
  const three = [...two, ...log(['2026-10-11', 'good'])];
  assert.equal(schedule(three, '2026-10-11').state, 'solid');
  assert.equal(CONFIG.solidAt, 14);
});

test('an item is due on and after its due date', () => {
  const reviews = log(['2026-10-01', 'good']);
  assert.equal(schedule(reviews, '2026-10-03').isDue, false);
  assert.equal(schedule(reviews, '2026-10-04').isDue, true);
  assert.equal(schedule(reviews, '2026-10-09').isDue, true);
});

test('invalid entries are ignored and order does not matter', () => {
  const reviews = [
    { at: at('2026-10-04'), rating: 'good' },
    { at: 'not a date', rating: 'good' },
    { at: at('2026-10-02'), rating: 'great' },
    null,
    { at: at('2026-10-01'), rating: 'good' },
  ];
  const s = schedule(reviews, '2026-10-04');
  assert.equal(s.reviewCount, 2);
  assert.equal(s.intervalDays, 7);
  assert.equal(s.firstDay, '2026-10-01');
});

test('a clock that moved backwards does not break the schedule', () => {
  const s = schedule(log(['2026-10-05', 'good']), '2026-10-03');
  assert.equal(s.isDue, false);
  const p = previewIntervals(log(['2026-10-05', 'good']), '2026-10-03');
  for (const rating of RATINGS) assert.ok(p[rating] >= 1, rating);
});

test('previewIntervals shows what each rating would produce today', () => {
  assert.deepEqual(previewIntervals([], '2026-10-01'), { again: 1, hard: 2, good: 3, easy: 7 });
  assert.deepEqual(previewIntervals(log(['2026-10-01', 'good']), '2026-10-04'), { again: 1, hard: 4, good: 7, easy: 11 });
  // A review given earlier today is replaced, not compounded.
  assert.deepEqual(previewIntervals(log(['2026-10-01', 'easy']), '2026-10-01'), { again: 1, hard: 2, good: 3, easy: 7 });
});
