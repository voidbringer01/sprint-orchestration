'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { Store, normalizeFields } = require('../lib/ws/notes/core/store.cjs');
const backup = require('../lib/ws/notes/core/backup.cjs');
const { classifyLink } = require('../lib/ws/notes/core/handlers.cjs');

const tempDir = () => fsp.mkdtemp(path.join(os.tmpdir(), 'pa-test-'));
const readJsonFile = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function freshStore() {
  const dir = await tempDir();
  const store = await new Store(dir).init();
  return { dir, store };
}

test('seeds the default lists and the meetings topic on first start', async () => {
  const { dir, store } = await freshStore();
  const { collections } = store.snapshot();
  assert.deepEqual(
    collections.map((c) => c.id),
    ['todo', 'research', 'questions-team', 'technical', 'project-meetings'],
  );
  assert.ok(fs.existsSync(path.join(dir, 'workspace.json')));
  assert.ok(fs.existsSync(path.join(dir, 'README.txt')));
  const meetings = collections.find((c) => c.id === 'project-meetings');
  assert.equal(meetings.kind, 'topic');
  assert.deepEqual(
    meetings.fields.map((f) => f.name),
    ['Topic', 'Description', 'Meeting', 'Date', 'Asked by', 'Responsible', 'Status', 'History / Answers', 'Documents'],
  );
  assert.deepEqual(readJsonFile(path.join(dir, 'collections', 'todo', 'items.json')), { formatVersion: 1, items: [] });
});

test('does not re-seed a workspace whose lists were all deleted', async () => {
  const { dir, store } = await freshStore();
  for (const c of store.snapshot().collections) await store.deleteCollection(c.id);
  const again = await new Store(dir).init();
  assert.equal(again.snapshot().collections.length, 0);
  assert.equal(fs.readdirSync(path.join(dir, '.trash', 'collections')).length, 5);
});

test('creates entries with defaults, sanitizes input and persists', async () => {
  const { dir, store } = await freshStore();
  const item = await store.createItem('todo', { title: '  Prepare kickoff meeting \n ', priority: 'high', bogus: 'x' });
  assert.equal(item.values.title, 'Prepare kickoff meeting');
  assert.equal(item.values.status, 'todo');
  assert.match(item.values.planned, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(item.values.priority, 'high');
  assert.equal('bogus' in item.values, false);
  assert.equal(item.closedAt, null);

  const reloaded = await new Store(dir).init();
  assert.deepEqual(reloaded.snapshot().items.todo, [item]);
});

test('inserts new entries at the requested position', async () => {
  const { store } = await freshStore();
  await store.createItem('technical', { title: 'a' });
  await store.createItem('technical', { title: 'b' });
  await store.createItem('technical', { title: 'c' }, { index: 99 });
  assert.deepEqual(
    store.snapshot().items.technical.map((i) => i.values.title),
    ['b', 'a', 'c'],
  );
});

test('tracks status changes and the closed state', async () => {
  const { store } = await freshStore();
  const item = await store.createItem('questions-team', { title: 'Can we batch orders?' });
  const answered = await store.updateItem('questions-team', item.id, { status: 'answered', answer: 'Yes, up to 50.' });
  assert.ok(answered.closedAt);
  assert.deepEqual(
    answered.activity.map((a) => [a.field, a.from, a.to]),
    [['status', 'open', 'answered']],
  );
  const unchanged = await store.updateItem('questions-team', item.id, { status: 'answered' });
  assert.equal(unchanged.activity.length, 1);
  assert.equal(unchanged.updatedAt, answered.updatedAt);
  const reopened = await store.updateItem('questions-team', item.id, { status: 'open' });
  assert.equal(reopened.closedAt, null);
  assert.equal(reopened.activity.length, 2);
});

test('drops invalid values instead of storing them', async () => {
  const { store } = await freshStore();
  const item = await store.createItem('todo', { title: 'x' });
  const updated = await store.updateItem('todo', item.id, { status: 'nope', planned: 'tomorrow', priority: 'urgent', notes: '   ' });
  assert.equal('status' in updated.values, false);
  assert.equal('planned' in updated.values, false);
  assert.equal('priority' in updated.values, false);
  assert.equal('notes' in updated.values, false);
});

test('coalesces rapid writes and ends with the latest state on disk', async () => {
  const { dir, store } = await freshStore();
  const item = await store.createItem('technical', { title: 'v0' });
  await Promise.all(Array.from({ length: 25 }, (_, n) => store.updateItem('technical', item.id, { title: `v${n + 1}` })));
  await store.flush();
  const onDisk = readJsonFile(path.join(dir, 'collections', 'technical', 'items.json'));
  assert.equal(onDisk.items[0].values.title, 'v25');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'collections', 'technical')).filter((f) => f.endsWith('.tmp')), []);
});

test('deleted entries go to trash.json and can be restored in place', async () => {
  const { dir, store } = await freshStore();
  const a = await store.createItem('research', { title: 'a' });
  await store.createItem('research', { title: 'b' });
  const result = await store.deleteItem('research', a.id);
  assert.deepEqual(result, { id: a.id, index: 1 });
  assert.equal(readJsonFile(path.join(dir, 'collections', 'research', 'trash.json')).items[0].id, a.id);
  const restored = await store.restoreItem('research', a.id, result.index);
  assert.equal(restored.id, a.id);
  assert.deepEqual(
    store.snapshot().items.research.map((i) => i.values.title),
    ['b', 'a'],
  );
  assert.deepEqual(readJsonFile(path.join(dir, 'collections', 'research', 'trash.json')).items, []);
});

test('moves entries to a new position', async () => {
  const { store } = await freshStore();
  const c = await store.createItem('todo', { title: 'c' });
  await store.createItem('todo', { title: 'b' });
  await store.createItem('todo', { title: 'a' });
  const order = await store.moveItem('todo', c.id, 0);
  assert.equal(order[0], c.id);
  assert.deepEqual(
    store.snapshot().items.todo.map((i) => i.values.title),
    ['c', 'a', 'b'],
  );
});

test('creates topics from templates with unique, Windows-safe folder names', async () => {
  const { store } = await freshStore();
  const topic = await store.createCollection({ name: 'Project Meetings', kind: 'topic', template: 'qa-tracker' });
  assert.equal(topic.id, 'project-meetings-2');
  assert.equal(topic.kind, 'topic');
  assert.equal(topic.fields.find((f) => f.type === 'status').options.length, 4);
  const reserved = await store.createCollection({ name: 'CON' });
  assert.equal(reserved.id, 'con-list');
  assert.deepEqual(reserved.fields.map((f) => f.id), ['title']);
});

test('converts values when a field changes type', async () => {
  const { store } = await freshStore();
  const one = await store.createItem('project-meetings', { title: 'Batching', meeting: 'Weekly sync' });
  const two = await store.createItem('project-meetings', { title: 'Auth', meeting: 'Kickoff' });
  const { fields } = store.snapshot().collections.find((c) => c.id === 'project-meetings');

  const asSelect = fields.map((f) => (f.id === 'meeting' ? { ...f, type: 'select', options: [] } : f));
  const result = await store.updateCollection('project-meetings', { fields: asSelect });
  const meeting = result.collection.fields.find((f) => f.id === 'meeting');
  assert.deepEqual(meeting.options.map((o) => o.label).sort(), ['Kickoff', 'Weekly sync']);
  const items = store.snapshot().items['project-meetings'];
  assert.equal(meeting.options.find((o) => o.id === items.find((i) => i.id === one.id).values.meeting).label, 'Weekly sync');

  const backToText = result.collection.fields.map((f) => (f.id === 'meeting' ? { ...f, type: 'text' } : f));
  await store.updateCollection('project-meetings', { fields: backToText });
  const after = store.snapshot().items['project-meetings'];
  assert.equal(after.find((i) => i.id === two.id).values.meeting, 'Kickoff');
});

test('removing a status option resets entries to the default status', async () => {
  const { store } = await freshStore();
  const item = await store.createItem('project-meetings', { title: 'x', status: 'waiting' });
  const { fields } = store.snapshot().collections.find((c) => c.id === 'project-meetings');
  const withoutWaiting = fields.map((f) => (f.type === 'status' ? { ...f, options: f.options.filter((o) => o.id !== 'waiting') } : f));
  const { items } = await store.updateCollection('project-meetings', { fields: withoutWaiting });
  assert.equal('status' in items.find((i) => i.id === item.id).values, false);
});

test('normalizes field definitions', () => {
  const fields = normalizeFields([
    { name: 'Notes', type: 'longtext' },
    { name: 'Notes', type: 'weird' },
    { name: 'State', type: 'status', options: [{ label: 'Only' }] },
    { name: 'Second state', type: 'status', options: [{ label: 'A', closed: true }] },
  ]);
  // Unknown types become text; the first text field becomes the title.
  assert.deepEqual(fields.map((f) => [f.id, f.type, !!f.primary]), [
    ['notes', 'longtext', false],
    ['notes-2', 'text', true],
    ['state', 'status', false],
    ['second-state', 'select', false],
  ]);
  const state = fields.find((f) => f.id === 'state');
  assert.equal(state.options.filter((o) => o.closed).length, 1);
  assert.equal(state.options.filter((o) => !o.closed).length, 1);

  const withoutText = normalizeFields([{ name: 'Done?', type: 'checkbox' }]);
  assert.deepEqual(withoutText.map((f) => [f.id, f.type, !!f.primary]), [
    ['title', 'text', true],
    ['done', 'checkbox', false],
  ]);
});

test('checklist fields store clean items and convert to and from text', async () => {
  const { store } = await freshStore();
  const { fields } = store.snapshot().collections.find((c) => c.id === 'technical');
  const withChecklist = [...fields, { name: 'Steps', type: 'checklist' }];
  await store.updateCollection('technical', { fields: withChecklist });
  const coll = store.snapshot().collections.find((c) => c.id === 'technical');
  const steps = coll.fields.find((f) => f.name === 'Steps');
  assert.equal(steps.type, 'checklist');

  const item = await store.createItem('technical', {
    title: 'VPN for the vendor',
    steps: [{ id: 'a', text: '  Request access \n' }, { id: 'a', text: 'Test login', done: 1 }, { text: '   ' }, 'junk'],
  });
  assert.deepEqual(
    item.values.steps.map((s) => [s.text, s.done]),
    [['Request access', false], ['Test login', true]],
  );
  assert.notEqual(item.values.steps[0].id, item.values.steps[1].id); // duplicate ids are repaired
  assert.ok(item.values.steps[1].doneAt);
  assert.equal('doneAt' in item.values.steps[0], false);

  // checklist -> long text -> checklist keeps text and done state
  const toText = coll.fields.map((f) => (f.id === 'steps' ? { ...f, type: 'longtext' } : f));
  await store.updateCollection('technical', { fields: toText });
  assert.equal(store.snapshot().items.technical[0].values.steps, '[ ] Request access\n[x] Test login');
  const back = toText.map((f) => (f.id === 'steps' ? { ...f, type: 'checklist' } : f));
  await store.updateCollection('technical', { fields: back });
  assert.deepEqual(
    store.snapshot().items.technical[0].values.steps.map((s) => [s.text, s.done]),
    [['Request access', false], ['Test login', true]],
  );

  // Plain notes become one item per line, list markers are dropped.
  const notes = store.snapshot().collections.find((c) => c.id === 'technical').fields.find((f) => f.id === 'details');
  await store.updateItem('technical', item.id, { details: '- call the vendor\n* send connectivity sheet\n\n[X] book room' });
  const detailsAsChecklist = store.snapshot().collections.find((c) => c.id === 'technical').fields.map((f) => (f.id === notes.id ? { ...f, type: 'checklist' } : f));
  await store.updateCollection('technical', { fields: detailsAsChecklist });
  assert.deepEqual(
    store.snapshot().items.technical[0].values.details.map((s) => [s.text, s.done]),
    [['call the vendor', false], ['send connectivity sheet', false], ['book room', true]],
  );
});

test('checklists move along when an entry changes list', async () => {
  const { store } = await freshStore();
  const a = await store.createCollection({ name: 'Garden', kind: 'topic', template: 'notes' });
  const b = await store.createCollection({ name: 'Other', kind: 'topic', template: 'notes' });
  await store.updateCollection(a.id, { fields: [...a.fields, { name: 'Checklist', type: 'checklist' }] });
  await store.updateCollection(b.id, { fields: [...b.fields, { name: 'To check', type: 'checklist' }] });
  const item = await store.createItem(a.id, { title: 'Vendor', checklist: [{ text: 'one' }, { text: 'two', done: true }] });
  const moved = await store.transferItem(a.id, item.id, b.id);
  assert.deepEqual(moved.values['to-check'].map((s) => s.text), ['one', 'two']); // matched by type

  const plain = await store.createItem(a.id, { title: 'No checklist target', checklist: [{ text: 'three' }] });
  const intoTodo = await store.transferItem(a.id, plain.id, 'todo');
  assert.match(intoTodo.values.notes, /Checklist:\n\[ \] three/); // kept as text
});

test('attaches, resolves and detaches documents', async () => {
  const { dir, store } = await freshStore();
  const source = path.join(await tempDir(), 'spec.pdf');
  fs.writeFileSync(source, 'pdf');
  const item = await store.createItem('research', { title: 'Payments API' });

  const first = await store.attachFiles('research', item.id, 'links', [source]);
  const second = await store.attachFiles('research', item.id, 'links', [source, path.dirname(source)]);
  const docs = second.item.values.links;
  assert.deepEqual(docs.map((d) => [d.kind, d.name]), [
    ['file', 'spec.pdf'],
    ['file', 'spec (2).pdf'],
    ['link', path.basename(path.dirname(source))],
  ]);
  const abs = store.resolveDocPath('research', first.item.values.links[0].path);
  assert.equal(fs.readFileSync(abs, 'utf8'), 'pdf');
  assert.throws(() => store.resolveDocPath('research', '../../workspace.json'), /Invalid document path/);

  const detached = await store.detachDoc('research', item.id, 'links', docs[0].id);
  assert.equal(detached.item.values.links.length, 2);
  assert.equal(fs.existsSync(abs), false);
  assert.equal(fs.readdirSync(path.join(dir, '.trash', 'files', 'research')).length, 1);

  const overview = await store.attachFiles('project-meetings', null, null, [source]);
  assert.equal(overview.collection.overview.documents[0].path, 'files/_overview/spec.pdf');
});

test('moving an entry to another list maps its values and files', async () => {
  const { dir, store } = await freshStore();
  const source = path.join(await tempDir(), 'notes.txt');
  fs.writeFileSync(source, 'n');
  const q = await store.createItem('questions-team', { title: 'Who owns the auth service?', status: 'answered', area: 'Auth', context: 'From kickoff', answer: 'Team B' });
  await store.createCollection({ name: 'Notes', template: 'notes' });
  const { item: withFile } = await store.attachFiles('technical', (await store.createItem('technical', { title: 'Docs' })).id, 'links', [source]);

  const moved = await store.transferItem('questions-team', q.id, 'todo');
  assert.equal(moved.values.title, 'Who owns the auth service?');
  assert.equal(moved.values.status, 'done');
  assert.match(moved.values.planned, /^\d{4}-\d{2}-\d{2}$/); // target list default
  assert.ok(moved.closedAt);
  assert.match(moved.values.notes, /Related to: Auth/);
  assert.match(moved.values.notes, /Context:\nFrom kickoff/);
  assert.match(moved.values.notes, /Answer:\nTeam B/);
  assert.equal(moved.activity.at(-1).field, '_moved');
  assert.equal(store.snapshot().items['questions-team'].length, 0);

  const movedDoc = await store.transferItem('technical', withFile.id, 'notes');
  assert.equal(movedDoc.values.links[0].name, 'notes.txt');
  assert.ok(fs.existsSync(path.join(dir, 'collections', 'notes', movedDoc.values.links[0].path)));
});

test('an unreadable items.json makes the list read-only and is never overwritten', async () => {
  const { dir } = await freshStore();
  const file = path.join(dir, 'collections', 'todo', 'items.json');
  fs.writeFileSync(file, '{ "items": [ broken');
  const store = await new Store(dir).init();
  const todo = store.snapshot().collections.find((c) => c.id === 'todo');
  assert.match(todo.readOnly, /could not be read/);
  assert.equal(store.snapshot().loadErrors.length, 1);
  await assert.rejects(store.createItem('todo', { title: 'x' }), /read-only/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "items": [ broken');
});

test('daily backups copy the JSON files and old ones are pruned', async () => {
  const { dir, store } = await freshStore();
  await store.createItem('todo', { title: 'backed up' });
  const created = await backup.ensureDailyBackup(dir);
  assert.ok(created);
  assert.equal(readJsonFile(path.join(created.path, 'todo', 'items.json')).items[0].values.title, 'backed up');
  assert.equal(await backup.ensureDailyBackup(dir), null);
  for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) fs.mkdirSync(path.join(dir, '.backups', day));
  await backup.pruneBackups(dir, 2);
  const names = await backup.listBackups(dir);
  assert.equal(names.length, 2);
  assert.equal(names[0], created.name);
});

test('classifies links for opening', () => {
  assert.deepEqual(classifyLink('https://chat.example.com/l/x'), { type: 'external', value: 'https://chat.example.com/l/x' });
  assert.deepEqual(classifyLink('www.example.com'), { type: 'external', value: 'https://www.example.com' });
  assert.deepEqual(classifyLink('"C:\\Docs\\spec.pdf"'), { type: 'path', value: 'C:\\Docs\\spec.pdf' });
  assert.deepEqual(classifyLink('\\\\server\\share\\a.docx'), { type: 'path', value: '\\\\server\\share\\a.docx' });
  assert.equal(classifyLink('javascript:alert(1)'), null);
  assert.equal(classifyLink('just text'), null);
});
