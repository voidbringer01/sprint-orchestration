import { esc, chip, button, card, unavailable, ago, empty, pollLine, holdFocus, animate } from '../../ui/kit.js';
import { workLogDialog } from './worklog.js';
import { meetingsCard } from './meetings.js';
import { isOn } from '../../shell/features.js';

const KIND_TONE = { session: 'amber', pipeline: 'amber', question: 'olive', review: 'blue', mention: 'blue', checkin: 'olive', build: 'red', production: 'red', task: '' };
const CARDS = [['notes', 'Tasks'], ['sprint', 'Sprint']];

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

const itemButton = (label, act, w, tone = '') => button(label, { act, tone, size: 'sm', attrs: `data-id="${esc(w.id)}" data-title="${esc(w.title)}" data-since="${esc(w.since)}" data-port="${esc(w.port)}"` });

function waitingList(items, actions = w => itemButton('Snooze', 'wait-snooze', w, 'ghost') + itemButton('Done', 'wait-done', w, 'ghost')) {
  if (!items.length) return empty('Nothing is waiting on you', 'Items that need your attention show up here.');
  return items.map(w => `<div class="k-list-row">
    <span class="k-kind">${w.project ? `<b class="wait-project">${esc(w.project)}</b>` : ''}${chip(w.label ?? w.kind, KIND_TONE[w.kind] ?? '')}</span>
    <div class="k-grow"><div class="k-title">${esc(w.title)}</div><div class="k-meta">${esc([w.blocksOthers ? 'blocks others' : null, w.meta, ago(w.since)].filter(Boolean).join(' · '))}</div></div>
    <div class="k-row-acts">${w.link ? button(w.action ?? 'Open', { href: w.link, size: 'sm', attrs: /^https?:(?!\/\/127\.0\.0\.1:)/.test(w.link) ? 'target="_blank" rel="noopener"' : '' }) : ''}
    ${actions(w)}</div></div>`).join('');
}

const scope = d => (d.projects ? 'all projects' : 'in this workspace');
const silent = d => (d.projects ?? []).filter(p => p.waiting == null).map(p => `<p class="k-meta attn-text" role="status">${esc(p.name)} is not answering, so what waits there is not in this list. It may still be starting; if this stays, restart Sprint HQ.</p>`).join('');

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
  if (!s?.ok) return card({ title, body: unavailable(location.hash) });
  if (!c) return card({ title, action: `<a href="#/${id}" class="k-meta">Open</a>`, body: '<p class="k-meta">Nothing to show yet.</p>' });
  const items = (c.items ?? []).map(i => `<a href="${esc(i.href ?? `#/${id}`)}" class="k-row" style="justify-content:space-between;min-height:36px;color:var(--text);border-bottom:1px solid var(--line)">
    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${i.key ? `<span class="mono" style="color:var(--accent);margin-right:8px">${esc(i.key)}</span>` : ''}${esc(i.label)}</span>
    ${i.state ? chip(i.state, i.tone ?? '') : i.meta ? `<span class="k-meta">${esc(i.meta)}</span>` : ''}</a>`).join('');
  return card({ title, action, body: `${c.text ? `<p class="k-meta" style="margin:0 0 10px">${esc(c.text)}</p>` : ''}${items}` });
}

/** Paints from the shell's last /api/today at once, then from a fresh one, then on every poll. */
const livePage = render => async (el, _params, ctx) => {
  let meetings = '', html, page;
  const paint = d => {
    const next = render(d, ctx);
    if (next !== html || !page.isConnected) {
      const refocus = holdFocus(el);
      el.innerHTML = html = next;
      page = el.firstElementChild;
      bindAll();
      refocus();
    }
    const slot = el.querySelector('[data-meetings]');
    if (!slot) return;
    ctx.api('/api/calendar').then(c => {
      const fresh = meetingsCard(c);
      if (slot.isConnected && fresh !== meetings) slot.innerHTML = fresh;
      meetings = fresh;
    }, () => {});
  };
  const bindAll = () => {
    const slot = el.querySelector('[data-meetings]');
    if (slot) slot.innerHTML = meetings;
    el.querySelector('[data-act=log-work]')?.addEventListener('click', () => workLogDialog(ctx));
    el.querySelectorAll('[data-retry]').forEach(a => a.onclick = e => { e.preventDefault(); load(); });
    const bind = (act, change, said) => el.querySelectorAll(`[data-act="${act}"]`).forEach(b => b.onclick = () => update({ id: b.dataset.id, title: b.dataset.title, ...(b.dataset.port && { port: Number(b.dataset.port) }), ...change(b) }, said, b.closest('.k-list-row'), act !== 'wait-restore'));
    bind('wait-done', b => ({ done: true, since: b.dataset.since || null }), 'Dismissed. Restore it under Waiting on me.');
    bind('wait-snooze', () => ({ snoozeMinutes: 240 }), 'Snoozed for 4 hours. Restore it under Waiting on me.');
    bind('wait-restore', () => ({ done: null, snoozeMinutes: 0 }), 'Restored.');
  };
  const load = async () => { const d = await ctx.api(ctx.todayPath); if (!ctx.stale()) paint(d); };
  const update = async (body, said, row, undo) => {
    try {
      await ctx.api('/api/today/waiting', { body });
      ctx.toast(said, '', undo && (() => update({ id: body.id, title: body.title, port: body.port, done: null, snoozeMinutes: 0 }, 'Restored.')));
      if (row) {
        row.style.overflow = 'hidden';
        await animate(row, [{ height: `${row.offsetHeight}px` }, { height: 0, paddingBlock: 0, opacity: 0 }], 180, { fill: 'forwards' })?.finished;
      }
      await ctx.refreshToday();
    } catch (e) { ctx.toast(e.message, 'error'); }
  };
  const off = ctx.on('today', d => { if (ctx.stale()) off(); else paint(d); });
  if (ctx.today) paint(ctx.today);
  await load();
};

const waitingPage = livePage(d => `<div class="k-page">
  <div class="k-page-head"><div><h1>Waiting on you</h1><p>${d.waiting.length || 'Nothing'} · blockers first, then oldest · ${scope(d)}</p></div></div>
  ${silent(d)}
  ${card({ title: 'Waiting on you', flush: true, body: waitingList(d.waiting) })}
  ${d.hidden?.length ? card({ title: 'Done or snoozed', meta: 'Hidden from Today', flush: true, body: waitingList(d.hidden, w => itemButton('Restore', 'wait-restore', w)) }) : ''}</div>`);

const home = livePage((d, ctx) => {
  const n = d.waiting.length;
  const ws = d.workspaces;
  const checks = pollLine(d.polls ?? []);
  return `<div class="k-page">
    <div class="k-page-head">
      <div><h1>${greeting()}</h1><p>${n ? `${n} thing${n > 1 ? 's' : ''} wait${n > 1 ? '' : 's'} for you` : 'Nothing waits for you'} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
      ${ctx.development ? `<div class="k-row">${button('Log work', { act: 'log-work' })}${button('Standup report', { href: '#/sprint/standup' })}${button('Sessions', { href: '#/agents/sessions', tone: 'primary' })}</div>` : ''}
    </div>
    ${silent(d)}
    ${card({ title: 'Waiting on you', meta: `Blockers first · then oldest · ${scope(d)}`, flush: true, body: waitingList(d.waiting) })}
    ${isOn(ctx.settings, 'calendar') ? '<div data-meetings></div>' : ''}
    ${ctx.development ? card({ title: 'Last 24 hours', meta: 'Newest first · from the event log', flush: true, body: recentList(d.recent) }) : ''}
    <div class="k-grid">${CARDS.map(([id, t]) => ws[id] ? workspaceCard(id, t, ws[id]) : '').join('')}</div>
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
