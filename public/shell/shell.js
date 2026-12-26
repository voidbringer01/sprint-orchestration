import { home, navigation, projectStorage } from './workspaces.js';
import product, { hasSource } from '../ws/product/index.js';
import { parseHash } from './router.js';
import { crumbs, detailParent } from './crumbs.js';
import { scrollMemory } from './scroll.js';
import { api, confirm, toast, icon, esc, skeleton, holdFocus, animate } from '../ui/kit.js';
import { jobsHtml } from './jobs.js';
import today from '../ws/today/index.js';
import notes from '../ws/notes/index.js';
import settings from './settings.js';
import setup from './setup.js';
import { setupPalette } from './palette.js';
import { notify } from './notify.js';

const WS = [today, product, notes];
let nav, stream, sprintReady, currentMode, activationId = 0;
const BOTTOM = [
  { id: 'sync', title: 'Sync', href: '#/sprint/sync', icon: 'sync', needs: ['sprint'] },
  { id: 'settings', title: 'Settings', href: '#/settings', icon: 'settings' },
];
const byId = new Map([...WS, settings, setup].map(w => [w.id, w]));
const $ = s => document.querySelector(s);

const listeners = new Map();
const state = { settings: {}, today: null, jobs: [], current: null };
const live = () => WS.filter(w => nav.allowed(w.id));
const bottom = () => BOTTOM.filter(b => (b.needs ?? []).every(nav.allowed));

const ctx = {
  api,
  confirm,
  toast,
  get development() { return nav.active === 'development'; },
  get both() { return nav.both; },
  get storageKey() { return projectStorage(state.settings); },
  get todayPath() { return nav.active === 'product' ? '/api/today?workspace=product' : '/api/today'; },
  productSource: key => nav.both && hasSource(key),
  openTicket(ticket, task, go = ctx.go) {
    if (ticket.linked) return go('#/sprint/linked/' + ticket.key);
    localStorage.setItem(ctx.storageKey + ':sprint', ticket.sprint);
    if (ctx.development) ctx.emit('select-sprint', ticket.sprint);
    else state.handoff = { ...ticket, task };
    go('#/sprint/t/' + ticket.key.split('-')[1]);
  },
  get settings() { return state.settings; },
  go: hash => { location.hash = hash; },
  on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return () => listeners.get(event).delete(fn); },
  emit(event, data) { for (const fn of listeners.get(event) ?? []) fn(data); },
  get today() { return state.today; },
  async refreshToday() { await pollToday(); ctx.refreshMenu(); },
  async saveSettings(patch) { state.settings = await api('/api/settings', { body: patch }); return state.settings; },
  notify,
  setTitle,
  get detailParent() { return currentRoute?.parent; },
  refreshMenu: () => { const w = byId.get(state.current); if (w) paintMenu(w); },
};

let shownProjects = '';
function paintProjects(projects = []) {
  const picker = $('#project-switch');
  const html = projects.map(p => `<option value="${esc(p.url)}" ${p.current ? 'selected' : ''}>${esc(p.name)}${p.waiting == null ? ' (not answering)' : p.waiting ? ` (${p.waiting})` : ''}</option>`).join('');
  if (html === shownProjects) return;
  picker.innerHTML = shownProjects = html;
  picker.hidden = !projects.length;
  picker.onchange = () => {
    const url = picker.value;
    picker.value = projects.find(p => p.current).url; // Back must not show the other project's name here
    location.href = url;
  };
}

function paintRail(active) {
  const picker = $('#workspace-switch');
  picker.hidden = !nav.both || active === 'setup';
  picker.innerHTML = ['product', 'development'].map(id =>
    `<button type="button" data-mode="${id}" aria-pressed="${nav.active === id}">${id === 'product' ? 'Product' : 'Development'}</button>`).join('');
  picker.onclick = e => { if (e.target.dataset.mode) ctx.go(nav.resume(e.target.dataset.mode)); };
  const current = bottom().find(b => location.hash.startsWith(b.href))?.id ?? active;
  const badge = w => w.badge?.(ctx) ? '<i class="badge" aria-hidden="true"></i><span class="sr-only">, needs you</span>' : '';
  const link = w => `<a class="ws" href="${w.href ?? `#/${w.id}`}" ${w.id === current ? 'aria-current="page"' : ''}>${icon(w.icon ?? w.id)}<span>${esc(w.title)}</span>${badge(w)}</a>`;
  $('#rail').innerHTML = `<a class="logo" href="${home(nav.active)}" aria-label="Sprint HQ home">S</a>${live().map(link).join('')}<span class="grow"></span>${bottom().map(link).join('')}`;
}

const menus = new Map();
function showGroups(html) {
  const box = $('#m-groups'), refocus = holdFocus(box);
  box.innerHTML = html;
  markMenu();
  refocus();
}

let menuSeq = 0, menuOf = null;
async function paintMenu(w) {
  const seq = ++menuSeq;
  if (menuOf !== w.id) {
    menuOf = w.id;
    showGroups(menus.get(w.id) ?? '');
  }
  $('#m-title').textContent = w.title;
  $('#m-title').hidden = w.id === 'sprint';
  $('#m-context').textContent = typeof w.context === 'function' ? w.context(ctx) : (w.context ?? '');
  $('#sprint-pick').hidden = w.id !== 'sprint';
  paintProgress(w);
  $('#m-primary').hidden = !w.primary;
  if (w.primary) $('#m-primary').innerHTML = `<a class="k-btn primary" href="${esc(w.primary.href)}">${icon('plus', 16)}${esc(w.primary.label)}</a>`;
  let groups;
  try { groups = await (w.menu?.(ctx) ?? []); } catch (e) { console.error(`[${w.id}] menu failed:`, e); groups = []; }
  if (seq !== menuSeq) return;
  $('#m-context').textContent = typeof w.context === 'function' ? w.context(ctx) : (w.context ?? '');
  paintProgress(w);
  const html = groups.map(g => group(w, g)).join('');
  if (html !== menus.get(w.id)) showGroups(html);
  menus.set(w.id, html);
}

function paintProgress(w) {
  const done = w.progress?.();
  $('#m-progress').hidden = done == null;
  if (done != null) $('#m-progress i').style.width = `${Math.round(done * 100)}%`;
}

const foldKey = (w, g) => `${ctx.storageKey}:fold:${w.id}:${g.label}`;

function group(w, g) {
  const items = g.items.map(item).join('');
  if (!g.fold) return `<div class="m-group">${esc(g.label)}</div>${items}`;
  const closed = (localStorage.getItem(foldKey(w, g)) ?? (g.closed ? '1' : '0')) === '1';
  return `<button type="button" class="m-group fold" data-fold="${esc(foldKey(w, g))}" aria-expanded="${!closed}"><span>${esc(g.label)}${g.count ? ` · ${esc(g.count)}` : ''}</span>${icon('chevron', 14)}</button>
    <div class="m-items" ${closed ? 'hidden' : ''}>${items}</div>`;
}

const item = it => `<a class="m-item" href="${esc(it.href)}" data-href="${esc(it.href)}"${it.hint ? ` title="${esc(it.hint)}"` : ''}>${it.dot != null
  ? `<i class="m-dot ${esc(it.dot)}" aria-hidden="true"></i>` : it.icon ? icon(it.icon, 16) : ''}<span class="lbl">${esc(it.label)}</span>${it.hint ? `<span class="sr-only">, ${esc(it.hint)}</span>` : ''}${it.count != null && it.count !== ''
  ? `<span class="count ${it.warn ? 'warn' : ''}">${esc(it.count)}</span>` : ''}</a>`;

function toggleFold(e) {
  const b = e.target.closest('[data-fold]');
  if (!b) return;
  const open = b.getAttribute('aria-expanded') !== 'true';
  b.setAttribute('aria-expanded', open);
  b.nextElementSibling.hidden = !open;
  localStorage.setItem(b.dataset.fold, open ? '0' : '1');
}

function markMenu() {
  const hash = location.hash;
  const items = [...document.querySelectorAll('#m-groups a.m-item')];
  // Sync has its own button in the rail; the shorter #/sprint of the Board must not match it too.
  const own = BOTTOM.find(b => (hash + '/').startsWith(b.href + '/'))?.href.length ?? 0;
  const best = items.filter(a => a.dataset.href.length >= own && (hash === a.dataset.href || hash.startsWith(a.dataset.href + '/')))
    .sort((a, b) => b.dataset.href.length - a.dataset.href.length)[0] ?? (/^#\/[a-z]+$/.test(hash) ? items[0] : null);
  items.forEach(a => a.toggleAttribute('aria-current', a === best));
  if (best) best.setAttribute('aria-current', 'page');
}

$('#crumbs').onclick = async e => {
  const button = e.target.closest('[data-copy-id]');
  if (!button) return;
  const id = button.textContent;
  try {
    await navigator.clipboard.writeText(id);
    toast('Copied ' + id);
  } catch { toast('Could not copy ' + id, 'error'); }
};

let currentRoute;
let shownCrumbs = '';
/** parents: the pages between the workspace and this one, [{ label, href }]. */
function setTitle(text, parents = [], { copy = false } = {}) {
  const html = crumbs([{ label: byId.get(state.current).title, href: `#/${state.current}` }, ...parents], text, copy);
  // A live repaint sets the same title again: keep the links, one may have the focus.
  if (html !== shownCrumbs) $('#crumbs').innerHTML = shownCrumbs = html;
}

async function activate(mode) {
  currentMode = mode;
  state.today = null;
  clearTimeout(todayTimer);
  todaySeq++;
  setJobs(false);
  for (const id of ['sync', 'commit', 'waiting-all']) $('#' + id).hidden = true;
  $('#jobs-btn').hidden = mode !== 'development';
  $('#waiting-all').href = home(mode) + '/waiting';
  $('#pq').placeholder = mode === 'development' ? 'Jump to a page, ticket, repo, note or action…' : 'Find a page, note or action…';
  document.title = 'Sprint HQ';
  stream?.close();
  if (mode === 'development') {
    const activation = ++activationId;
    sprintReady ??= Promise.all([import('../ws/sprint/index.js'), import('../ws/agents/index.js')]).then(async ([{ default: sprint }, { default: agents }]) => {
      WS.splice(1, 0, sprint, agents);
      for (const w of [sprint, agents]) byId.set(w.id, w);
      await sprint.init(ctx);
    });
    await sprintReady;
    if (!ctx.development || activation !== activationId) return;
    if (state.handoff) {
      ctx.emit('select-sprint', state.handoff.sprint);
      if (state.handoff.task) ctx.emit('local-work', state.handoff);
      state.handoff = null;
    }
    ctx.emit('development');
    stream = new EventSource('/api/events');
    stream.onopen = () => ctx.emit('task', {});
    stream.onmessage = e => {
      if (!ctx.development) return;
      const m = JSON.parse(e.data);
      if (m.kind === 'task') { ctx.emit('task', m); return; }
      if (m.kind === 'event') ctx.emit('event', m.event); else ctx.emit('refresh', m.kind);
    };
  }
  pollToday();
  loadJobs();
}

const places = scrollMemory({ history, storage: sessionStorage });
const SKELETON_AFTER = 150;
let pageSeq = 0, shownPage = null;
async function route() {
  const { ws, page, params, redirect } = parseHash(location.hash);
  if (redirect) { location.replace(redirect); return; }
  if (!state.settings.instance?.onboarded && ws !== 'setup') { location.replace('#/setup'); return; }
  if (!nav.enter(location.hash)) {
    toast('This workspace is unavailable. Check your workspace in Settings.', 'error');
    location.replace(home(nav.active));
    return;
  }
  const seq = ++pageSeq;
  if (ws !== 'setup' && currentMode !== nav.active) await activate(nav.active);
  else if (ctx.development) await sprintReady;
  if (seq !== pageSeq) return;
  const w = byId.get(ws) ?? today;
  const switched = state.current !== w.id;
  state.current = w.id;
  document.getElementById('app').classList.remove('menu-open');
  paintRail(w.id);
  if (switched) paintMenu(w); else markMenu();
  const pages = w.pages ?? {};
  if (page && !Object.hasOwn(pages, page)) {
    toast('Page unavailable. Opening the workspace home.', 'error');
    location.replace(home(nav.active));
    return;
  }
  const name = page || Object.keys(pages)[0];
  const title = w.pageTitles?.[name] ?? w.title;
  const detail = (ws === 'sprint' && (name === 't' || (name === 'prs' && params.length > 1))) ||
    (ws === 'product' && name === 'idea');
  const detailId = detail ? [ws, name, ...params.slice(0, name === 'prs' ? 2 : 1)].join('/') : null;
  const parent = detail ? detailParent(currentRoute, ws, detailId, history.state?.detailParent) : null;
  if (detail && history.state?.detailParent === undefined) history.replaceState({ ...history.state, detailParent: parent }, '');
  const list = !params.length && !['draft', 'sync', 'idea', 'linked', 't'].includes(name) ? { label: title, href: location.hash } : null;
  currentRoute = { ws, detailId, parent, list };
  setTitle(title);

  // The new page is built hidden next to the old one, which stays until the new one has something to show.
  const root = $('#ws'), entry = places.entry(), id = [w.id, name, params[0]].join('/');
  const tabs = id === shownPage ? root.querySelector(':scope > :not([hidden]) :is(.k-tabs, .k-side)') : null;
  const marked = tabs?.matches('.k-side') ? 'aria-current' : 'aria-selected';
  root.querySelector(':scope > [hidden]')?.remove();
  const el = document.createElement('div');
  el.hidden = true;
  el.innerHTML = `<div class="k-page">${skeleton(5)}</div>`;
  root.prepend(el);
  const wait = el.firstElementChild, painted = () => el.firstElementChild !== wait;
  let timer, landed;
  const arrive = () => {
    const y = places.show(entry), bar = tabs && el.querySelector('.k-tabs');
    scrollTo(0, 0);
    // Room below a short tab, so the tabs stay at the same height on the screen from one tab to the next.
    if (bar) el.style.minHeight = `${bar.getBoundingClientRect().top + innerHeight}px`;
    if (y == null) bar?.scrollIntoView(); else scrollTo(0, y);
    landed = scrollY;
    if (document.activeElement === document.body) el.querySelector('[autofocus]')?.focus({ preventScroll: true });
  };
  // The underline starts at the tab that was left; a page that is ready midway continues it from there.
  const left = tabs?.querySelector(`[${marked}="true"]`);
  const from = left && { x: left.offsetLeft, y: left.offsetTop, w: left.offsetWidth, at: performance.now() };
  const slideLine = tab => {
    if (!from || !tab || tab.offsetTop !== from.y) return;
    const a = animate(tab, [{ transform: `translateX(${from.x - tab.offsetLeft}px) scaleX(${from.w / tab.offsetWidth})` }, { transform: 'none' }], 220, { pseudoElement: '::after' });
    if (a) a.currentTime = performance.now() - from.at;
  };
  const show = () => {
    clearInterval(timer);
    if (seq !== pageSeq || !el.hidden) return;
    const onTab = tabs?.contains(document.activeElement);
    places.leave(scrollY);
    el.hidden = false;
    while (el.nextSibling) el.nextSibling.remove();
    root.removeAttribute('aria-busy');
    shownPage = id;
    if (onTab) el.querySelector(`:is(.k-tabs, .k-side) [${marked}="true"]`)?.focus({ preventScroll: true });
    arrive();
    if (tabs) {
      slideLine(el.querySelector('.k-tabs [aria-selected="true"]'));
      for (const x of el.querySelectorAll('.k-tabs ~ *')) animate(x, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 160);
    }
  };
  if (!el.nextElementSibling) show();
  else {
    root.setAttribute('aria-busy', 'true');
    const to = tabs && [...tabs.querySelectorAll('a')].find(a => `${location.hash}/`.startsWith(`${a.getAttribute('href')}/`));
    if (to) for (const a of tabs.querySelectorAll('a')) a.setAttribute(marked, a === to);
    slideLine(to);
    timer = setInterval(() => { if (seq !== pageSeq || !tabs || painted()) show(); }, SKELETON_AFTER);
  }
  try {
    // Inherit rather than spread: a spread copies ctx.settings once, so a page would keep reading settings it just changed.
    await pages[name]?.(el, params, Object.assign(Object.create(ctx), { stale: () => seq !== pageSeq, setTitle: (...a) => { if (seq === pageSeq) setTitle(...a); } }));
  } catch (e) {
    if (seq === pageSeq) el.innerHTML = `<div class="k-page"><div class="k-card k-dialog-error" role="alert">${esc(e.message)}</div></div>`;
  }
  if (seq !== pageSeq || !painted()) return;
  if (el.hidden) show(); else if (scrollY === landed) arrive();
}

async function paletteItems() {
  const out = [];
  for (const w of live()) {
    let groups = [];
    try { groups = await (w.menu?.(ctx) ?? []); } catch { /* menu unavailable: skip its entries */ }
    out.push({ kind: w.title, label: w.title, run: () => ctx.go(`#/${w.id}`) });
    for (const g of groups) for (const it of g.items) out.push({ kind: w.title, label: `${w.title} · ${it.label}`, run: () => ctx.go(it.href) });
    try { for (const c of await (w.commands?.(ctx) ?? [])) out.push({ kind: c.recent ? 'Recent' : w.title, label: c.label, hint: c.hint, run: c.run, recent: c.recent }); } catch { /* skip */ }
  }
  if (nav.both) {
    const target = ctx.development ? 'product' : 'development';
    out.push({ kind: 'Workspace', label: ctx.development ? 'Switch to Product' : 'Switch to Development', run: () => ctx.go(nav.resume(target)) });
  }
  for (const p of state.today?.projects ?? []) if (!p.current) out.push({ kind: 'Project', label: `Switch to ${p.name}`, run: () => { location.href = p.url; } });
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
  try { d = await api(ctx.todayPath); } catch { return; }
  if (seq !== todaySeq) return;
  const before = state.today?.waiting.length;
  state.today = d;
  const n = state.today.waiting.length;
  const b = $('#waiting-all');
  b.hidden = !n;
  b.querySelector('.lbl').textContent = `${n} waiting`;
  b.title = state.today.waiting.map(w => w.title).join('\n');
  const project = d.projects?.find(p => p.current).name;
  document.title = `${n ? `(${n}) ` : ''}${project ? `${project} · ` : ''}Sprint HQ`;
  paintProjects(d.projects);
  if (state.current) paintRail(state.current);
  if (n !== before) ctx.refreshMenu();
  ctx.emit('today', state.today);
}

let jobsTimer = null, jobsSeq = 0;
async function loadJobs() {
  clearTimeout(jobsTimer);
  if (!ctx.development) return;
  jobsTimer = setTimeout(loadJobs, 20_000);
  const seq = ++jobsSeq;
  let jobs;
  try { ({ jobs } = await api('/api/jobs')); } catch { return; }
  if (seq !== jobsSeq || !jobs) return;
  state.jobs = jobs;
  const running = jobs.filter(j => j.state === 'running').length;
  $('#jobs-btn .lbl').textContent = running ? `${running} job${running > 1 ? 's' : ''}` : 'Jobs';
  $('#jobs-icon').innerHTML = running ? `<span class="spin" style="display:inline-flex;color:var(--green)">${icon('spinner', 14)}</span>` : '';
  if (!$('#jobs').hidden) paintJobs();
}

let jobType = '';
function paintJobs() {
  const body = $('#jobs-body'), refocus = holdFocus(body);
  body.innerHTML = jobsHtml(state.jobs, { type: jobType, open: new Set([...body.querySelectorAll('details[open]')].map(d => d.dataset.ticket)) });
  refocus();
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
  $('#jobs-body').onclick = e => {
    const type = e.target.closest('[data-type]');
    if (type) { jobType = type.dataset.type; paintJobs(); }
    const stop = e.target.closest('[data-act=job-stop]');
    const job = stop && state.jobs.find(j => j.id === stop.dataset.id);
    if (job) ctx.emit('stop-job', job);
  };
  ctx.on('refresh', kind => { if (['sessions', 'fetch', 'git', 'remote'].includes(kind)) loadJobs(); });
  ctx.on('task', e => { if (e.first || e.state !== 'running') loadJobs(); });
  $('#jobs-close').onclick = () => setJobs(false);
  $('#m-groups').onclick = toggleFold;
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#jobs').hidden) setJobs(false); });
  try { state.settings = await api('/api/settings'); } catch { /* defaults */ }
  $('#avatar').textContent = (state.settings.instance?.name ?? '').split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 2).toUpperCase() || '·';
  nav = navigation(state.settings, localStorage);
  if (!location.hash || location.hash === '#/') history.replaceState(history.state, '', nav.resume());
  history.scrollRestoration = 'manual';
  addEventListener('pagehide', () => { places.leave(scrollY); places.save(); });
  setupPalette(paletteItems, () => nav.active);
  addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ctx.emit('visible'); });
  if (state.settings.instance?.onboarded) await Promise.all(live().map(w => w.init?.(ctx)));
  await route();
}

init();
