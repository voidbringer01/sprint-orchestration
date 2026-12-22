import { esc, empty, chip, button } from '../../ui/kit.js';
import { S, load, mods, write, call, colls, collOf, itemsOf, titleOf, collHref } from './data.js';
import { detailHtml, bindDetail, onPasteLines, mdHtml } from './detail.js';
import { structureDialog, deleteCollection } from './structure.js';

const STATE_TONE = { new: '', learning: 'blue', solid: 'green' };
const tracks = () => colls().filter(c => c.kind === 'learning');

export async function dueCount() {
  if (!S.data) return 0;
  const { scheduler } = await mods();
  return tracks().reduce((n, c) => n + scheduler.trackStats(itemsOf(c.id)).due, 0);
}

function trackCard(c, sch) {
  const s = sch.trackStats(itemsOf(c.id)), plan = sch.learnToday(c, itemsOf(c.id));
  return `<section class="k-card"><div class="k-card-head"><h2><a href="#/notes/learn/${esc(c.id)}">${esc(c.name)}</a></h2><span class="k-meta">${s.studied}/${s.total} studied · ${s.solid} solid</span></div>
    <p class="k-meta">${s.due} due · ${plan.fresh.length} new today</p>
    <div class="k-row">${button(`Start review (${plan.due.length + plan.fresh.length})`, { href: `#/notes/review/${c.id}`, tone: plan.due.length + plan.fresh.length ? 'primary' : '', size: 'sm' })}
    ${button('Open track', { href: `#/notes/learn/${c.id}`, size: 'sm' })}</div></section>`;
}

const LEARNING = { label: 'Learning', href: '#/notes/learn' };

export async function learnPage(el, [id, itemId], ctx) {
  await load();
  const m = await mods();
  const sch = m.scheduler;
  if (!id) {
    ctx.setTitle('Learning');
    el.innerHTML = `<div class="k-page"><div class="k-page-head"><div><h1>Learning</h1><p>Tracks with spaced-repetition reviews.</p></div>
      ${button('New learning track', { href: '#/notes/new/learning', size: 'sm' })}</div>
      ${tracks().length ? `<div class="k-grid">${tracks().map(c => trackCard(c, sch)).join('')}</div>` : empty('No learning tracks', 'Create one from a template: interview questions, system design, LeetCode or blank.')}</div>`;
    return;
  }
  const render = () => {
    const c = collOf(id);
    if (!c) { el.innerHTML = `<div class="k-page">${empty('Track not found')}</div>`; return; }
    const items = itemsOf(c.id), item = items.find(i => i.id === itemId);
    if (item) ctx.setTitle(titleOf(c, item), [LEARNING, { label: c.name, href: collHref(c) }]); else ctx.setTitle(c.name, [LEARNING]);
    const section = c.fields.find(f => f.id === 'section');
    const stats = sch.trackStats(items), plan = sch.learnToday(c, items);
    const groups = new Map((section?.options ?? []).map(o => [o.id, { label: o.label, items: [] }]));
    groups.set('', { label: 'No section', items: [] });
    for (const i of sch.planOrder(c, items)) (groups.get(i.values.section) ?? groups.get('')).items.push(i);
    const rowOf = i => {
      const s = sch.schedule(i.reviews);
      return `<div class="nt-row ${i.id === itemId ? 'sel' : ''}"><a class="nt-main" href="#/notes/learn/${esc(c.id)}/${esc(i.id)}"><span class="nt-t">${esc(titleOf(c, i))}</span>
        <span class="nt-m">${s.state === 'new' ? 'not studied yet' : `${s.reviewCount} reviews · due ${esc(m.util.formatDay(s.due))}`}</span></a>
        ${s.isDue ? chip('due', 'amber') : ''}${chip(s.state, STATE_TONE[s.state])}</div>`;
    };
    el.innerHTML = `<div class="k-page nt-page"><div class="k-page-head"><div><h1>${esc(c.name)}</h1>
      <p>${stats.studied}/${stats.total} studied · ${stats.solid} solid · ${stats.due} due · ${c.learning?.newPerDay ?? 3} new per day</p></div>
      <div class="k-row">${button(`Start review (${plan.due.length + plan.fresh.length})`, { href: `#/notes/review/${c.id}`, tone: 'primary' })}${button('Edit structure', { act: 'structure', size: 'sm' })}${button('Delete track', { act: 'delete-coll', size: 'sm', tone: 'danger' })}</div></div>
      <div class="nt-cols"><section class="k-card flush nt-list" aria-label="${esc(c.name)}">
        <div class="nt-head"><label class="nt-add"><span class="sr-only">New item</span><span aria-hidden="true">+</span>
          <input type="text" data-add placeholder="${esc(c.placeholder || 'Add an item')}, Enter to save · paste lines for several"></label>
          ${section?.options.length ? `<label class="nt-sel">Section <select data-section>${section.options.map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('')}</select></label>` : ''}</div>
        ${groups.values().filter(g => g.items.length).map(g => {
          const studied = g.items.filter(i => sch.schedule(i.reviews).state !== 'new').length;
          return `<div class="nt-group">${esc(g.label)} <span class="k-meta">${studied}/${g.items.length}</span></div>${g.items.map(rowOf).join('')}`;
        }).toArray().join('') || empty('No items yet', 'Add the first one above.')}
      </section>
      <aside class="nt-side">${item ? detailHtml(c, item, m) : `<section class="k-card">${empty('Pick an item', 'Notes, links and review history show here.')}</section>`}</aside></div></div>`;
    const root = el.firstElementChild;
    const input = root.querySelector('[data-add]');
    const add = lines => {
      const sec = root.querySelector('[data-section]')?.value;
      const values = lines.map(title => (sec ? { title, section: sec } : { title }));
      write(ctx, { title: `Add to ${c.name}`, lines: lines.map(l => `+ ${l}`), label: 'Add' }, ...(values.length === 1 ? ['item:create', c.id, values[0]] : ['item:createMany', c.id, values]));
    };
    onPasteLines(input, m, add);
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); add([input.value.trim()]); } });
    root.querySelector('[data-act="structure"]').onclick = () => structureDialog(ctx, c);
    root.querySelector('[data-act="delete-coll"]').onclick = () => deleteCollection(ctx, c);
    if (item) bindDetail(root.querySelector('.nt-detail'), c, item, ctx, m);
  };
  S.rerender = () => { if (!ctx.stale()) render(); };
  render();
}

export async function reviewPage(el, [id], ctx) {
  await load();
  const m = await mods();
  const { scheduler: sch, session: ses, util: u } = m;
  const c = collOf(id);
  if (!c || c.kind !== 'learning') { el.innerHTML = `<div class="k-page">${empty('Pick a learning track', '', button('Learning', { href: '#/notes/learn' }))}</div>`; return; }
  ctx.setTitle('Review', [LEARNING, { label: c.name, href: collHref(c) }]);
  const plan = sch.learnToday(c, itemsOf(c.id));
  const queue = [...plan.due, ...plan.fresh].map(i => ({ collectionId: c.id, itemId: i.id }));
  if (!queue.length) { el.innerHTML = `<div class="k-page">${empty('Nothing to review today', 'Come back tomorrow, or add new items to the track.', button('Back to track', { href: `#/notes/learn/${c.id}` }))}</div>`; return; }
  el.innerHTML = '<div class="k-page"></div>';
  const ok = await ctx.confirm({
    title: `Review ${c.name}`, confirmLabel: 'Start review',
    body: `<p>${queue.length} items: ${plan.due.length} due, ${plan.fresh.length} new.</p><p class="k-meta">Each rating is saved to collections/${esc(c.id)}/items.json as you rate it
      (review history only). Space reveals, 1–4 rate, Backspace undoes the last rating, Esc ends.</p>`,
  });
  document.querySelector('#k-dialog [type=submit]')?.focus();
  if (!ok || ctx.stale()) { if (!ctx.stale()) location.replace(collHref(c)); return; }
  let s = ses.startSession(queue), busy = false;
  const end = () => { removeEventListener('keydown', onKey); if (!ctx.stale()) location.replace(collHref(c)); };
  const paint = () => {
    if (ses.isFinished(s)) {
      const n = ses.summary(s);
      el.innerHTML = `<div class="k-page nt-review"><section class="k-card nt-card"><h2>Review finished</h2><p class="k-meta">${n.total} items reviewed</p>
        <div class="k-row">${sch.RATINGS.map(r => chip(`${sch.RATING_LABELS[r]} ${n[r]}`)).join('')}</div>${button('Done', { act: 'end', tone: 'primary' })}</section></div>`;
      el.firstElementChild.onclick = onClick;
      return;
    }
    const entry = ses.currentEntry(s), item = itemsOf(c.id).find(i => i.id === entry.itemId);
    if (!item) { s = ses.skip(s); paint(); return; }
    const section = c.fields.find(f => f.id === 'section'), label = section && u.optionOf(section, item.values.section)?.label;
    const prev = sch.previewIntervals(item.reviews);
    const links = (item.values.links ?? []).map(d => d.kind === 'link' && /^https?:/i.test(d.url) ? `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.name)}</a>` : esc(d.name)).join(' · ');
    el.innerHTML = `<div class="k-page nt-review"><div class="nt-rtop"><span class="k-meta">${s.index + 1} / ${s.queue.length}</span>
      <span class="nt-progress"><span style="width:${Math.round(s.index / s.queue.length * 100)}%"></span></span>
      ${button('Undo · Backspace', { act: 'undo', size: 'sm', attrs: s.log.length ? '' : 'disabled' })}${button('End · Esc', { act: 'end', size: 'sm' })}</div>
      <section class="k-card nt-card"><div class="k-meta">${esc(c.name)}${label ? ` · ${esc(label)}` : ''}</div><h2>${esc(titleOf(c, item))}</h2>
      ${s.revealed ? `<div class="nt-answer">${item.values.notes ? mdHtml(m, item.values.notes) : '<p class="k-meta">No notes yet.</p>'}${links ? `<p>${links}</p>` : ''}
        <a href="#/notes/learn/${esc(c.id)}/${esc(item.id)}">Edit note</a></div>`
        : button('Reveal notes · Space', { act: 'reveal' })}</section>
      <div class="nt-rate">${sch.RATINGS.map((r, k) => `<button type="button" class="k-btn" data-rate="${r}" ${busy ? 'disabled' : ''}>${k + 1} · ${esc(sch.RATING_LABELS[r])} <span class="k-meta">${prev[r]} d</span></button>`).join('')}</div></div>`;
    el.firstElementChild.onclick = onClick;
  };
  const rate = async r => {
    if (busy || ses.isFinished(s)) return;
    busy = true;
    try {
      const saved = await call('review:add', c.id, ses.currentEntry(s).itemId, r);
      s = ses.rate(s, r, saved.reviews.at(-1).at);
    } catch (e) { ctx.toast(e.message, 'error'); }
    busy = false;
    paint();
  };
  const undo = async () => {
    const last = s.log.at(-1);
    if (!last || busy) return;
    busy = true;
    try { await call('review:undo', last.collectionId, last.itemId, last.at); s = ses.undo(s); } catch (e) { ctx.toast(e.message, 'error'); }
    busy = false;
    paint();
  };
  const onKey = e => {
    if (ctx.stale()) { removeEventListener('keydown', onKey); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea, select')) return;
    if (e.key === ' ') { s = ses.reveal(s); paint(); } else if (e.key >= '1' && e.key <= '4') rate(sch.RATINGS[Number(e.key) - 1]);
    else if (e.key === 'Backspace') undo(); else if (e.key === 'Escape') end(); else return;
    e.preventDefault();
  };
  addEventListener('keydown', onKey);
  const onClick = e => {
    const b = e.target.closest('[data-rate],[data-act]');
    if (!b) return;
    b.blur();
    if (b.dataset.rate) rate(b.dataset.rate);
    else if (b.dataset.act === 'reveal') { s = ses.reveal(s); paint(); } else if (b.dataset.act === 'undo') undo(); else if (b.dataset.act === 'end') end();
  };
  S.rerender = null;
  paint();
}
