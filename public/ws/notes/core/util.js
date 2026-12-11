// Pure helpers: dates, schema lookups, sorting/grouping, text export, search.
const LOCALE = 'en-GB';
const DAY_MS = 86400000;

export const cx = (...classes) => classes.filter(Boolean).join(' ');
export const clientId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const truncate = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// Lines of a pasted list without their markers: "- item", "2. item", "[x] item" -> "item".
export const pastedLines = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s*)?/, '').trim())
    .filter(Boolean);

// ---- dates (date fields are local "YYYY-MM-DD" strings) --------------------

const pad = (n) => String(n).padStart(2, '0');
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s, n) {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

export const dayDiff = (s, base = todayStr()) => Math.round((parseDay(s) - parseDay(base)) / DAY_MS);

export function formatDay(s, { relative = true } = {}) {
  if (!isDay(s)) return s || '';
  const diff = dayDiff(s);
  if (relative) {
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    if (diff > 1 && diff < 7) return parseDay(s).toLocaleDateString(LOCALE, { weekday: 'long' });
  }
  const d = parseDay(s);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(LOCALE, sameYear ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso, { relative = true } = {}) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const diff = dayDiff(todayStr(d));
  if (relative && diff === 0) return `Today, ${time}`;
  if (relative && diff === -1) return `Yesterday, ${time}`;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${d.toLocaleDateString(LOCALE, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}

export function relativeTime(iso) {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  if (ms < 60000) return 'just now';
  if (ms < 3600000) return `${Math.floor(ms / 60000)} min ago`;
  if (ms < 6 * 3600000) return `${Math.floor(ms / 3600000)} h ago`;
  return formatDateTime(iso);
}

export const isTodayIso = (iso) => !!iso && todayStr(new Date(iso)) === todayStr();

export function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

// ---- schema helpers -----------------------------------------------------------

export const primaryField = (coll) => coll.fields.find((f) => f.primary) || coll.fields[0];
export const statusField = (coll) => coll.fields.find((f) => f.type === 'status');
export const firstOpen = (field) => field.options.find((o) => !o.closed) || field.options[0];
export const firstClosed = (field) => field.options.find((o) => o.closed) || field.options.at(-1);
export const optionOf = (field, value) => field.options?.find((o) => o.id === value) || null;
export const itemTitle = (coll, item) => item.values[primaryField(coll).id] || '';

export function statusOf(coll, item) {
  const field = statusField(coll);
  if (!field) return null;
  return optionOf(field, item.values[field.id]) || firstOpen(field);
}

export const isClosed = (coll, item) => !!statusOf(coll, item)?.closed;

export function closedLabel(coll) {
  const field = statusField(coll);
  const closed = field ? field.options.filter((o) => o.closed) : [];
  return closed.length === 1 ? closed[0].label : 'Closed';
}

export const FIELD_TYPES = [
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'longtext', label: 'Long text', icon: 'note' },
  { id: 'date', label: 'Date', icon: 'calendar' },
  { id: 'status', label: 'Status', icon: 'circle-dot' },
  { id: 'select', label: 'Choice', icon: 'tag' },
  { id: 'person', label: 'Person', icon: 'user' },
  { id: 'checkbox', label: 'Checkbox', icon: 'check-square' },
  { id: 'number', label: 'Number', icon: 'hash' },
  { id: 'url', label: 'Link', icon: 'link' },
  { id: 'checklist', label: 'Checklist', icon: 'checklist' },
  { id: 'log', label: 'History / answers', icon: 'message' },
  { id: 'files', label: 'Documents & links', icon: 'paperclip' },
];

export const fieldTypeInfo = (type) => FIELD_TYPES.find((t) => t.id === type) || FIELD_TYPES[0];

// Field types shown as full-width blocks in the detail panel (not as list chips).
export const BLOCK_TYPES = new Set(['longtext', 'checklist', 'log', 'files']);

export function checklistProgress(value) {
  const items = Array.isArray(value) ? value : [];
  return { done: items.filter((c) => c.done).length, total: items.length };
}

// Human-readable text for a value (used in chips, export and search).
export function displayValue(field, value, { forExport = false } = {}) {
  if (value === undefined || value === null || value === '') return '';
  switch (field.type) {
    case 'status':
    case 'select':
      return optionOf(field, value)?.label || '';
    case 'date':
      return isDay(value) ? formatDay(value, { relative: !forExport }) : '';
    case 'checkbox':
      return value ? 'Yes' : '';
    case 'checklist':
      return Array.isArray(value) ? value.map((c) => `${c.done ? '☑' : '☐'} ${c.text}`).join('\n') : '';
    case 'log':
      return Array.isArray(value)
        ? value.map((e) => `${formatDateTime(e.at, { relative: !forExport })}${e.by ? ` (${e.by})` : ''}: ${e.text}`).join('\n')
        : '';
    case 'files':
      return Array.isArray(value) ? value.map((d) => (d.kind === 'link' ? `${d.name}${d.name !== d.url ? ` <${d.url}>` : ''}` : d.name)).join('\n') : '';
    default:
      return typeof value === 'object' ? '' : String(value);
  }
}

// ---- sorting & grouping -------------------------------------------------------

function compareValues(field, a, b) {
  const empty = (v) => v === undefined || v === null || v === '';
  if (empty(a) && empty(b)) return 0;
  if (empty(a)) return 1;
  if (empty(b)) return -1;
  if (field.type === 'status' || field.type === 'select') {
    const ids = field.options.map((o) => o.id);
    return ids.indexOf(a) - ids.indexOf(b);
  }
  if (field.type === 'number') return a - b;
  if (field.type === 'checkbox') return (b ? 1 : 0) - (a ? 1 : 0);
  return String(a).localeCompare(String(b), LOCALE, { sensitivity: 'base', numeric: true });
}

export const SORTABLE = new Set(['text', 'date', 'status', 'select', 'person', 'number', 'checkbox']);
export const GROUPABLE = new Set(['text', 'date', 'status', 'select', 'person', 'checkbox']);

export function sortItems(coll, items, sort) {
  const list = [...items];
  if (!sort || sort === 'manual') return list;
  if (sort === 'created-desc') return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (sort === 'created-asc') return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (sort === 'updated-desc') return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [, fieldId, dir] = sort.split(':');
  const field = coll.fields.find((f) => f.id === fieldId);
  if (!field) return list;
  const sign = dir === 'desc' ? -1 : 1;
  return list.sort((a, b) => sign * compareValues(field, a.values[field.id], b.values[field.id]));
}

export function dateBucket(value, deadline) {
  if (!isDay(value)) return { key: 'none', label: 'No date', order: 90 };
  const diff = dayDiff(value);
  if (diff < 0 && deadline) return { key: 'overdue', label: 'Overdue', order: 0 };
  if (diff < -7) return { key: 'earlier', label: 'Earlier', order: 1 };
  if (diff < -1) return { key: 'past', label: 'Last 7 days', order: 2 };
  if (diff === -1) return { key: 'yesterday', label: 'Yesterday', order: 3 };
  if (diff === 0) return { key: 'today', label: 'Today', order: 10 };
  if (diff === 1) return { key: 'tomorrow', label: 'Tomorrow', order: 11 };
  if (diff < 7) return { key: 'week', label: 'Next 7 days', order: 12 };
  return { key: 'later', label: 'Later', order: 13 };
}

// Returns [{ key, label, items }]; a single unlabeled group when not grouping.
export function groupItems(coll, items, groupBy) {
  const field = groupBy && coll.fields.find((f) => f.id === groupBy);
  if (!field) return [{ key: 'all', label: null, items }];
  const groups = new Map();
  const add = (key, label, order, item) => {
    if (!groups.has(key)) groups.set(key, { key, label, order, items: [] });
    groups.get(key).items.push(item);
  };
  for (const item of items) {
    const value = item.values[field.id];
    if (field.type === 'date') {
      const b = dateBucket(value, field.deadline);
      add(b.key, b.label, b.order, item);
    } else if (field.type === 'status' || field.type === 'select') {
      const option = optionOf(field, value) || (field.type === 'status' ? firstOpen(field) : null);
      if (option) add(option.id, option.label, field.options.indexOf(option), item);
      else add('_none', `No ${field.name.toLowerCase()}`, 999, item);
    } else if (field.type === 'checkbox') {
      add(value ? 'yes' : 'no', value ? field.name : `Not ${field.name.toLowerCase()}`, value ? 0 : 1, item);
    } else {
      const text = String(value ?? '').trim();
      if (text) add(`v:${text.toLowerCase()}`, text, 0, item);
      else add('_none', `No ${field.name.toLowerCase()}`, 1, item);
    }
  }
  const list = [...groups.values()];
  const textual = !['date', 'status', 'select', 'checkbox'].includes(field.type);
  return list.sort((a, b) => a.order - b.order || (textual ? a.label.localeCompare(b.label, LOCALE, { sensitivity: 'base' }) : 0));
}

// ---- text export (for pasting into chat, mail, ...) ------------------------------

export function formatListAsText(coll, items) {
  const lines = [`${coll.name} (${plural(items.length, 'open item')})`, ''];
  items.forEach((item, index) => {
    lines.push(`${index + 1}. ${itemTitle(coll, item) || 'Untitled'}`);
    const meta = coll.fields
      .filter((f) => !f.primary)
      .map((f) => {
        if (f.type === 'checklist') {
          const { done, total } = checklistProgress(item.values[f.id]);
          return total ? `${f.name}: ${done}/${total} done` : null;
        }
        if (!f.showInList || BLOCK_TYPES.has(f.type)) return null;
        if (f.type === 'status' && item.values[f.id] === f.options[0]?.id) return null; // default status says nothing
        const text = displayValue(f, item.values[f.id], { forExport: true });
        return text ? `${f.name}: ${text}` : null;
      })
      .filter(Boolean);
    if (meta.length) lines.push(`   ${meta.join(' · ')}`);
  });
  return lines.join('\n');
}

export function formatItemAsText(coll, item) {
  const isBlock = (f) => BLOCK_TYPES.has(f.type);
  const text = (f) => displayValue(f, item.values[f.id], { forExport: true });
  const lines = [itemTitle(coll, item) || 'Untitled'];
  for (const field of coll.fields.filter((f) => !f.primary && !isBlock(f))) {
    if (text(field)) lines.push(`${field.name}: ${text(field)}`);
  }
  for (const field of coll.fields.filter(isBlock)) {
    if (text(field)) lines.push('', `${field.name}:`, text(field));
  }
  return lines.join('\n');
}

// ---- search ---------------------------------------------------------------------------

export function itemSearchText(coll, item) {
  return coll.fields
    .map((f) => {
      const v = item.values[f.id];
      if (f.type === 'log' && Array.isArray(v)) return v.map((e) => `${e.text} ${e.by || ''}`).join(' ');
      return displayValue(f, v, { forExport: true });
    })
    .join('\n')
    .toLowerCase();
}

export const queryTerms = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);

export function matchesTerms(text, terms) {
  return terms.every((t) => text.includes(t));
}

export function findUrls(text) {
  if (!text) return [];
  const found = text.match(/\b(?:https?:\/\/|www\.)[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/gi) || [];
  return [...new Set(found)];
}

export function fileExtension(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function linkHost(url) {
  try {
    return new URL(/^www\./i.test(url) ? `https://${url}` : url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function acceleratorLabel(accelerator) {
  return String(accelerator || '')
    .replace(/CommandOrControl|CmdOrCtrl|Control/g, 'Ctrl')
    .replace(/\+/g, ' + ');
}
