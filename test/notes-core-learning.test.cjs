'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { Store } = require('../lib/ws/notes/core/store.cjs');
const { createHandlers } = require('../lib/ws/notes/core/handlers.cjs');

const tempDir = () => fsp.mkdtemp(path.join(os.tmpdir(), 'pa-learn-'));
const readJsonFile = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function freshStore() {
  const dir = await tempDir();
  const store = await new Store(dir).init();
  return { dir, store };
}

test('creates a learning track from a template with its core fields', async () => {
  const { dir, store } = await freshStore();
  const coll = await store.createCollection({ name: 'LeetCode', kind: 'learning', template: 'leetcode' });
  assert.equal(coll.kind, 'learning');
  assert.equal(coll.icon, 'book');
  assert.deepEqual(
    coll.fields.map((f) => f.id),
    ['title', 'section', 'difficulty', 'url', 'notes', 'links'],
  );
  assert.equal(coll.fields.find((f) => f.id === 'notes').markdown, true);
  assert.equal(coll.fields.find((f) => f.id === 'section').options[0].id, 'arrays-hashing');
  assert.equal(coll.fields.some((f) => f.type === 'status'), false);
  assert.deepEqual(coll.learning, { newPerDay: 3 });
  assert.deepEqual(coll.view, { sort: 'manual', groupBy: 'section', showClosed: false });
  assert.equal(coll.today, null);

  const reloaded = await new Store(dir).init();
  const again = reloaded.snapshot().collections.find((c) => c.id === coll.id);
  assert.equal(again.kind, 'learning');
  assert.deepEqual(again.learning, { newPerDay: 3 });
});

test('lists and topics do not gain learning settings', async () => {
  const { dir, store } = await freshStore();
  const todo = store.snapshot().collections.find((c) => c.id === 'todo');
  assert.equal('learning' in todo, false);
  await store.updateCollection('todo', { name: 'To-Do' });
  assert.equal('learning' in readJsonFile(path.join(dir, 'collections', 'todo', 'collection.json')), false);
});

test('templates only apply to their own kind', async () => {
  const { store } = await freshStore();
  const track = await store.createCollection({ name: 'X', kind: 'learning', template: 'tasks' });
  assert.deepEqual(track.fields.map((f) => f.id), ['title', 'section', 'notes', 'links']);
  const list = await store.createCollection({ name: 'Y', kind: 'list', template: 'leetcode' });
  assert.deepEqual(list.fields.map((f) => f.id), ['title']);
  assert.equal(list.kind, 'list');
});

test('core fields cannot be removed or retyped and a status field is refused', async () => {
  const { store } = await freshStore();
  const coll = await store.createCollection({ name: 'SD', kind: 'learning', template: 'system-design' });
  await assert.rejects(store.updateCollection(coll.id, { fields: coll.fields.filter((f) => f.id !== 'notes') }), /core field/);
  await assert.rejects(
    store.updateCollection(coll.id, { fields: coll.fields.map((f) => (f.id === 'section' ? { ...f, type: 'text' } : f)) }),
    /core field/,
  );
  await assert.rejects(
    store.updateCollection(coll.id, { fields: [...coll.fields, { id: 'state', name: 'State', type: 'status' }] }),
    /status/,
  );
  const { collection } = await store.updateCollection(coll.id, {
    fields: [...coll.fields.map((f) => (f.id === 'notes' ? { ...f, name: 'My notes' } : f)), { id: 'source', name: 'Source', type: 'text' }],
  });
  assert.equal(collection.fields.find((f) => f.id === 'notes').name, 'My notes');
  assert.ok(collection.fields.some((f) => f.id === 'source'));
});

test('newPerDay is clamped to 0..20 and falls back to 3', async () => {
  const { store } = await freshStore();
  const coll = await store.createCollection({ name: 'SD', kind: 'learning', template: 'system-design' });
  assert.equal((await store.updateCollection(coll.id, { learning: { newPerDay: 99 } })).collection.learning.newPerDay, 20);
  assert.equal((await store.updateCollection(coll.id, { learning: { newPerDay: -4 } })).collection.learning.newPerDay, 0);
  assert.equal((await store.updateCollection(coll.id, { learning: { newPerDay: 2.5 } })).collection.learning.newPerDay, 3);
  assert.equal((await store.updateCollection(coll.id, { learning: { newPerDay: 5 } })).collection.learning.newPerDay, 5);
});

test('a hand-edited track that lost a core field gets it back on load', async () => {
  const { dir, store } = await freshStore();
  const coll = await store.createCollection({ name: 'SD', kind: 'learning', template: 'system-design' });
  await store.flush();
  const file = path.join(dir, 'collections', coll.id, 'collection.json');
  const raw = readJsonFile(file);
  raw.fields = raw.fields.filter((f) => f.id === 'title');
  fs.writeFileSync(file, JSON.stringify(raw));
  const reloaded = await new Store(dir).init();
  const again = reloaded.snapshot().collections.find((c) => c.id === coll.id);
  assert.deepEqual(again.fields.map((f) => f.id).sort(), ['links', 'notes', 'section', 'title']);
});

test('deleting a section option leaves its items without a section', async () => {
  const { store } = await freshStore();
  const coll = await store.createCollection({ name: 'SD', kind: 'learning', template: 'system-design' });
  const item = await store.createItem(coll.id, { title: 'Sharding', section: 'patterns' });
  assert.equal(item.values.section, 'patterns');
  const fields = coll.fields.map((f) => (f.id === 'section' ? { ...f, options: f.options.filter((o) => o.id !== 'patterns') } : f));
  const { items } = await store.updateCollection(coll.id, { fields });
  assert.equal('section' in items[0].values, false);
});

test('template summaries expose the kind', async () => {
  const { store } = await freshStore();
  const handlers = createHandlers({ store, host: { getState: async () => store.snapshot() } });
  const { templates } = await handlers['app:getState']();
  assert.equal(templates.find((t) => t.id === 'leetcode').kind, 'learning');
  assert.equal(templates.find((t) => t.id === 'tasks').kind, null);
});

async function trackWithItem() {
  const { dir, store } = await freshStore();
  const coll = await store.createCollection({ name: 'SD', kind: 'learning', template: 'system-design' });
  const item = await store.createItem(coll.id, { title: 'Consistent hashing', section: 'patterns' });
  return { dir, store, coll, item };
}

test('new items carry no reviews key until they are reviewed', async () => {
  const { item } = await trackWithItem();
  assert.equal('reviews' in item, false);
});

test('records reviews in order and persists them', async () => {
  const { dir, store, coll, item } = await trackWithItem();
  const first = await store.addReview(coll.id, item.id, 'good');
  assert.equal(first.reviews.length, 1);
  assert.equal(first.reviews[0].rating, 'good');
  assert.ok(!Number.isNaN(Date.parse(first.reviews[0].at)));
  const second = await store.addReview(coll.id, item.id, 'hard');
  assert.deepEqual(second.reviews.map((r) => r.rating), ['good', 'hard']);
  assert.ok(second.updatedAt >= item.updatedAt);

  const reloaded = await new Store(dir).init();
  assert.deepEqual(reloaded.snapshot().items[coll.id][0].reviews, second.reviews);
});

test('rejects unknown ratings and reviews outside learning tracks', async () => {
  const { store, coll, item } = await trackWithItem();
  await assert.rejects(store.addReview(coll.id, item.id, 'great'), /Unknown rating/);
  const task = await store.createItem('todo', { title: 'A task' });
  await assert.rejects(store.addReview('todo', task.id, 'good'), /learning track/);
});

test('undoReview removes exactly the review with that timestamp', async () => {
  const { store, coll, item } = await trackWithItem();
  const reviewed = await store.addReview(coll.id, item.id, 'good');
  await assert.rejects(store.undoReview(coll.id, item.id, '2000-01-01T00:00:00.000Z'), /not found/);
  const undone = await store.undoReview(coll.id, item.id, reviewed.reviews[0].at);
  assert.equal('reviews' in undone, false);
});

test('invalid review entries are dropped on load and the rest is sorted', async () => {
  const { dir, store, coll, item } = await trackWithItem();
  await store.flush();
  const file = path.join(dir, 'collections', coll.id, 'items.json');
  const doc = readJsonFile(file);
  doc.items[0].reviews = [
    { at: '2026-10-07T10:00:00.000Z', rating: 'easy' },
    { at: 'nope', rating: 'good' },
    { at: '2026-10-05T10:00:00.000Z', rating: 'great' },
    'junk',
    { at: '2026-10-04T10:00:00.000Z', rating: 'good' },
  ];
  fs.writeFileSync(file, JSON.stringify(doc));
  const reloaded = await new Store(dir).init();
  assert.deepEqual(reloaded.snapshot().items[coll.id].find((i) => i.id === item.id).reviews, [
    { at: '2026-10-04T10:00:00.000Z', rating: 'good' },
    { at: '2026-10-07T10:00:00.000Z', rating: 'easy' },
  ]);
});

test('review history survives a move to another list and back', async () => {
  const { store, coll, item } = await trackWithItem();
  await store.addReview(coll.id, item.id, 'good');
  const moved = await store.transferItem(coll.id, item.id, 'todo');
  assert.equal(moved.reviews.length, 1);
  const back = await store.transferItem('todo', item.id, coll.id);
  assert.equal(back.reviews.length, 1);
  assert.equal((await store.addReview(coll.id, item.id, 'easy')).reviews.length, 2);
});

test('createItems adds several entries in order with one call', async () => {
  const { dir, store, coll, item } = await trackWithItem();
  const created = await store.createItems(
    coll.id,
    [{ title: 'Sharding', section: 'patterns' }, { title: 'CAP theorem', section: 'core-concepts' }],
    { index: 1 },
  );
  assert.deepEqual(created.map((i) => i.values.title), ['Sharding', 'CAP theorem']);
  assert.equal(new Set(created.map((i) => i.id)).size, 2);
  assert.deepEqual(store.snapshot().items[coll.id].map((i) => i.values.title), ['Consistent hashing', 'Sharding', 'CAP theorem']);
  assert.deepEqual(await store.createItems(coll.id, []), []);
  await store.flush();
  assert.equal(readJsonFile(path.join(dir, 'collections', coll.id, 'items.json')).items.length, 3);
  assert.ok(item.id);
});

test('createItems applies the defaults of an ordinary list', async () => {
  const { store } = await freshStore();
  const [task] = await store.createItems('todo', [{ title: 'From a paste' }]);
  assert.equal(task.values.status, 'todo');
  assert.match(task.values.planned, /^\d{4}-\d{2}-\d{2}$/);
});

test('review and bulk-create channels reach the store', async () => {
  const { store, coll, item } = await trackWithItem();
  const handlers = createHandlers({ store, host: {} });
  const reviewed = await handlers['review:add'](coll.id, item.id, 'good');
  assert.equal(reviewed.reviews.length, 1);
  const undone = await handlers['review:undo'](coll.id, item.id, reviewed.reviews[0].at);
  assert.equal('reviews' in undone, false);
  const created = await handlers['item:createMany'](coll.id, [{ title: 'A' }, { title: 'B' }], { index: 0 });
  assert.equal(created.length, 2);
});
