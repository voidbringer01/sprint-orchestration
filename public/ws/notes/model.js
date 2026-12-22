let linkKey = 'PROJ';
export const setLinkKey = key => { if (/^[A-Z][A-Z0-9_]{0,9}$/.test(key ?? '')) linkKey = key; };

export function linksIn(text) {
  const out = new Map();
  for (const m of String(text ?? '').matchAll(new RegExp(`\\b(${linkKey}-(L?\\d+))\\b`, 'g')))
    out.set(m[1], { kind: 'ticket', key: m[1], href: `#/sprint/t/${m[2]}` });
  return [...out.values()];
}

export function itemText(item) {
  const parts = [];
  for (const v of Object.values(item?.values ?? {})) {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) for (const e of v) parts.push(e?.text ?? e?.name ?? '', e?.url ?? '');
  }
  return parts.join('\n');
}

export const itemLinks = item => linksIn(itemText(item));

export const shortKey = l => l.key;

export const todayStr = (d = new Date()) => d.toLocaleDateString('sv-SE');

export const planField = coll => coll?.today?.mode === 'plan' ? coll.fields.find(f => f.id === coll.today.field) : null;

export function isOpen(coll, item) {
  const status = coll.fields.find(f => f.type === 'status');
  if (!status) return true;
  const value = item.values[status.id] ?? status.options.find(o => !o.closed)?.id;
  return !status.options.find(o => o.id === value)?.closed;
}

export function planBucket(value, today = todayStr()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return 'none';
  if (value < today) return 'overdue';
  if (value === today) return 'today';
  const days = (Date.parse(value) - Date.parse(today)) / 86400000;
  return days < 7 ? 'week' : 'later';
}

export function dayCounts(coll, items, today = todayStr()) {
  const field = planField(coll);
  const counts = { overdue: 0, today: 0, week: 0, later: 0, none: 0, linked: 0 };
  for (const i of items) {
    if (!isOpen(coll, i)) continue;
    if (field) counts[planBucket(i.values[field.id], today)]++;
    if (itemLinks(i).length) counts.linked++;
  }
  return counts;
}

/** Where the notes really are; '' until they are loaded. */
export function folderNote(dir, workspace) {
  if (!dir) return '';
  const path = p => p.replaceAll('\\', '/').toLowerCase();
  if (/\/onedrive[^/]*\//.test(path(dir) + '/')) return 'synced to OneDrive';
  return workspace && path(dir).startsWith(path(workspace) + '/') ? 'in the workspace folder' : 'in your own folder';
}
