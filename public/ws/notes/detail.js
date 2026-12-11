import { esc, chip } from '../../ui/kit.js';
import { itemLinks, shortKey, planField } from './model.js';
import { S, write, call, colls, primaryOf, titleOf, statusOf, copy } from './data.js';

const LOCAL_PATH = /^"?([a-zA-Z]:[\\/]|\\\\[^\\])/;
const WEB = /^https?:\/\//i;

const VOID = new Set(['br', 'hr', 'input']);
const node = html => ({ html });
const flat = k => k == null || k === false ? '' : Array.isArray(k) ? k.map(flat).join('') : typeof k === 'object' ? k.html : esc(String(k));

function h(tag, attrs, ...kids) {
  if (tag === 'a') {
    const url = attrs.title, text = flat(kids);
    return node(WEB.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`
      : `<button type="button" class="nt-linkbtn" data-open="${esc(url)}">${text}</button>`);
  }
  const a = Object.entries(attrs ?? {}).filter(([, v]) => v != null && v !== false).map(([k, v]) => v === true ? ` ${k}` : ` ${k}="${esc(v)}"`).join('');
  return node(VOID.has(tag) ? `<${tag}${a}>` : `<${tag}${a}>${flat(kids)}</${tag}>`);
}

export const mdHtml = (m, text) => `<div class="nt-md">${flat(m.markdown.renderMarkdown(text, h))}</div>`;

export const linkChip =l => `<a class="nt-chip" href="${esc(l.href)}" title="${esc(l.key)}">${esc(shortKey(l))}</a>`;

export function onPasteLines(input, m, fn) {
  input.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/\r?\n/.test(text.trim())) return;
    e.preventDefault();
    fn(m.util.pastedLines(text));
  });
}

function editor(f, v) {
  const attrs = `data-f="${esc(f.id)}" aria-label="${esc(f.name)}"`;
  if (f.type === 'checkbox') return `<input type="checkbox" ${attrs} ${v ? 'checked' : ''}>`;
  if (f.type === 'status' || f.type === 'select') return `<select ${attrs}>${f.type === 'select' ? '<option value="">—</option>' : ''}${f.options
    .map(o => `<option value="${esc(o.id)}" ${o.id === v ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  const type = { date: 'date', number: 'number', url: 'url' }[f.type] ?? 'text';
  const open = f.type === 'url' && v ? (WEB.test(v) ? ` <a href="${esc(v)}" target="_blank" rel="noopener noreferrer">open</a>` : ` <button type="button" class="nt-linkbtn" data-open="${esc(v)}">open</button>`) : '';
  return `<input type="${type}" ${attrs} value="${esc(v ?? '')}">${open}`;
}

function docLine(c, item, f, d, u) {
  const href = d.kind === 'file' ? `/api/notes/file/${encodeURIComponent(c.id)}/${encodeURIComponent(item?.id ?? '_overview')}/${encodeURIComponent(d.id)}` : null;
  const name = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(d.name)}</a>`
    : WEB.test(d.url) ? `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.name)}</a>`
      : `<button type="button" class="nt-linkbtn" data-open="${esc(d.url)}">${esc(d.name)}</button>`;
  const meta = d.kind === 'file' ? u.formatBytes(d.size) : u.linkHost(d.url) || 'path';
  return `<li>${name} <span class="k-meta">${esc(meta)}</span><button type="button" class="nt-x" data-doc-del="${esc(d.id)}" data-doc-field="${esc(f?.id ?? '')}" aria-label="Remove ${esc(d.name)}">×</button></li>`;
}

export const docsBlock = (c, item, f, docs, u) => `<ul class="nt-docs">${docs.map(d => docLine(c, item, f, d, u)).join('')}</ul>
  <input class="nt-input" data-doc-add="${esc(f?.id ?? '')}" placeholder="Paste a link, or a file path (C:\\… is copied into the data folder)" aria-label="Add a link or file">`;

function block(c, item, f, m) {
  const u = m.util;
  const v = item.values[f.id];
  const head = extra => `<div class="nt-bh"><span>${esc(f.name)}</span>${extra ?? ''}</div>`;
  const rendered = f.markdown && typeof v === 'string' && v.trim();
  if (f.type === 'longtext') return `<div class="nt-block">${head()}${rendered ? `<div data-md-view title="Click to edit">${mdHtml(m, v)}</div>` : ''}
    <textarea class="nt-input" rows="${rendered ? 10 : 4}" data-f="${esc(f.id)}" aria-label="${esc(f.name)}" ${rendered ? 'hidden' : ''}>${esc(v ?? '')}</textarea></div>`;
  if (f.type === 'checklist') {
    const list = Array.isArray(v) ? v : [];
    const p = u.checklistProgress(list);
    return `<div class="nt-block">${head(`<span class="k-meta">${p.done} / ${p.total}</span>`)}<ul class="nt-check">${list.map(x => `<li><label><input type="checkbox" data-cl="${esc(f.id)}" data-cid="${esc(x.id)}" ${x.done ? 'checked' : ''}> <span>${esc(x.text)}</span></label>
      <button type="button" class="nt-x" data-cl-del="${esc(f.id)}" data-cid="${esc(x.id)}" aria-label="Remove ${esc(x.text)}">×</button></li>`).join('')}</ul>
      <input class="nt-input" data-cl-add="${esc(f.id)}" placeholder="Add an item, Enter to save · paste lines for several" aria-label="Add a checklist item"></div>`;
  }
  if (f.type === 'log') {
    const list = Array.isArray(v) ? v : [];
    return `<div class="nt-block">${head()}${list.map(e => `<p class="nt-log"><b>${esc(u.formatDateTime(e.at))}</b>${e.by ? ` · from ${esc(e.by)}` : ''} · ${esc(e.text)}</p>`).join('')}
      <div class="nt-logadd"><input class="nt-input" data-log-add="${esc(f.id)}" placeholder="Add an answer or comment, Enter to save" aria-label="Add to ${esc(f.name)}">
      <input class="nt-input nt-by" data-log-by="${esc(f.id)}" placeholder="from" aria-label="From whom"></div></div>`;
  }
  return `<div class="nt-block">${head()}${docsBlock(c, item, f, Array.isArray(v) ? v : [], u)}</div>`;
}

function activity(c, item, u) {
  const rows = [...(item.activity ?? [])].reverse().slice(0, 12).map(a => {
    const f = c.fields.find(x => x.id === a.field);
    const what = a.field === '_moved' ? `Moved from ${a.from} to ${a.to}`
      : `${f?.name ?? a.field}: ${(f ? u.displayValue(f, a.from) : a.from) || '—'} → ${(f ? u.displayValue(f, a.to) : a.to) || '—'}`;
    return `<li><span class="k-meta">${esc(u.formatDateTime(a.at))}</span> ${esc(what)}</li>`;
  });
  return rows.length ? `<details class="nt-block"><summary class="nt-bh">Activity (${item.activity.length})</summary><ul class="nt-activity">${rows.join('')}</ul></details>` : '';
}

export function detailHtml(c, item, m) {
  const u = m.util;
  const pf = primaryOf(c);
  const plan = planField(c);
  const inline = c.fields.filter(f => !f.primary && !u.BLOCK_TYPES.has(f.type));
  const links = itemLinks(item);
  const targets = colls().filter(x => x.id !== c.id && x.kind !== 'learning');
  const crumb = [c.name, plan && item.values[plan.id] ? `planned for ${u.formatDay(item.values[plan.id]).toLowerCase()}` : null].filter(Boolean).join(' · ');
  return `<section class="k-card nt-detail" aria-label="Entry">
    <div class="k-meta">${esc(crumb)}</div>
    <input class="nt-title" data-f="${esc(pf.id)}" value="${esc(item.values[pf.id] ?? '')}" aria-label="${esc(pf.name)}">
    <div class="nt-grid">
      <span>Links</span><span>${links.length ? links.map(l => `<a href="${esc(l.href)}">${esc(l.key)}</a>`).join(' · ') : '<span class="k-meta">Mention a ticket key in the entry to link it</span>'}</span>
      ${inline.map(f => `<span>${esc(f.name)}</span><span>${editor(f, item.values[f.id])}</span>`).join('')}
    </div>
    ${c.fields.filter(f => u.BLOCK_TYPES.has(f.type)).map(f => block(c, item, f, m)).join('')}
    ${activity(c, item, u)}
    <div class="nt-actions">
      ${targets.length ? `<select data-move-to aria-label="Move to">${targets.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>
      <button type="button" class="k-btn sm" data-act="move">Move</button>` : ''}
      <button type="button" class="k-btn sm" data-act="copy">Copy as text</button>
      <button type="button" class="k-btn sm danger" data-act="delete">Delete</button>
    </div>
  </section>`;
}

const label = (u, f, v) => u.displayValue(f, v, { forExport: true }) || '—';

export function bindDocs(root, c, item, ctx, m, docs, setDocs) {
  const add = async (input, fid) => {
    const value = input.value.trim().replace(/^"(.*)"$/, '$1');
    if (!value) return;
    const target = item ? `${c.name} · ${titleOf(c, item)}` : `${c.name} · overview`;
    if (LOCAL_PATH.test(value)) await write(ctx, { title: 'Attach file', lines: [target, `copy ${value}`, 'into the data folder'], label: 'Attach' }, 'docs:attach', c.id, item?.id ?? null, fid || null, [value]);
    else await write(ctx, { title: 'Add link', lines: [target, value] }, ...setDocs([...docs(fid), { kind: 'link', url: value, name: value }], fid));
  };
  root.querySelectorAll('[data-doc-add]').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(i, i.dataset.docAdd); } }));
  root.addEventListener('click', e => {
    const del = e.target.closest('[data-doc-del]');
    if (del) {
      const fid = del.dataset.docField || null;
      const doc = docs(fid).find(d => d.id === del.dataset.docDel);
      write(ctx, { title: 'Remove document', lines: [doc?.name, doc?.kind === 'file' ? 'The file moves to .trash in the data folder.' : null], label: 'Remove', danger: true },
        'docs:detach', c.id, item?.id ?? null, fid, del.dataset.docDel);
    }
    const open = e.target.closest('[data-open]');
    if (open) call('link:open', open.dataset.open).catch(x => ctx.toast(x.message, 'error'));
  });
}

export function bindDetail(root, c, item, ctx, m) {
  const u = m.util;
  const update = (title, lines, patch) => write(ctx, { title, lines: [titleOf(c, item), ...lines] }, 'item:update', c.id, item.id, patch);
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.f) {
      const f = c.fields.find(x => x.id === el.dataset.f);
      const v = el.type === 'checkbox' ? (el.checked || null) : el.value === '' ? null : el.value;
      update(`Edit ${f.name}`, [`${f.name}: ${label(u, f, item.values[f.id])} → ${label(u, f, v)}`], { [f.id]: v });
    }
    if (el.dataset.cl) {
      const list = item.values[el.dataset.cl].map(x => x.id === el.dataset.cid ? { ...x, done: el.checked } : x);
      const x = list.find(y => y.id === el.dataset.cid);
      update(el.checked ? 'Tick checklist item' : 'Untick checklist item', [`${el.checked ? '☑' : '☐'} ${x.text}`], { [el.dataset.cl]: list });
    }
  });
  const addChecklist = (fid, lines) => lines.length && update('Add checklist items', lines.map(l => `☐ ${l}`), { [fid]: [...(item.values[fid] ?? []), ...lines.map(text => ({ text }))] });
  root.querySelectorAll('[data-cl-add]').forEach(i => {
    onPasteLines(i, m, lines => addChecklist(i.dataset.clAdd, lines));
    i.addEventListener('keydown', e => { if (e.key === 'Enter' && i.value.trim()) { e.preventDefault(); addChecklist(i.dataset.clAdd, [i.value.trim()]); } });
  });
  root.querySelectorAll('[data-log-add]').forEach(i => i.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !i.value.trim()) return;
    e.preventDefault();
    const fid = i.dataset.logAdd, by = root.querySelector(`[data-log-by="${fid}"]`).value.trim();
    update('Add to ' + c.fields.find(f => f.id === fid).name, [`${by ? `from ${by}: ` : ''}${i.value.trim()}`], { [fid]: [...(item.values[fid] ?? []), { text: i.value.trim(), by }] });
  }));
  const docs = fid => item.values[fid] ?? [];
  bindDocs(root, c, item, ctx, m, docs, (list, fid) => ['item:update', c.id, item.id, { [fid]: list }]);
  root.querySelectorAll('[data-md-view]').forEach(view => {
    const area = view.nextElementSibling;
    view.addEventListener('click', e => {
      if (e.target.closest('a, button') || String(getSelection())) return;
      view.hidden = true;
      area.hidden = false;
      area.focus();
    });
    area.addEventListener('blur', () => { if (area.value === area.defaultValue) { area.hidden = true; view.hidden = false; } });
  });
  root.addEventListener('click', e => {
    const del = e.target.closest('[data-cl-del]');
    if (del) {
      const fid = del.dataset.clDel, x = item.values[fid].find(y => y.id === del.dataset.cid);
      update('Remove checklist item', [`✕ ${x.text}`], { [fid]: item.values[fid].filter(y => y.id !== x.id) });
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'copy') copy(u.formatItemAsText(c, item), 'Entry', ctx.toast);
    if (act === 'move') {
      const to = colls().find(x => x.id === root.querySelector('[data-move-to]').value);
      write(ctx, { title: 'Move entry', lines: [titleOf(c, item), `${c.name} → ${to.name}`], label: 'Move' }, 'item:transfer', c.id, item.id, to.id)
        .then(r => { if (r) ctx.go(`#/notes/list/${to.id}/${item.id}`); });
    }
    if (act === 'delete') {
      write(ctx, { title: 'Delete entry', lines: [titleOf(c, item), `Moves to ${c.name}'s trash.json; Undo restores it.`], label: 'Delete', danger: true }, 'item:delete', c.id, item.id)
        .then(r => { if (r) { S.deleted = { coll: c.id, id: item.id, title: titleOf(c, item) }; ctx.go(`#/notes/list/${c.id}`); } });
    }
  });
}

export const statusChip = (c, i, u) => {
  const f = statusOf(c);
  const o = f && u.optionOf(f, i.values[f.id]);
  return o && o.id !== f.options[0].id && !o.closed ? chip(o.label, 'blue') : '';
};
