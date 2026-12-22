import { esc, empty, button } from '../../ui/kit.js';
import { isOpen, planField, planBucket, dayCounts, itemLinks } from './model.js';
import { S, load, mods, write, collOf, itemsOf, titleOf, statusOf, defaultList, copy, todayStr, vaultCard, collHref } from './data.js';
import { detailHtml, bindDetail, linkChip, onPasteLines, docsBlock, bindDocs, statusChip } from './detail.js';
import { structureDialog, deleteCollection } from './structure.js';

const VIEW_KEY = id => `hq.notes.view.${id}`;
const viewOf = c => ({ filter: 'all', sort: c.view.sort, groupBy: c.view.groupBy ?? '', showClosed: c.view.showClosed, ...JSON.parse(localStorage.getItem(VIEW_KEY(c.id)) ?? '{}') });
const saveView = (c, v) => localStorage.setItem(VIEW_KEY(c.id), JSON.stringify(v));

function filtered(c, v) {
  const plan = planField(c);
  return itemsOf(c.id).filter(i => {
    if (!v.showClosed && !isOpen(c, i)) return false;
    if (v.filter === 'linked') return itemLinks(i).length > 0;
    if (v.filter === 'all' || !plan) return true;
    const b = planBucket(i.values[plan.id]);
    return v.filter === 'today' ? b === 'today' || b === 'overdue' : b === v.filter;
  });
}

function chips(c, v) {
  const n = dayCounts(c, itemsOf(c.id));
  const plan = planField(c);
  const list = [['all', 'All'], ...(plan ? [['today', `Today ${n.today + n.overdue}`], ['week', `This week ${n.week}`], ['later', `Later ${n.later}`]] : []), ['linked', 'Linked to tickets']];
  return `<div class="nt-chips" role="group" aria-label="Filter">${list.map(([k, l]) => `<button type="button" class="nt-filter" data-filter="${k}" aria-pressed="${v.filter === k}">${esc(l)}</button>`).join('')}
    ${n.overdue && plan ? `<span class="k-chip amber" title="Planned before today, still open">${n.overdue} carried over</span>` : ''}</div>`;
}

function toolbar(c, v, u) {
  const sortable = c.fields.filter(f => u.SORTABLE.has(f.type)), groupable = c.fields.filter(f => u.GROUPABLE.has(f.type));
  const sorts = [['manual', 'Manual order'], ['created-desc', 'Newest first'], ['updated-desc', 'Recently changed'],
    ...sortable.flatMap(f => [[`field:${f.id}:asc`, `${f.name} ↑`], [`field:${f.id}:desc`, `${f.name} ↓`]])];
  const opt = (list, val) => list.map(([k, l]) => `<option value="${esc(k)}" ${k === val ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<div class="nt-tools">
    <label class="nt-sel">Group <select data-view="groupBy">${opt([['', 'None'], ...groupable.map(f => [f.id, f.name])], v.groupBy)}</select></label>
    <label class="nt-sel">Sort <select data-view="sort">${opt(sorts, v.sort)}</select></label>
    <label class="nt-sel"><input type="checkbox" data-view="showClosed" ${v.showClosed ? 'checked' : ''}> ${esc(u.closedLabel?.(c) ?? 'Done')}</label>
    <span class="grow"></span>
    ${button(c.id === 'questions-team' ? 'Copy as list' : 'Copy', { act: 'copy-list', size: 'sm', attrs: 'title="Copy open entries as a numbered list"' })}
    ${button('Structure', { act: 'structure', size: 'sm', attrs: 'title="Edit fields of this list"' })}
    ${button(c.kind === 'topic' ? 'Delete topic' : 'Delete list', { act: 'delete-coll', size: 'sm', tone: 'danger' })}
  </div>`;
}

function row(c, i, u, selected, draggable) {
  const status = statusOf(c);
  const meta = c.fields.filter(f => !f.primary && f.showInList && f.type !== 'status' && !u.BLOCK_TYPES.has(f.type))
    .map(f => u.displayValue(f, i.values[f.id])).filter(Boolean);
  for (const f of c.fields.filter(f => f.type === 'checklist')) {
    const p = u.checklistProgress(i.values[f.id]);
    if (p.total) meta.push(`checklist ${p.done}/${p.total}`);
  }
  const links = itemLinks(i);
  return `<div class="nt-row ${selected ? 'sel' : ''} ${isOpen(c, i) ? '' : 'closed'}" data-id="${esc(i.id)}" ${draggable ? 'draggable="true"' : ''}>
    ${status ? `<input type="checkbox" data-done aria-label="Done: ${esc(titleOf(c, i))}" ${isOpen(c, i) ? '' : 'checked'}>` : ''}
    <a class="nt-main" href="#/notes/list/${esc(c.id)}/${esc(i.id)}"><span class="nt-t">${esc(titleOf(c, i))}</span>
      <span class="nt-m">${esc(meta.join(' · '))}</span></a>
    ${statusChip(c, i, u)}${links.slice(0, 2).map(linkChip).join('')}
  </div>`;
}

function overview(c, u) {
  if (c.kind !== 'topic') return '';
  return `<section class="k-card nt-overview" aria-label="Overview"><div class="k-card-head"><h2>Overview</h2></div>
    <textarea class="nt-input" rows="3" data-ov placeholder="What this topic is about" aria-label="Description">${esc(c.overview.description)}</textarea>
    <div class="nt-bh"><span>Documents</span></div>${docsBlock(c, null, null, c.overview.documents, u)}</section>`;
}

export async function listPage(el, [id, itemId], ctx) {
  await load();
  const m = await mods();
  const u = m.util;
  const c0 = collOf(id) ?? defaultList();
  if (!c0) { el.innerHTML = `<div class="k-page">${empty('No lists yet', 'The notes data folder has no lists.', button('New list', { href: '#/notes/new/list', tone: 'primary' }))}</div>`; return; }
  if (c0.kind === 'learning') { location.replace(`#/notes/learn/${c0.id}`); return; }
  const render = () => {
    const c = collOf(c0.id);
    if (!c) { location.replace('#/notes/list'); return; }
    const v = viewOf(c);
    const item = itemsOf(c.id).find(i => i.id === itemId);
    if (item) ctx.setTitle(titleOf(c, item), [{ label: c.name, href: collHref(c) }]); else ctx.setTitle(c.name);
    const shown = u.sortItems(c, filtered(c, v), v.sort);
    const groups = u.groupItems(c, shown, v.groupBy || null);
    const draggable = v.sort === 'manual' && !v.groupBy;
    const deleted = S.deleted?.coll === c.id ? S.deleted : null;
    el.innerHTML = `<div class="k-page nt-page">${overview(c, u)}<div class="nt-cols">
      <section class="k-card flush nt-list" aria-label="${esc(c.name)}">
        <div class="nt-head">
          <label class="nt-add"><span class="sr-only">New entry</span><span aria-hidden="true">+</span>
            <input type="text" data-add ${item ? '' : 'autofocus'} placeholder="${esc(c.placeholder || 'Add an entry')}, Enter to save · paste lines for several"></label>
          ${chips(c, v)}${toolbar(c, v, u)}
          ${deleted ? `<div class="nt-undo">Deleted “${esc(deleted.title)}” · <button type="button" class="nt-linkbtn" data-act="undo">Undo</button></div>` : ''}
        </div>
        ${shown.length ? groups.map(g => `${g.label ? `<div class="nt-group">${esc(g.label)} <span class="k-meta">${g.items.length}</span></div>` : ''}${g.items.map(i => row(c, i, u, i.id === itemId, draggable)).join('')}`).join('')
          : empty('Nothing here', v.filter === 'all' ? 'Add the first entry above.' : 'No open entries match this filter.')}
      </section>
      <aside class="nt-side">${item ? detailHtml(c, item, m) : `<section class="k-card nt-hint">${empty('Pick an entry', 'Click a row to see all its fields, checklist, answers, documents and activity.')}</section>`}
        <section class="k-card nt-vault" data-vault hidden></section></aside>
    </div></div>`;
    const root = el.firstElementChild;
    bind(root, c, v, item);
    if (item) bindDetail(root.querySelector('.nt-detail'), c, item, ctx, m);
    if (c.kind === 'topic') bindDocs(root.querySelector('.nt-overview'), c, null, ctx, m, () => c.overview.documents,
      list => ['collection:update', c.id, { overview: { documents: list } }]);
    vaultCard(root.querySelector('[data-vault]'), ctx);
  };

  const bind = (root, c, v, item) => {
    const setView = patch => { saveView(c, { ...v, ...patch }); render(); };
    const add = lines => {
      if (!lines.length) return;
      const plan = planField(c);
      const defaults = plan && v.filter === 'today' ? { [plan.id]: todayStr() } : {};
      const key = c.fields.find(f => f.primary).id;
      if (lines.length === 1) write(ctx, { title: `Add to ${c.name}`, lines: lines[0], label: 'Add' }, 'item:create', c.id, { ...defaults, [key]: lines[0] });
      else write(ctx, { title: `Add ${lines.length} entries to ${c.name}`, lines: lines.map(l => `+ ${l}`), label: 'Add all' }, 'item:createMany', c.id, lines.map(l => ({ ...defaults, [key]: l })));
    };
    const input = root.querySelector('[data-add]');
    onPasteLines(input, m, add);
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); add([input.value.trim()]); } });
    if (!item) input.focus();
    root.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => setView({ filter: b.dataset.filter }));
    root.querySelectorAll('[data-view]').forEach(s => s.onchange = () => setView({ [s.dataset.view]: s.type === 'checkbox' ? s.checked : s.value }));
    root.querySelector('.nt-list').addEventListener('change', e => {
      if (!e.target.matches('[data-done]')) return;
      const i = itemsOf(c.id).find(x => x.id === e.target.closest('[data-id]').dataset.id);
      const f = statusOf(c), to = e.target.checked ? f.options.find(o => o.closed) : f.options.find(o => !o.closed);
      e.target.checked = !e.target.checked;
      write(ctx, { title: to.closed ? 'Mark done' : 'Reopen', lines: [titleOf(c, i), `${f.name}: ${u.optionOf(f, i.values[f.id])?.label ?? '—'} → ${to.label}`] }, 'item:update', c.id, i.id, { [f.id]: to.id });
    });
    root.addEventListener('click', e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'copy-list') copy(u.formatListAsText(c, itemsOf(c.id).filter(i => isOpen(c, i))), 'Open entries', ctx.toast);
      if (act === 'structure') structureDialog(ctx, c);
      if (act === 'delete-coll') deleteCollection(ctx, c);
      if (act === 'undo') write(ctx, { title: 'Undo delete', lines: [`Restore “${S.deleted.title}” from trash.json`], label: 'Restore' }, 'item:restore', c.id, S.deleted.id)
        .then(r => { if (r) S.deleted = null; render(); });
    });
    const ov = root.querySelector('[data-ov]');
    if (ov) ov.onchange = () => write(ctx, { title: 'Edit overview', lines: [c.name, ov.value] }, 'collection:update', c.id, { overview: { description: ov.value } });
    if (!draggableRows(root)) return;
    let drag = null;
    root.addEventListener('dragstart', e => { drag = e.target.closest('[data-id]')?.dataset.id; e.dataTransfer.effectAllowed = 'move'; });
    root.addEventListener('dragover', e => { if (drag && e.target.closest('.nt-row')) e.preventDefault(); });
    root.addEventListener('drop', e => {
      const over = e.target.closest('.nt-row')?.dataset.id;
      if (!drag || !over || over === drag) return;
      e.preventDefault();
      const all = itemsOf(c.id), from = all.find(i => i.id === drag), to = all.findIndex(i => i.id === over);
      write(ctx, { title: 'Reorder', lines: [`${titleOf(c, from)} → position ${to + 1} of ${all.length}`], label: 'Move' }, 'item:move', c.id, drag, to);
      drag = null;
    });
  };
  const draggableRows = root => !!root.querySelector('.nt-row[draggable]');

  S.rerender = () => { if (!ctx.stale()) render(); };
  render();
}

export async function newPage(el, [kind = 'list'], ctx) {
  await load();
  const words = { list: 'list', topic: 'topic', learning: 'learning track' };
  if (!words[kind]) kind = 'list';
  ctx.setTitle(`New ${words[kind]}`);
  const templates = (S.data.templates ?? []).filter(t => (kind === 'learning') === (t.kind === 'learning'));
  el.innerHTML = `<div class="k-page"><section class="k-card nt-new"><div class="k-card-head"><h2>New ${esc(words[kind])}</h2></div>
    <form class="nt-form"><label class="k-field">Name<input name="name" required maxlength="80" autofocus></label>
    <label class="k-field">Template<select name="template">${templates.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>
    <p class="k-meta" data-desc></p><button type="submit" class="k-btn primary">Create ${esc(words[kind])}</button></form></section></div>`;
  const form = el.querySelector('form'), desc = () => { el.querySelector('[data-desc]').textContent = templates.find(t => t.id === form.template.value)?.description ?? ''; };
  form.template.onchange = desc;
  desc();
  form.onsubmit = async e => {
    e.preventDefault();
    const name = form.name.value.trim();
    const t = templates.find(x => x.id === form.template.value);
    const r = await write(ctx, { title: `Create ${words[kind]}`, lines: [name, `template: ${t?.name ?? 'blank'}`, `fields: ${t?.fields.map(f => f.name).join(', ') ?? ''}`], label: 'Create' },
      'collection:create', { name, kind, template: t?.id });
    if (r?.id) ctx.go(kind === 'learning' ? `#/notes/learn/${r.id}` : `#/notes/list/${r.id}`);
  };
}
