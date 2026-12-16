import { parseHash } from './router.js';
import { api, confirm, toast, icon, esc, skeleton, empty, button } from '../ui/kit.js';
import { isOn } from './features.js';
import today from '../ws/today/index.js';
import sprint from '../ws/sprint/index.js';
import notes from '../ws/notes/index.js';
import settings from './settings.js';
import setup from './setup.js';
import { setupPalette } from './palette.js';
import { notify } from './notify.js';

const WS = [today, sprint, notes];
const BOTTOM = [
  { id: 'agents', title: 'Agents', href: '#/sprint/agents', icon: 'claude', needs: ['sprint'] },
  { id: 'sync', title: 'Sync', href: '#/sprint/sync', icon: 'sync', needs: ['sprint'] },
  { id: 'settings', title: 'Settings', href: '#/settings', icon: 'settings' },
];
const byId = new Map([...WS, settings, setup].map(w => [w.id, w]));
const $ = s => document.querySelector(s);

const listeners = new Map();
const state = { settings: {}, today: null, current: null };
const live = () => WS.filter(w => w.id === 'today' || isOn(state.settings, w.id));
const bottom = () => BOTTOM.filter(b => (b.id !== 'agents' || isOn(state.settings, 'claude') || isOn(state.settings, 'codex')) && (b.needs ?? []).every(id => isOn(state.settings, id)));

const ctx = {
  api,
  confirm,
  toast,
  get settings() { return state.settings; },
  go: hash => { location.hash = hash; },
  on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); },
  emit(event, data) { for (const fn of listeners.get(event) ?? []) fn(data); },
  get jobs() { return state.today?.jobs ?? []; },
  get today() { return state.today; },
  async refreshToday() { await pollToday(); ctx.refreshMenu(); },
  async saveSettings(patch) { state.settings = await api('/api/settings', { body: patch }); return state.settings; },
  notify,
  setTitle: text => setTitle(text),
  refreshMenu: () => { const w = byId.get(state.current); if (w) paintMenu(w); },
};

function paintRail(active) {
  const link = w => `<a class="ws" href="${w.href ?? `#/${w.id}`}" ${w.id === active ? 'aria-current="page"' : ''}>${icon(w.icon ?? w.id)}<span>${esc(w.title)}</span></a>`;
  $('#rail').innerHTML = `<a class="logo" href="#/today" aria-label="Sprint HQ home">S</a>${live().map(link).join('')}<span class="grow"></span>${bottom().map(link).join('')}`;
}

let menuSeq = 0;
async function paintMenu(w) {
  const seq = ++menuSeq;
  $('#m-title').textContent = w.title;
  $('#m-context').textContent = typeof w.context === 'function' ? w.context(ctx) : (w.context ?? '');
  $('#sprint-pick').hidden = w.id !== 'sprint';
  $('#m-primary').hidden = !w.primary;
  if (w.primary) $('#m-primary').innerHTML = `<a class="k-btn primary" href="${esc(w.primary.href)}">${icon('plus', 16)}${esc(w.primary.label)}</a>`;
  let groups;
  try { groups = await (w.menu?.(ctx) ?? []); } catch (e) { console.error(`[${w.id}] menu failed:`, e); groups = []; }
  if (seq !== menuSeq) return;
  $('#m-context').textContent = typeof w.context === 'function' ? w.context(ctx) : (w.context ?? '');
  $('#m-groups').innerHTML = groups.map(g => `<div class="m-group">${esc(g.label)}</div>${g.items.map(it =>
    `<a class="m-item" href="${esc(it.href)}" data-href="${esc(it.href)}"><span class="lbl">${esc(it.label)}</span>${it.count != null && it.count !== ''
      ? `<span class="count ${it.warn ? 'warn' : ''}">${esc(it.count)}</span>` : ''}</a>`).join('')}`).join('');
  markMenu();
}

function markMenu() {
  const hash = location.hash;
  const items = [...document.querySelectorAll('#m-groups a.m-item')];
  const best = items.filter(a => hash === a.dataset.href || hash.startsWith(a.dataset.href + '/'))
    .sort((a, b) => b.dataset.href.length - a.dataset.href.length)[0] ?? (/^#\/[a-z]+$/.test(hash) ? items[0] : null);
  items.forEach(a => a.toggleAttribute('aria-current', a === best));
  if (best) best.setAttribute('aria-current', 'page');
}

function setTitle(text) { $('#tb-title').textContent = text ?? ''; }

let pageSeq = 0;
async function route() {
  const { ws, page, params, redirect } = parseHash(location.hash);
  if (redirect) { location.replace(redirect); return; }
  if (!state.settings.instance?.onboarded && ws !== 'setup') { location.replace('#/setup'); return; }
  const w = byId.get(ws) ?? today;
  const switched = state.current !== w.id;
  state.current = w.id;
  document.getElementById('app').classList.remove('menu-open');
  paintRail(w.id);
  $('#tb-ws').textContent = w.title;
  if (switched) paintMenu(w); else markMenu();
  const el = $('#ws');
  if (w.id !== 'settings' && w.id !== 'setup' && !live().includes(w)) {
    setTitle(w.title);
    const profile = state.settings.profiles?.find(p => p.id === state.settings.profile)?.name ?? '';
    el.innerHTML = `<div class="k-page">${empty(`${w.title} is turned off`, `It is off in the profile ${profile}. Turn it on in Settings.`, button('Open Settings', { href: '#/settings', tone: 'primary' }))}</div>`;
    return;
  }
  const pages = w.pages ?? {};
  const name = pages[page] ? page : Object.keys(pages)[0];
  const seq = ++pageSeq;
  setTitle(w.pageTitles?.[name] ?? w.title);
  el.innerHTML = `<div class="k-page">${skeleton(5)}</div>`;
  try {
    // Inherit rather than spread: a spread copies ctx.settings once, so a page would keep reading settings it just changed.
    await pages[name]?.(el, params, Object.assign(Object.create(ctx), { stale: () => seq !== pageSeq }));
  } catch (e) {
    if (seq === pageSeq) el.innerHTML = `<div class="k-page"><div class="k-card k-dialog-error" role="alert">${esc(e.message)}</div></div>`;
  }
}

async function paletteItems() {
  const out = [];
  for (const w of live()) {
    let groups = [];
    try { groups = await (w.menu?.(ctx) ?? []); } catch { /* menu unavailable: skip its entries */ }
    out.push({ kind: w.title, label: w.title, run: () => ctx.go(`#/${w.id}`) });
    for (const g of groups) for (const it of g.items) out.push({ kind: w.title, label: `${w.title} · ${it.label}`, run: () => ctx.go(it.href) });
    try { for (const c of await (w.commands?.(ctx) ?? [])) out.push({ kind: w.title, label: c.label, hint: c.hint, run: c.run }); } catch { /* skip */ }
  }
  out.push({ kind: 'Settings', label: 'Settings', run: () => ctx.go('#/settings') });
  for (const p of state.settings.profiles ?? []) if (p.id !== state.settings.profile) out.push({ kind: 'Settings', label: `Profile: ${p.name}`, run: () => switchProfile(p.id) });
  return out;
}

async function switchProfile(id) {
  await ctx.saveSettings({ profile: id });
  location.reload();
}

let todayTimer = null, todaySeq = 0;
async function pollToday() {
  clearTimeout(todayTimer);
  todayTimer = setTimeout(pollToday, 20_000);
  const seq = ++todaySeq;
  let d;
  try { d = await api('/api/today'); } catch { return; }
  if (seq !== todaySeq) return;
  state.today = d;
  const n = state.today.waiting.length;
  const b = $('#waiting-all');
  b.hidden = !n;
  b.querySelector('.lbl').textContent = `${n} waiting`;
  b.title = state.today.waiting.map(w => w.title).join('\n');
  document.title = n ? `(${n}) Sprint HQ` : 'Sprint HQ';
  const running = state.today.jobs.filter(j => j.state === 'running').length;
  $('#jobs-btn .lbl').textContent = running ? `${running} job${running > 1 ? 's' : ''}` : 'Jobs';
  $('#jobs-icon').innerHTML = running ? `<span class="spin" style="display:inline-flex;color:var(--green)">${icon('spinner', 14)}</span>` : '';
  if (!$('#jobs').hidden) paintJobs();
  ctx.emit('today', state.today);
}

function paintJobs() {
  const jobs = state.today?.jobs ?? [];
  const tone = { running: 'green', failed: 'red', done: '', queued: 'blue' };
  $('#jobs-body').innerHTML = jobs.length ? jobs.map(j => `<a class="job" href="${esc(j.href ?? '#')}">
    <span class="k-chip ${tone[j.state] ?? ''}">${esc(j.state)}</span><span><strong>${esc(j.label)}</strong><span class="k-meta">${esc(j.workspace ?? '')}${j.detail ? ` · ${esc(j.detail)}` : ''}</span></span></a>`).join('')
    : '<div class="k-empty">Nothing running. Jobs started from any workspace show up here.</div>';
}

function setJobs(open) {
  $('#jobs').hidden = !open;
  $('#jobs-btn').setAttribute('aria-expanded', open);
  if (open) { paintJobs(); $('#jobs-close').focus(); }
}

async function init() {
  $('#find-icon').innerHTML = icon('search', 16);
  $('#menu-toggle').innerHTML = icon('menu', 18);
  $('#menu-toggle').onclick = () => {
    const open = document.getElementById('app').classList.toggle('menu-open');
    $('#menu-toggle').setAttribute('aria-expanded', open);
  };
  $('#jobs-btn').onclick = () => setJobs($('#jobs').hidden);
  $('#jobs-close').onclick = () => setJobs(false);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#jobs').hidden) setJobs(false); });
  try { state.settings = await api('/api/settings'); } catch { /* defaults */ }
  $('#avatar').textContent = (state.settings.instance?.name ?? '').split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase() || '·';
  setupPalette(paletteItems);
  addEventListener('hashchange', route);
  new EventSource('/api/events').onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.kind === 'event') ctx.emit('event', m.event); else ctx.emit('refresh', m.kind);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ctx.emit('visible'); });
  if (state.settings.instance?.onboarded) await Promise.all(live().map(w => w.init?.(ctx)));
  await route();
  pollToday();
}

init();
