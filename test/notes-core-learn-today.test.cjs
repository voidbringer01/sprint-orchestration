'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrder, learnToday, trackStats } = require('../public/ws/notes/core/scheduler.js');

const at = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
};
const item = (id, section, ...reviews) => {
  const it = { id, values: section ? { section } : {} };
  if (reviews.length) it.reviews = reviews.map(([day, rating]) => ({ at: at(day), rating }));
  return it;
};
const track = (newPerDay) => {
  const t = {
    fields: [
      { id: 'title', type: 'text', primary: true },
      { id: 'section', type: 'select', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
    ],
  };
  if (newPerDay !== undefined) t.learning = { newPerDay };
  return t;
};

const TODAY = '2026-10-10';
// List order is deliberately not plan order.
const ITEMS = [
  item('F', null),
  item('E', 'b'),
  item('A', 'b', ['2026-10-07', 'good']), // due today
  item('D', 'a'),
  item('B', 'a', ['2026-10-01', 'good']), // due 2026-10-04, overdue
  item('C', 'a', ['2026-10-09', 'again']), // due today, weakest rating
  item('G', 'a'),
  item('H', 'a', ['2026-10-10', 'good']), // first studied today, not due
];
const ids = (list) => list.map((i) => i.id);

test('planOrder follows section order, then list order, section-less last', () => {
  assert.deepEqual(ids(planOrder(track(), ITEMS)), ['D', 'B', 'C', 'G', 'H', 'E', 'A', 'F']);
});

test('due items are sorted by overdue days, then weakest rating, then plan order', () => {
  assert.deepEqual(ids(learnToday(track(3), ITEMS, TODAY).due), ['B', 'C', 'A']);
});

test('new items follow plan order and the budget shrinks by items first studied today', () => {
  assert.deepEqual(ids(learnToday(track(3), ITEMS, TODAY).fresh), ['D', 'G']);
  assert.deepEqual(ids(learnToday(track(1), ITEMS, TODAY).fresh), []);
  assert.deepEqual(ids(learnToday(track(0), ITEMS, TODAY).fresh), []);
  assert.deepEqual(ids(learnToday(track(20), ITEMS, TODAY).fresh), ['D', 'G', 'E', 'F']);
});

test('newPerDay defaults to 3 when the collection has no learning settings', () => {
  assert.deepEqual(ids(learnToday(track(), ITEMS, TODAY).fresh), ['D', 'G']);
});

test('an empty track has nothing due and nothing new', () => {
  assert.deepEqual(learnToday(track(3), [], TODAY), { due: [], fresh: [] });
});

test('trackStats counts studied, solid and due items', () => {
  assert.deepEqual(trackStats(ITEMS, TODAY), { total: 8, studied: 4, solid: 0, due: 3 });
  const solid = item('S', 'a', ['2026-09-01', 'good'], ['2026-09-04', 'good'], ['2026-09-11', 'good']); // interval 16, due 2026-09-27
  assert.deepEqual(trackStats([solid], TODAY), { total: 1, studied: 1, solid: 1, due: 1 });
});
