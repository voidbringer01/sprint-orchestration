import { esc, chip, button, card, unavailable, ago, empty, pollLine } from '../../ui/kit.js';

const KIND_TONE = { session: 'amber', question: 'olive', review: 'blue', mention: 'blue', build: 'red', task: '' };
const CARDS = [['notes', 'Tasks'], ['sprint', 'Sprint']];

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

function waitingList(items) {
  if (!items.length) return empty('Nothing is waiting on you', 'Claude sessions, reviews and questions that need you show up here.');
  return items.map(w => `<div class="k-list-row">
    ${chip(w.label ?? w.kind, KIND_TONE[w.kind] ?? '')}
    <div class="k-grow"><div class="k-title">${esc(w.title)}</div><div class="k-meta">${esc([w.blocksOthers ? 'blocks others' : null, w.meta, ago(w.since)].filter(Boolean).join(' · '))}</div></div>
    ${w.link ? button(w.action ?? 'Open', { href: w.link, size: 'sm' }) : ''}
    ${button('Snooze', { act: 'wait-snooze', size: 'sm', attrs: `data-id="${esc(w.id)}"` })}
    ${button('Done', { act: 'wait-done', size: 'sm', attrs: `data-id="${esc(w.id)}" data-since="${esc(w.since)}"` })}</div>`).join('');
}

function recentList(events = []) {
  if (!events.length) return empty('Nothing happened in the last day', 'Sessions waiting, PR and CI changes, tracker status and what you did in HQ show up here.');
  return events.map(e => `<a class="k-list-row" href="${esc(e.key ? `#/sprint/t/${e.key.split('-').pop()}` : '#/sprint/sync')}" style="color:var(--text)">
    <div class="k-grow"><div class="k-title">${e.key ? `<span class="mono" style="color:var(--accent);margin-right:8px">${esc(e.key)}</span>` : ''}${esc(e.text)}</div>
    <div class="k-meta">${esc(ago(e.at))}</div></div></a>`).join('');
}

function workspaceCard(id, fallbackTitle, s) {
  const c = s?.card;
  const title = c?.title ?? fallbackTitle;
  const action = c?.link ? `<a href="${esc(c.link.href)}" class="k-meta">${esc(c.link.label)}</a>` : '';
  if (!s?.ok) return card({ title, body: unavailable(`#/today`) });
  if (!c) return card({ title, action: `<a href="#/${id}" class="k-meta">Open</a>`, body: '<p class="k-meta">Nothing to show yet.</p>' });
  const items = (c.items ?? []).map(i => `<a href="${esc(i.href ?? `#/${id}`)}" class="k-row" style="justify-content:space-between;min-height:36px;color:var(--text);border-bottom:1px solid var(--line)">
    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${i.key ? `<span class="mono" style="color:var(--accent);margin-right:8px">${esc(i.key)}</span>` : ''}${esc(i.label)}</span>
    ${i.state ? chip(i.state, i.tone ?? '') : i.meta ? `<span class="k-meta">${esc(i.meta)}</span>` : ''}</a>`).join('');
  return card({ title, action, body: `${c.text ? `<p class="k-meta" style="margin:0 0 10px">${esc(c.text)}</p>` : ''}${items}` });
}

/** Paints from the shell's last /api/today at once, then from a fresh one, then on every poll. */
const livePage = render => async (el, _params, ctx) => {
  const paint = d => {
    el.innerHTML = render(d);
    el.querySelectorAll('[data-retry]').forEach(a => a.onclick = e => { e.preventDefault(); load(); });
    el.querySelectorAll('[data-act="wait-done"]').forEach(b => b.onclick = () => update({ id: b.dataset.id, done: true, since: b.dataset.since || null }));
    el.querySelectorAll('[data-act="wait-snooze"]').forEach(b => b.onclick = () => update({ id: b.dataset.id, snoozeMinutes: 240 }));
  };
  const load = async () => { const d = await ctx.api('/api/today'); if (!ctx.stale()) paint(d); };
  const update = async body => {
    try { await ctx.api('/api/today/waiting', { body }); await load(); } catch (e) { ctx.toast(e.message, 'error'); }
  };
  if (ctx.today) paint(ctx.today);
  await load();
  const off = ctx.on('today', d => { if (ctx.stale()) off(); else paint(d); });
};

const waitingPage = livePage(d => `<div class="k-page">
  <div class="k-page-head"><div><h1>Waiting on you</h1><p>${d.waiting.length || 'Nothing'} · blockers first, then oldest · from every workspace</p></div></div>
  ${card({ title: 'Waiting on you', flush: true, body: waitingList(d.waiting) })}</div>`);

const home = livePage(d => {
  const n = d.waiting.length;
  const ws = d.workspaces;
  const checks = pollLine(d.polls ?? []);
  return `<div class="k-page">
    <div class="k-page-head">
      <div><h1>${greeting()}</h1><p>${n ? `${n} thing${n > 1 ? 's' : ''} wait${n > 1 ? '' : 's'} for you` : 'Nothing waits for you'} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
      <div class="k-row">${button('Standup report', { href: '#/sprint/standup' })}${button('Claude sessions', { href: '#/sprint/sessions', tone: 'primary' })}</div>
    </div>
    ${card({ title: 'Waiting on you', meta: 'Blockers first · then oldest · from every workspace', flush: true, body: waitingList(d.waiting) })}
    ${card({ title: 'Last 24 hours', meta: 'Newest first · from the event log', flush: true, body: recentList(d.recent) })}
    <div class="k-grid">${CARDS.map(([id, t]) => workspaceCard(id, t, ws[id])).join('')}</div>
    ${checks ? `<footer class="k-meta">Automatic checks: ${checks}</footer>` : ''}
  </div>`;
});

export default {
  id: 'today',
  title: 'Today',
  icon: 'today',
  context: () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
  menu: ctx => [{ label: 'Focus', items: [
    { label: 'My day', href: '#/today' },
    { label: 'Waiting on me', href: '#/today/waiting', count: ctx.today?.waiting.length || null, warn: true },
  ] }],
  pages: { home, waiting: waitingPage },
  pageTitles: { home: 'My day', waiting: 'Waiting on me' },
};
