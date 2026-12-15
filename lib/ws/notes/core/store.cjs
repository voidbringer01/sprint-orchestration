'use strict';
// File-based storage. No database: every list/topic ("collection") is a folder
//
//   <dataDir>/collections/<id>/collection.json  structure (fields) + settings
//   <dataDir>/collections/<id>/items.json       the entries, in manual order
//   <dataDir>/collections/<id>/trash.json       deleted entries (restorable)
//   <dataDir>/collections/<id>/files/<itemId>/  attached documents
//
// This module is plain Node (no Electron imports) so it can be unit-tested and
// reused by the browser dev server.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { readJson, writeFileAtomic, moveWithRetry, exists, localDate, stamp } = require('./fsutil.cjs');
const { COLORS, ICONS, TEMPLATES, DEFAULT_COLLECTIONS, LEARNING_CORE_FIELDS } = require('./templates.cjs');

const FORMAT_VERSION = 1;
const FIELD_TYPES = new Set(['text', 'longtext', 'date', 'status', 'select', 'person', 'checkbox', 'number', 'url', 'checklist', 'log', 'files']);
const STRING_TYPES = new Set(['text', 'longtext', 'person', 'url']);
// Changes to these field types are recorded in the entry's activity history.
const TRACKED_TYPES = new Set(['status', 'select', 'date', 'person', 'checkbox']);
const MAX_ACTIVITY = 100;
const MAX_TRASH = 500;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;
const KINDS = new Set(['list', 'topic', 'learning']);
const DEFAULT_ICON = { list: 'list', topic: 'folder', learning: 'book' };
const RATINGS = new Set(['again', 'hard', 'good', 'easy']);
const MAX_REVIEWS = 500;
const MAX_BULK = 500;

const nowIso = () => new Date().toISOString();
const clone = (value) => structuredClone(value);
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const isIsoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTimestamp = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function slugify(value, fallback = 'item') {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || fallback;
}

function uniqueIn(base, taken) {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

function clampIndex(index, length) {
  const n = Number.isInteger(index) ? index : 0;
  return Math.max(0, Math.min(length, n));
}

// ---------------------------------------------------------------------------
// Normalisation: everything read from disk or received from the UI goes
// through these, so hand-edited or older files never crash the app.

function normalizeOptions(options, type) {
  const taken = new Set();
  const out = [];
  for (const raw of Array.isArray(options) ? options : []) {
    const label = String(raw?.label ?? '').trim().slice(0, 60);
    if (!label) continue;
    const id = uniqueIn(typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : slugify(label, 'option'), taken);
    taken.add(id);
    const option = { id, label, color: COLORS.includes(raw.color) ? raw.color : 'gray' };
    if (type === 'status' && raw.closed) option.closed = true;
    out.push(option);
  }
  if (type === 'status') {
    if (out.length === 0) out.push({ id: 'open', label: 'Open', color: 'gray' });
    if (out.length === 1) out.push({ id: uniqueIn('done', taken), label: 'Done', color: 'green', closed: true });
    // A status needs at least one open and one closed option for the checkbox to work.
    if (!out.some((o) => o.closed)) out[out.length - 1].closed = true;
    if (out.every((o) => o.closed)) delete out[0].closed;
  }
  return out;
}

function normalizeFields(fields) {
  const taken = new Set();
  const out = [];
  for (const raw of Array.isArray(fields) ? fields : []) {
    if (!raw || typeof raw !== 'object') continue;
    const type = FIELD_TYPES.has(raw.type) ? raw.type : 'text';
    const name = String(raw.name ?? '').trim().slice(0, 80) || 'Untitled';
    const id = uniqueIn(typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : slugify(name, 'field'), taken);
    taken.add(id);
    const field = { id, name, type };
    if (raw.primary) field.primary = true;
    if (raw.showInList) field.showInList = true;
    if (type === 'text' && raw.suggest) field.suggest = true;
    if (type === 'date' && raw.defaultToday) field.defaultToday = true;
    if (type === 'date' && raw.deadline) field.deadline = true;
    if (type === 'longtext' && raw.markdown) field.markdown = true;
    if (type === 'status' || type === 'select') field.options = normalizeOptions(raw.options, type);
    out.push(field);
  }
  // Exactly one primary field, and it is always a text field (the entry title).
  let primary = out.find((f) => f.primary && f.type === 'text') || out.find((f) => f.type === 'text');
  for (const f of out) delete f.primary;
  if (!primary) {
    primary = { id: uniqueIn('title', taken), name: 'Title', type: 'text' };
    out.unshift(primary);
  }
  primary.primary = true;
  // At most one status field; extra ones become plain selects.
  let hasStatus = false;
  for (const f of out) {
    if (f.type !== 'status') continue;
    if (hasStatus) {
      f.type = 'select';
      for (const o of f.options) delete o.closed;
    }
    hasStatus = true;
  }
  return out;
}

function normalizeDoc(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'file' || raw.kind === 'link' ? raw.kind : null;
  if (!kind) return null;
  const doc = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    kind,
    name: String(raw.name ?? '').trim().slice(0, 300),
    addedAt: isTimestamp(raw.addedAt) ? raw.addedAt : nowIso(),
  };
  if (kind === 'file') {
    if (typeof raw.path !== 'string' || !raw.path) return null;
    doc.path = raw.path;
    if (Number.isFinite(raw.size)) doc.size = raw.size;
    if (!doc.name) doc.name = path.posix.basename(raw.path);
  } else {
    const url = String(raw.url ?? '').trim();
    if (!url) return null;
    doc.url = url.slice(0, 4000);
    if (!doc.name) doc.name = doc.url;
  }
  return doc;
}

function normalizeLogEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text ?? '').trim();
  if (!text) return null;
  const entry = { id: typeof raw.id === 'string' && raw.id ? raw.id : newId(), at: isTimestamp(raw.at) ? raw.at : nowIso(), text: text.slice(0, 100000) };
  const by = String(raw.by ?? '').trim();
  if (by) entry.by = by.slice(0, 120);
  if (isTimestamp(raw.editedAt)) entry.editedAt = raw.editedAt;
  return entry;
}

function normalizeChecklistItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (!text) return null;
  const entry = { id: typeof raw.id === 'string' && raw.id ? raw.id : newId(), text: text.slice(0, 2000), done: !!raw.done };
  if (entry.done) entry.doneAt = isTimestamp(raw.doneAt) ? raw.doneAt : nowIso();
  return entry;
}

// "- [x] Send sheet" style lines -> checklist items (for type changes).
function textToChecklist(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => {
      const m = /^\s*(?:[-*•]\s+)?(?:\[([ xX])\]\s*)?(.*)$/.exec(line);
      return normalizeChecklistItem({ text: m[2], done: m[1]?.toLowerCase() === 'x' });
    })
    .filter(Boolean);
}

function normalizeView(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  return {
    sort: typeof v.sort === 'string' && v.sort ? v.sort : 'manual',
    groupBy: typeof v.groupBy === 'string' && v.groupBy ? v.groupBy : null,
    showClosed: !!v.showClosed,
  };
}

function normalizeToday(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.mode === 'plan' && typeof raw.field === 'string' && raw.field) return { mode: 'plan', field: raw.field };
  if (raw.mode === 'open') return { mode: 'open' };
  return null;
}

function normalizeOverview(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    description: typeof o.description === 'string' ? o.description.slice(0, 200000) : '',
    documents: (Array.isArray(o.documents) ? o.documents : []).map(normalizeDoc).filter(Boolean),
  };
}

function normalizeLearning(raw) {
  const n = raw?.newPerDay;
  return { newPerDay: Number.isInteger(n) ? Math.max(0, Math.min(20, n)) : 3 };
}

// A hand-edited track that lost a core field gets it back instead of breaking the view.
function withLearningCore(fields) {
  const list = Array.isArray(fields) ? [...fields] : [];
  for (const core of LEARNING_CORE_FIELDS) {
    if (!list.some((f) => f?.id === core.id)) list.push(clone(core));
  }
  return list;
}

function assertLearningFields(fields) {
  for (const core of LEARNING_CORE_FIELDS) {
    const field = fields.find((f) => f.id === core.id);
    if (!field) throw new Error(`"${core.name}" is a core field of a learning track and cannot be removed`);
    if (field.type !== core.type) throw new Error(`"${field.name}" is a core field of a learning track and its type cannot be changed`);
  }
  if (fields.some((f) => f.type === 'status')) throw new Error('A learning track has no status field: progress comes from reviews');
}

function templateFor(kind, id) {
  const template = TEMPLATES[id];
  if (kind === 'learning') return template?.kind === 'learning' ? template : TEMPLATES['track-blank'];
  return template && !template.kind ? template : TEMPLATES.blank;
}

function normalizeCollection(raw, id) {
  const kind = KINDS.has(raw.kind) ? raw.kind : 'list';
  const fields = normalizeFields(kind === 'learning' ? withLearningCore(raw.fields) : raw.fields);
  const coll = {
    formatVersion: FORMAT_VERSION,
    id,
    name: String(raw.name ?? '').trim().slice(0, 80) || id,
    kind,
    icon: ICONS.includes(raw.icon) ? raw.icon : DEFAULT_ICON[kind],
    color: COLORS.includes(raw.color) ? raw.color : 'blue',
    order: Number.isFinite(raw.order) ? raw.order : 0,
    placeholder: typeof raw.placeholder === 'string' ? raw.placeholder.slice(0, 120) : '',
    fields,
    view: normalizeView(raw.view),
    today: normalizeToday(raw.today),
    overview: normalizeOverview(raw.overview),
    createdAt: isTimestamp(raw.createdAt) ? raw.createdAt : nowIso(),
    updatedAt: isTimestamp(raw.updatedAt) ? raw.updatedAt : nowIso(),
  };
  if (kind === 'learning') {
    coll.learning = normalizeLearning(raw.learning);
    coll.view = { sort: 'manual', groupBy: 'section', showClosed: false };
    coll.today = null;
  }
  // Drop view/today settings that point at fields which no longer exist.
  if (coll.view.groupBy && !fields.some((f) => f.id === coll.view.groupBy)) coll.view.groupBy = null;
  if (coll.today?.mode === 'plan' && !fields.some((f) => f.id === coll.today.field && f.type === 'date')) coll.today = null;
  return coll;
}

function normalizeReviews(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((r) => r && typeof r === 'object' && isTimestamp(r.at) && RATINGS.has(r.rating))
    .map((r) => ({ at: new Date(r.at).toISOString(), rating: r.rating }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-MAX_REVIEWS);
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const item = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    createdAt: isTimestamp(raw.createdAt) ? raw.createdAt : nowIso(),
    updatedAt: isTimestamp(raw.updatedAt) ? raw.updatedAt : nowIso(),
    closedAt: isTimestamp(raw.closedAt) ? raw.closedAt : null,
    values: raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? raw.values : {},
    activity: Array.isArray(raw.activity) ? raw.activity : [],
  };
  // Only present when there is history, so files of ordinary lists stay as they were.
  const reviews = normalizeReviews(raw.reviews);
  if (reviews.length) item.reviews = reviews;
  return item;
}

// Returns the cleaned value, or undefined to clear the field.
function sanitizeValue(field, value) {
  if (value === null || value === undefined) return undefined;
  switch (field.type) {
    case 'text':
    case 'person':
    case 'url': {
      const s = String(value).replace(/\s*[\r\n]+\s*/g, ' ').trim();
      return s ? s.slice(0, 2000) : undefined;
    }
    case 'longtext': {
      const s = String(value);
      return s.trim() ? s.slice(0, 200000) : undefined;
    }
    case 'date':
      return isIsoDate(value) ? value : undefined;
    case 'status':
    case 'select':
      return field.options.some((o) => o.id === value) ? value : undefined;
    case 'checkbox':
      return value ? true : undefined;
    case 'number': {
      if (value === '') return undefined;
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'checklist': {
      const seen = new Set();
      const list = (Array.isArray(value) ? value : []).map(normalizeChecklistItem).filter(Boolean);
      for (const entry of list) {
        if (seen.has(entry.id)) entry.id = newId();
        seen.add(entry.id);
      }
      return list.length ? list : undefined;
    }
    case 'log': {
      const list = (Array.isArray(value) ? value : []).map(normalizeLogEntry).filter(Boolean);
      return list.length ? list : undefined;
    }
    case 'files': {
      const list = (Array.isArray(value) ? value : []).map(normalizeDoc).filter(Boolean);
      return list.length ? list : undefined;
    }
    default:
      return undefined;
  }
}

function valueToText(field, value) {
  if (value === null || value === undefined) return '';
  switch (field.type) {
    case 'select':
    case 'status':
      return field.options?.find((o) => o.id === value)?.label ?? String(value);
    case 'checkbox':
      return value ? 'Yes' : '';
    case 'checklist':
      return Array.isArray(value) ? value.map((c) => `[${c.done ? 'x' : ' '}] ${c.text}`).join('\n') : '';
    case 'log':
      return Array.isArray(value) ? value.map((e) => e.text).join('\n\n') : '';
    case 'files':
      return Array.isArray(value) ? value.map((d) => d.name).join(', ') : '';
    default:
      return typeof value === 'object' ? '' : String(value);
  }
}

// Best-effort conversion when a field changes type, so data is never silently lost.
function convertValue(from, to, value) {
  if (value === null || value === undefined) return undefined;
  if (from.type === to.type && from.type !== 'select' && from.type !== 'status') return value;
  const text = valueToText(from, value).trim();
  switch (to.type) {
    case 'text':
    case 'person':
    case 'url':
      return text ? text.replace(/\s*\n\s*/g, ' ') : undefined;
    case 'longtext':
      return text || undefined;
    case 'date':
      return isIsoDate(text) ? text : undefined;
    case 'checkbox':
      return from.type === 'checkbox' ? value : text ? true : undefined;
    case 'number': {
      const n = Number(text);
      return text && Number.isFinite(n) ? n : undefined;
    }
    case 'select':
    case 'status': {
      if (to.options.some((o) => o.id === value)) return value;
      return to.options.find((o) => o.label.toLowerCase() === text.toLowerCase())?.id;
    }
    case 'checklist': {
      const items = textToChecklist(text);
      return items.length ? items : undefined;
    }
    case 'log':
      return from.type === 'log' ? value : text ? [{ id: newId(), at: nowIso(), text }] : undefined;
    case 'files':
      return from.type === 'files' ? value : undefined;
    default:
      return undefined;
  }
}

const primaryField = (coll) => coll.fields.find((f) => f.primary);
const statusField = (coll) => coll.fields.find((f) => f.type === 'status');
const firstOpenOption = (field) => field.options.find((o) => !o.closed) || field.options[0];

function isClosed(coll, item) {
  const field = statusField(coll);
  if (!field) return false;
  const value = item.values[field.id] ?? firstOpenOption(field)?.id;
  return !!field.options.find((o) => o.id === value)?.closed;
}

function applyPatch(coll, values, patch) {
  for (const [key, raw] of Object.entries(patch || {})) {
    const field = coll.fields.find((f) => f.id === key);
    if (!field) continue;
    const value = sanitizeValue(field, raw);
    if (value === undefined) delete values[key];
    else values[key] = value;
  }
}

function buildItem(coll, values, now) {
  const item = { id: newId(), createdAt: now, updatedAt: now, closedAt: null, values: {}, activity: [] };
  for (const field of coll.fields) {
    if (field.type === 'date' && field.defaultToday) item.values[field.id] = localDate();
    if (field.type === 'status') item.values[field.id] = firstOpenOption(field).id;
  }
  applyPatch(coll, item.values, values);
  if (isClosed(coll, item)) item.closedAt = now;
  return item;
}

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function mapStatus(from, to, value) {
  const option = from.options.find((o) => o.id === value) || firstOpenOption(from);
  const byLabel = to.options.find((o) => o.label.toLowerCase() === option?.label.toLowerCase());
  if (byLabel) return byLabel.id;
  return (option?.closed ? to.options.find((o) => o.closed) : firstOpenOption(to))?.id;
}

const compatible = (a, b) => a.type === b.type || (STRING_TYPES.has(a.type) && STRING_TYPES.has(b.type));

// Maps an entry's values onto another collection's structure (used by "Move to").
// Fields are matched by role (title, status), then by name, then by id. Whatever
// cannot be matched is appended as text to the first long-text field.
function mapValuesBetween(src, dst, values) {
  const out = {};
  const used = new Set();
  const leftovers = [];
  const srcPrimary = primaryField(src);
  const dstPrimary = primaryField(dst);
  for (const sf of src.fields) {
    const value = values[sf.id];
    if (value === undefined) continue;
    let df;
    if (sf === srcPrimary) df = dstPrimary;
    else if (sf.type === 'status') df = statusField(dst);
    else {
      const free = (f) => !used.has(f.id) && f !== dstPrimary && compatible(sf, f);
      df = dst.fields.find((f) => free(f) && f.name.toLowerCase() === sf.name.toLowerCase()) || dst.fields.find((f) => free(f) && f.id === sf.id);
    }
    if (df && !used.has(df.id)) {
      const mapped = sf.type === 'status' && df.type === 'status' ? mapStatus(sf, df, value) : convertValue(sf, df, value);
      if (mapped !== undefined) {
        out[df.id] = mapped;
        used.add(df.id);
        continue;
      }
    }
    leftovers.push({ field: sf, value });
  }
  for (const { field, value } of leftovers) {
    if (field.type === 'files' || field.type === 'log' || field.type === 'checklist') {
      const target = dst.fields.find((f) => f.type === field.type);
      if (target) {
        out[target.id] = [...(out[target.id] || []), ...value];
        continue;
      }
    }
    const text = valueToText(field, value);
    const target = dst.fields.find((f) => f.type === 'longtext');
    if (!text || !target) continue;
    const multiline = ['longtext', 'log', 'checklist'].includes(field.type);
    const block = multiline ? `${field.name}:\n${text}` : `${field.name}: ${text}`;
    out[target.id] = out[target.id] ? `${out[target.id]}\n\n${block}` : block;
  }
  // Same defaults as a new entry in the target list (e.g. "Planned for: today").
  for (const field of dst.fields) {
    if (out[field.id] !== undefined) continue;
    if (field.type === 'status') out[field.id] = firstOpenOption(field).id;
    if (field.type === 'date' && field.defaultToday) out[field.id] = localDate();
  }
  return out;
}

const README = `Sprint HQ notes - data folder
==============================

Everything the app knows is stored here as plain files (no database).

collections/<id>/collection.json   Structure of a list or topic (fields, options, view settings)
collections/<id>/items.json        The entries, in the order you see them
collections/<id>/trash.json        Deleted entries (can be restored)
collections/<id>/files/<entry>/    Documents you attached to an entry
collections/<id>/files/_overview/  Documents attached to the topic itself
.backups/<date>/                   Daily copies of all JSON files (last 14 are kept)
.trash/                            Deleted lists/topics and removed documents

The files are JSON and safe to read. If you edit them by hand, quit the app first.
`;

class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.collections = new Map();
    this.items = new Map();
    this.trash = new Map();
    this.readOnly = new Map();
    this.loadErrors = [];
    this.writes = new Map();
  }

  static looksLikeDataDir(dir) {
    return fs.existsSync(path.join(dir, 'workspace.json')) || fs.existsSync(path.join(dir, 'collections'));
  }

  get collectionsDir() {
    return path.join(this.dataDir, 'collections');
  }

  collectionDir(id) {
    return path.join(this.collectionsDir, id);
  }

  async init() {
    await fsp.mkdir(this.collectionsDir, { recursive: true });
    const workspaceFile = path.join(this.dataDir, 'workspace.json');
    const isNew = !(await exists(workspaceFile));
    await this.load();
    if (isNew) {
      if (this.collections.size === 0) await this.seed();
      await writeFileAtomic(workspaceFile, JSON.stringify({ app: 'PersonalAssistant', formatVersion: FORMAT_VERSION, createdAt: nowIso() }, null, 2));
    }
    const readme = path.join(this.dataDir, 'README.txt');
    if (!(await exists(readme))) await writeFileAtomic(readme, README);
    return this;
  }

  async load() {
    this.collections = new Map();
    this.items = new Map();
    this.trash = new Map();
    this.readOnly = new Map();
    this.loadErrors = [];
    const entries = await fsp.readdir(this.collectionsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || /^[._]/.test(entry.name)) continue;
      const dir = path.join(this.collectionsDir, entry.name);
      let raw;
      try {
        raw = await readJson(path.join(dir, 'collection.json'));
      } catch (err) {
        this.loadErrors.push({ collection: entry.name, file: 'collection.json', message: err.message });
        continue;
      }
      if (!raw || typeof raw !== 'object') continue;
      const coll = normalizeCollection(raw, entry.name);
      let items = [];
      try {
        const doc = await readJson(path.join(dir, 'items.json'));
        if (doc !== undefined) {
          if (!Array.isArray(doc?.items)) throw new Error('expected an object with an "items" array');
          items = doc.items;
        }
      } catch (err) {
        // Never overwrite a file we could not read: keep the collection read-only.
        this.readOnly.set(coll.id, `items.json could not be read (${err.message}). The file was left untouched; fix it or restore it from .backups.`);
        this.loadErrors.push({ collection: coll.id, file: 'items.json', message: err.message });
      }
      const seen = new Set();
      const list = [];
      for (const rawItem of items) {
        const item = normalizeItem(rawItem);
        if (!item) continue;
        if (seen.has(item.id)) item.id = newId();
        seen.add(item.id);
        list.push(item);
      }
      this.collections.set(coll.id, coll);
      this.items.set(coll.id, list);
    }
  }

  async seed() {
    let order = 0;
    for (const def of DEFAULT_COLLECTIONS) {
      const template = def.template ? TEMPLATES[def.template] : null;
      const coll = normalizeCollection(
        {
          ...def,
          fields: clone(def.fields || template.fields),
          placeholder: def.placeholder ?? template?.placeholder,
          order: (order += 10),
        },
        def.id,
      );
      await fsp.mkdir(this.collectionDir(coll.id), { recursive: true });
      this.collections.set(coll.id, coll);
      this.items.set(coll.id, []);
      await Promise.all([this.saveCollection(coll.id), this.saveItems(coll.id)]);
    }
  }

  // ---- persistence ---------------------------------------------------------

  // Coalesces writes per file: while one write is running, further changes only
  // mark the file dirty and the latest state is written once more afterwards.
  queueWrite(file, serialize) {
    let state = this.writes.get(file);
    if (!state) {
      state = { dirty: false, running: null };
      this.writes.set(file, state);
    }
    state.dirty = true;
    if (!state.running) {
      state.running = (async () => {
        try {
          while (state.dirty) {
            state.dirty = false;
            const content = serialize();
            if (content !== null) await writeFileAtomic(file, content);
          }
        } finally {
          state.running = null;
        }
      })();
    }
    return state.running;
  }

  saveCollection(id) {
    return this.queueWrite(path.join(this.collectionDir(id), 'collection.json'), () => {
      const coll = this.collections.get(id);
      return coll ? JSON.stringify(coll, null, 2) : null;
    });
  }

  saveItems(id) {
    return this.queueWrite(path.join(this.collectionDir(id), 'items.json'), () => {
      const items = this.items.get(id);
      return items ? JSON.stringify({ formatVersion: FORMAT_VERSION, items }, null, 2) : null;
    });
  }

  saveTrash(id) {
    return this.queueWrite(path.join(this.collectionDir(id), 'trash.json'), () => {
      const trash = this.trash.get(id);
      return trash ? JSON.stringify({ formatVersion: FORMAT_VERSION, items: trash }, null, 2) : null;
    });
  }

  async loadTrash(id) {
    if (!this.trash.has(id)) {
      let items = [];
      try {
        const doc = await readJson(path.join(this.collectionDir(id), 'trash.json'));
        if (Array.isArray(doc?.items)) items = doc.items;
      } catch {
        // An unreadable trash file is not fatal; it is replaced on the next delete.
      }
      this.trash.set(id, items);
    }
    return this.trash.get(id);
  }

  async flush() {
    await Promise.allSettled(this.writes.values().map((w) => w.running).filter(Boolean).toArray());
  }

  // ---- lookups -------------------------------------------------------------

  requireCollection(id) {
    const coll = this.collections.get(id);
    if (!coll) throw new Error(`List "${id}" was not found`);
    return coll;
  }

  assertWritable(id) {
    const reason = this.readOnly.get(id);
    if (reason) throw new Error(`"${this.collections.get(id)?.name || id}" is read-only: ${reason}`);
  }

  requireItem(collectionId, itemId) {
    const item = this.items.get(collectionId)?.find((i) => i.id === itemId);
    if (!item) throw new Error('Entry was not found');
    return item;
  }

  collectionOut(id) {
    return { ...clone(this.collections.get(id)), readOnly: this.readOnly.get(id) || null };
  }

  snapshot() {
    const collections = [...this.collections.values()]
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      .map((c) => this.collectionOut(c.id));
    const items = {};
    for (const [id, list] of this.items) items[id] = clone(list);
    return { dataDir: this.dataDir, collections, items, loadErrors: clone(this.loadErrors) };
  }

  // ---- collections ---------------------------------------------------------

  async uniqueCollectionId(name) {
    let base = slugify(name, 'list');
    if (WINDOWS_RESERVED.test(base)) base = `${base}-list`;
    let id = base;
    for (let n = 2; this.collections.has(id) || (await exists(this.collectionDir(id))); n++) id = `${base}-${n}`;
    return id;
  }

  async createCollection(input = {}) {
    const name = String(input.name ?? '').trim().slice(0, 80) || 'Untitled';
    const kind = KINDS.has(input.kind) ? input.kind : 'list';
    const template = templateFor(kind, input.template);
    const id = await this.uniqueCollectionId(name);
    const all = [...this.collections.values()];
    const used = new Set(all.map((c) => c.color));
    const color = COLORS.includes(input.color) ? input.color : COLORS.slice(1).find((c) => !used.has(c)) || COLORS[1 + (all.length % (COLORS.length - 1))];
    const coll = normalizeCollection(
      {
        name,
        kind,
        icon: input.icon || DEFAULT_ICON[kind],
        color,
        order: Math.max(0, ...all.map((c) => c.order)) + 10,
        placeholder: template.placeholder,
        fields: clone(template.fields),
      },
      id,
    );
    await fsp.mkdir(this.collectionDir(id), { recursive: true });
    this.collections.set(id, coll);
    this.items.set(id, []);
    await Promise.all([this.saveCollection(id), this.saveItems(id)]);
    return this.collectionOut(id);
  }

  async updateCollection(id, patch = {}) {
    const current = this.requireCollection(id);
    this.assertWritable(id);
    const items = this.items.get(id);
    const raw = { ...current };
    if ('name' in patch) raw.name = String(patch.name ?? '').trim() || current.name;
    if ('icon' in patch) raw.icon = patch.icon;
    if ('color' in patch) raw.color = patch.color;
    if ('placeholder' in patch) raw.placeholder = patch.placeholder;
    if ('view' in patch) raw.view = { ...current.view, ...patch.view };
    if ('today' in patch) raw.today = patch.today;
    if ('overview' in patch) raw.overview = { ...current.overview, ...patch.overview };
    if (current.kind === 'learning' && patch.learning && typeof patch.learning === 'object') {
      raw.learning = { ...current.learning, ...patch.learning };
    }
    let itemsChanged = false;
    if ('fields' in patch) {
      const newFields = normalizeFields(patch.fields);
      if (current.kind === 'learning') assertLearningFields(newFields);
      // Turning free text into a select: create an option for every value in use.
      for (const nf of newFields) {
        const of = current.fields.find((f) => f.id === nf.id);
        if (!of || of.type === nf.type || nf.type !== 'select' || !STRING_TYPES.has(of.type)) continue;
        const taken = new Set(nf.options.map((o) => o.id));
        for (const item of items) {
          const label = valueToText(of, item.values[of.id]).replace(/\s+/g, ' ').trim().slice(0, 60);
          if (!label || nf.options.some((o) => o.label.toLowerCase() === label.toLowerCase())) continue;
          const optionId = uniqueIn(slugify(label, 'option'), taken);
          taken.add(optionId);
          nf.options.push({ id: optionId, label, color: 'gray' });
        }
      }
      for (const item of items) {
        for (const nf of newFields) {
          const of = current.fields.find((f) => f.id === nf.id);
          if (!of || !(nf.id in item.values)) continue;
          const typeChanged = of.type !== nf.type;
          const hasOptions = nf.type === 'select' || nf.type === 'status';
          if (!typeChanged && !hasOptions) continue;
          const value = typeChanged ? convertValue(of, nf, item.values[nf.id]) : sanitizeValue(nf, item.values[nf.id]);
          if (sameValue(value, item.values[nf.id])) continue;
          if (value === undefined) delete item.values[nf.id];
          else item.values[nf.id] = value;
          itemsChanged = true;
        }
      }
      raw.fields = newFields;
    }
    const next = normalizeCollection(raw, id);
    next.createdAt = current.createdAt;
    next.updatedAt = nowIso();
    this.collections.set(id, next);
    if ('fields' in patch) {
      for (const item of items) {
        const closed = isClosed(next, item);
        const closedAt = closed ? item.closedAt || nowIso() : null;
        if (closedAt !== item.closedAt) {
          item.closedAt = closedAt;
          itemsChanged = true;
        }
      }
    }
    await Promise.all([this.saveCollection(id), itemsChanged ? this.saveItems(id) : null]);
    return { collection: this.collectionOut(id), items: itemsChanged ? clone(items) : null };
  }

  async deleteCollection(id) {
    const coll = this.requireCollection(id);
    const saved = { coll, items: this.items.get(id), trash: this.trash.get(id), readOnly: this.readOnly.get(id) };
    // Detach first so no new writes are queued for the folder we are moving.
    this.collections.delete(id);
    this.items.delete(id);
    this.trash.delete(id);
    this.readOnly.delete(id);
    await this.flush();
    const target = path.join(this.dataDir, '.trash', 'collections', `${id}_${stamp()}`);
    try {
      await moveWithRetry(this.collectionDir(id), target);
    } catch (err) {
      this.collections.set(id, saved.coll);
      this.items.set(id, saved.items);
      if (saved.trash) this.trash.set(id, saved.trash);
      if (saved.readOnly) this.readOnly.set(id, saved.readOnly);
      throw new Error(`Could not move "${coll.name}" to the trash: ${err.message}. Close any open documents from it and try again.`);
    }
    return { id, trashedTo: target };
  }

  async reorderCollections(ids) {
    const changed = [];
    (Array.isArray(ids) ? ids : []).forEach((id, index) => {
      const coll = this.collections.get(id);
      if (coll && coll.order !== (index + 1) * 10) {
        coll.order = (index + 1) * 10;
        changed.push(id);
      }
    });
    await Promise.all(changed.map((id) => this.saveCollection(id)));
    return this.snapshot().collections;
  }

  // ---- items ---------------------------------------------------------------

  async createItem(collectionId, values = {}, options = {}) {
    const coll = this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const list = this.items.get(collectionId);
    const item = buildItem(coll, values, nowIso());
    list.splice(clampIndex(options.index ?? 0, list.length), 0, item);
    await this.saveItems(collectionId);
    return clone(item);
  }

  async createItems(collectionId, valuesList = [], options = {}) {
    const coll = this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const list = this.items.get(collectionId);
    const now = nowIso();
    const taken = new Set(list.map((i) => i.id));
    const created = (Array.isArray(valuesList) ? valuesList : []).slice(0, MAX_BULK).map((values) => {
      const item = buildItem(coll, values, now);
      // Ids are time-based; many items made in the same millisecond can collide.
      while (taken.has(item.id)) item.id = newId();
      taken.add(item.id);
      return item;
    });
    if (!created.length) return [];
    list.splice(clampIndex(options.index ?? 0, list.length), 0, ...created);
    await this.saveItems(collectionId);
    return clone(created);
  }

  async updateItem(collectionId, itemId, patch = {}) {
    const coll = this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const item = this.requireItem(collectionId, itemId);
    const before = { ...item.values };
    applyPatch(coll, item.values, patch);
    const now = nowIso();
    let changed = false;
    for (const field of coll.fields) {
      if (sameValue(before[field.id], item.values[field.id])) continue;
      changed = true;
      if (TRACKED_TYPES.has(field.type)) {
        item.activity.push({ at: now, field: field.id, from: before[field.id] ?? null, to: item.values[field.id] ?? null });
      }
    }
    if (!changed) return clone(item);
    if (item.activity.length > MAX_ACTIVITY) item.activity.splice(0, item.activity.length - MAX_ACTIVITY);
    item.updatedAt = now;
    item.closedAt = isClosed(coll, item) ? item.closedAt || now : null;
    await this.saveItems(collectionId);
    return clone(item);
  }

  async deleteItem(collectionId, itemId) {
    this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const list = this.items.get(collectionId);
    const index = list.findIndex((i) => i.id === itemId);
    if (index < 0) throw new Error('Entry was not found');
    const [item] = list.splice(index, 1);
    const trash = await this.loadTrash(collectionId);
    trash.push({ ...item, deletedAt: nowIso(), deletedIndex: index });
    if (trash.length > MAX_TRASH) trash.splice(0, trash.length - MAX_TRASH);
    await Promise.all([this.saveItems(collectionId), this.saveTrash(collectionId)]);
    return { id: itemId, index };
  }

  async restoreItem(collectionId, itemId, index) {
    this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const trash = await this.loadTrash(collectionId);
    const at = trash.findLastIndex((t) => t.id === itemId);
    if (at < 0) throw new Error('This entry is no longer in the trash');
    const [{ deletedAt, deletedIndex, ...raw }] = trash.splice(at, 1);
    const item = normalizeItem(raw);
    const list = this.items.get(collectionId);
    if (list.some((i) => i.id === item.id)) item.id = newId();
    list.splice(clampIndex(index ?? deletedIndex, list.length), 0, item);
    await Promise.all([this.saveItems(collectionId), this.saveTrash(collectionId)]);
    return clone(item);
  }

  async moveItem(collectionId, itemId, toIndex) {
    this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const list = this.items.get(collectionId);
    const from = list.findIndex((i) => i.id === itemId);
    if (from < 0) throw new Error('Entry was not found');
    const [item] = list.splice(from, 1);
    list.splice(clampIndex(toIndex, list.length), 0, item);
    await this.saveItems(collectionId);
    return list.map((i) => i.id);
  }

  async transferItem(fromId, itemId, toId) {
    if (fromId === toId) throw new Error('The entry is already in this list');
    const src = this.requireCollection(fromId);
    const dst = this.requireCollection(toId);
    this.assertWritable(fromId);
    this.assertWritable(toId);
    const srcList = this.items.get(fromId);
    const index = srcList.findIndex((i) => i.id === itemId);
    if (index < 0) throw new Error('Entry was not found');
    const item = srcList[index];
    const filesFrom = path.join(this.collectionDir(fromId), 'files', itemId);
    if (await exists(filesFrom)) await moveWithRetry(filesFrom, path.join(this.collectionDir(toId), 'files', itemId));
    const now = nowIso();
    const moved = {
      ...item,
      values: mapValuesBetween(src, dst, item.values),
      updatedAt: now,
      activity: [...item.activity, { at: now, field: '_moved', from: src.name, to: dst.name }].slice(-MAX_ACTIVITY),
    };
    moved.closedAt = isClosed(dst, moved) ? item.closedAt || now : null;
    srcList.splice(index, 1);
    this.items.get(toId).unshift(moved);
    await Promise.all([this.saveItems(fromId), this.saveItems(toId)]);
    return clone(moved);
  }

  // ---- reviews -------------------------------------------------------------

  async addReview(collectionId, itemId, rating) {
    const coll = this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    if (coll.kind !== 'learning') throw new Error('Reviews can only be recorded in a learning track');
    if (!RATINGS.has(rating)) throw new Error(`Unknown rating "${rating}"`);
    const item = this.requireItem(collectionId, itemId);
    const now = nowIso();
    item.reviews = normalizeReviews([...(item.reviews || []), { at: now, rating }]);
    item.updatedAt = now;
    await this.saveItems(collectionId);
    return clone(item);
  }

  async undoReview(collectionId, itemId, at) {
    this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    const item = this.requireItem(collectionId, itemId);
    const reviews = (item.reviews || []).filter((r) => r.at !== at);
    if (reviews.length === (item.reviews || []).length) throw new Error('That review was not found');
    if (reviews.length) item.reviews = reviews;
    else delete item.reviews;
    item.updatedAt = nowIso();
    await this.saveItems(collectionId);
    return clone(item);
  }

  // ---- documents -----------------------------------------------------------

  resolveDocPath(collectionId, relPath) {
    this.requireCollection(collectionId);
    const base = path.resolve(this.collectionDir(collectionId));
    const abs = path.resolve(base, String(relPath ?? ''));
    if (!abs.startsWith(base + path.sep)) throw new Error('Invalid document path');
    return abs;
  }

  docTarget(collectionId, itemId, fieldId) {
    const coll = this.requireCollection(collectionId);
    this.assertWritable(collectionId);
    if (!itemId) {
      return {
        folder: '_overview',
        get: () => coll.overview.documents,
        set: (docs) => {
          coll.overview.documents = docs;
          coll.updatedAt = nowIso();
        },
        save: () => this.saveCollection(collectionId),
        result: () => ({ collection: this.collectionOut(collectionId) }),
      };
    }
    const item = this.requireItem(collectionId, itemId);
    const field = coll.fields.find((f) => f.id === fieldId && f.type === 'files');
    if (!field) throw new Error('This entry has no documents field');
    return {
      folder: itemId,
      get: () => (Array.isArray(item.values[field.id]) ? item.values[field.id] : []),
      set: (docs) => {
        if (docs.length) item.values[field.id] = docs;
        else delete item.values[field.id];
        item.updatedAt = nowIso();
      },
      save: () => this.saveItems(collectionId),
      result: () => ({ item: clone(item) }),
    };
  }

  // Copies the given files into the data folder. Folders are added as links.
  async attachFiles(collectionId, itemId, fieldId, filePaths) {
    const target = this.docTarget(collectionId, itemId, fieldId);
    const folderAbs = path.join(this.collectionDir(collectionId), 'files', target.folder);
    const added = [];
    for (const source of Array.isArray(filePaths) ? filePaths : []) {
      const stat = await fsp.stat(source);
      if (stat.isDirectory()) {
        added.push(normalizeDoc({ kind: 'link', name: path.basename(source), url: source }));
        continue;
      }
      if (!stat.isFile()) continue;
      await fsp.mkdir(folderAbs, { recursive: true });
      const name = await uniqueFileName(folderAbs, path.basename(source));
      await fsp.copyFile(source, path.join(folderAbs, name));
      added.push(normalizeDoc({ kind: 'file', name, path: `files/${target.folder}/${name}`, size: stat.size }));
    }
    if (added.length) {
      target.set([...target.get(), ...added]);
      await target.save();
    }
    return target.result();
  }

  // Removes a document reference; attached files are moved to .trash, not deleted.
  async detachDoc(collectionId, itemId, fieldId, docId) {
    const target = this.docTarget(collectionId, itemId, fieldId);
    const docs = target.get();
    const doc = docs.find((d) => d.id === docId);
    if (!doc) throw new Error('Document was not found');
    if (doc.kind === 'file') {
      const abs = this.resolveDocPath(collectionId, doc.path);
      if (await exists(abs)) {
        try {
          await moveWithRetry(abs, path.join(this.dataDir, '.trash', 'files', collectionId, `${stamp()}_${path.basename(abs)}`));
        } catch (err) {
          throw new Error(`Could not remove "${doc.name}": ${err.message}. Is it open in another program?`);
        }
      }
    }
    target.set(docs.filter((d) => d.id !== docId));
    await target.save();
    return target.result();
  }
}

async function uniqueFileName(folder, name) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = name;
  for (let n = 2; await exists(path.join(folder, candidate)); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

module.exports = {
  Store,
  FORMAT_VERSION,
  normalizeFields,
  normalizeCollection,
  sanitizeValue,
  convertValue,
  mapValuesBetween,
  isClosed,
  slugify,
};
