import { agentShort } from '../../shell/features.js';
import { esc, confirm, toast, holdFocus } from '../../ui/kit.js';

export { esc, toast };

export const state = {
  n: null,
  newWork: null,
  ctx: null,
  current: { ticket: null, questions: new Map(), review: null, changes: null },
  filters: { board: '', repos: '', reposAll: false, answered: false },
  pendingReviews: new Set(),
  sessions: [],
  launchDrafts: new Map(),
  answers: new Map(),
  prs: null,
  polls: { rescan: null },
};

export const H = (path = '') => `#/sprint${path}`;
export const kn = key => String(key ?? '').replace(/^[A-Z][A-Z0-9_]*-/, '');
export const kanban = () => state.ctx?.settings?.instance?.method === 'kanban';
export const pkey = () => state.ctx?.settings?.instance?.projectKey ?? 'PROJ';
export const tHref = (key, tab = 'next') => H(`/t/${kn(key)}/${tab}`);

export const STAGES = ['planned', 'branch', 'commits', 'pushed', 'merged'];
export const STAGE_HELP = {
  planned: 'no branch yet', branch: 'branch exists, no commits', commits: 'local commits not pushed',
  pushed: 'on origin, not merged', merged: 'in origin base branch, or its Bitbucket PR is merged', error: 'repo not readable',
};
export const STATUSES = ['planned', 'in progress', 'PR', 'done', 'blocked'];
const MENU_ORDER = ['in progress', 'pr', 'blocked', 'planned'];
const MENU_TONE = { 'in progress': 'progress', pr: 'info', blocked: 'danger', done: 'ok' };
const shortStatus = s => String(s ?? 'planned').split(/\s+[—–-]\s+/)[0].trim();

export function menuTickets(tickets) {
  const rows = tickets.map(t => {
    const status = shortStatus(t.status), key = status.toLowerCase();
    return { t, status, key, rank: MENU_ORDER.includes(key) ? MENU_ORDER.indexOf(key) : MENU_ORDER.length };
  });
  const item = r => ({ label: `${kn(r.t.key)} ${r.t.title}`, href: `#/sprint/t/${kn(r.t.key)}`, dot: MENU_TONE[r.key] ?? '', hint: r.status });
  return {
    open: rows.filter(r => r.key !== 'done').sort((a, b) => a.rank - b.rank).map(item),
    done: rows.filter(r => r.key === 'done').map(item),
  };
}
export const JENKINS_RED = ['FAILURE', 'UNSTABLE', 'ABORTED'];

const ICONS = {
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  branch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  jenkins: '<path d="M3 20a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1Z"/><path d="M20 16a8 8 0 1 0-16 0"/><path d="M12 4v4"/><path d="M10 4h4"/>',
};
export const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

const TONE = { ok: 'green', attn: 'amber', danger: 'red', info: 'blue' };
export const chip = (text, kind = '', ic) => `<span class="k-chip ${TONE[kind] ?? kind}">${ic ? icon(ic, 'sm') : ''}${esc(text)}</span>`;
export const btn = (label, { act, ic, tone = '', sm = false, attrs = '' } = {}) =>
  `<button type="button" class="k-btn ${sm ? 'sm' : ''} ${tone}" ${act ? `data-act="${esc(act)}"` : ''} ${attrs}>${ic ? icon(ic, 'sm') : ''}<span>${esc(label)}</span></button>`;
export const ext = (url, html) => `<a href="${esc(url)}" target="_blank" rel="noopener">${html}</a>`;
// No "&" in a link without a scheme: the browser decodes entities, so javascript&#58;… would run.
const SAFE_LINK = /^(https?:|mailto:|[^:&]*$)/i;
let safeMarked; // made on first use: marked is a global of the page
/** Markdown → HTML. The text can come from outside (tracker, PR comments, an agent), so raw HTML shows as text and other links lose their address. */
export const md = text => (safeMarked ??= new marked.Marked({ renderer: {
  html: ({ text: raw }) => esc(raw.replace(/<!--[\s\S]*?-->/g, '')).replace(/&lt;br\s*\/?&gt;/gi, '<br>'),
  link({ href, tokens }) { return SAFE_LINK.test(href) ? false : this.parser.parseInline(tokens); },
} })).parse(text ?? '');
export const inlineMd = text => md(text).replace(/^<p>|<\/p>\s*$/g, '');
export const ago = iso => {
  if (!iso) return '';
  const m = (Date.now() - new Date(iso)) / 60000;
  return m < 1 ? 'just now' : m < 60 ? `${Math.round(m)}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
export const time = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** The keys of the tickets opened last, newest first; with a key, that one is now the newest. */
export function recentTickets(key) {
  const at = `${state.ctx.storageKey}:recent`;
  let keys = [];
  try { keys = JSON.parse(localStorage.getItem(at)) ?? []; } catch { /* unreadable: start again */ }
  if (key) localStorage.setItem(at, JSON.stringify(keys = [key, ...keys.filter(k => k !== key)].slice(0, 6)));
  return keys;
}
export const tLink = key => `<a class="mono" href="${tHref(key)}">${esc(key)}</a>`;
export const backLink = (href, label) => `<a class="back" href="${esc(href)}">${icon('back', 'sm')}${esc(label)}</a>`;
export const searchBox = (id, label, value) => `<label class="search">${icon('search')}<span class="sr-only">${label}</span>
  <input id="${id}" type="search" placeholder="${label}…  ( / )" value="${esc(value)}"></label>`;
export const seg = (name, opts, cur) => `<div class="k-seg" role="group" aria-label="${esc(name)}">${Object.entries(opts).map(([k, v]) =>
  `<button type="button" data-seg="${esc(name)}" data-v="${esc(k)}" aria-pressed="${k === cur}">${esc(v)}</button>`).join('')}</div>`;
export const pageHead = (title, sub = '', actions = '') => `<div class="k-page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${actions ? `<div class="k-row">${actions}</div>` : ''}</div>`;
/** A question mark that opens an explanation, for syntax and rules most readers do not need each time. */
export const helpTip = (id, html, about) => `<button type="button" class="help" popovertarget="${id}" aria-label="Help: ${esc(about)}">${icon('help', 'sm')}</button><div class="k-menu tip" id="${id}" popover>${html}</div>`;
export const emptyCard = html => `<div class="k-card"><div class="k-empty">${html}</div></div>`;
export const skel = (n = 3) => `<div class="k-card">${Array.from({ length: n }, (_, i) => `<div class="k-skel" style="width:${90 - (i % 3) * 20}%"></div>`).join('')}</div>`;

export const LEVEL = { error: ['danger', 'warn', 'error'], warn: ['attn', 'warn', 'warning'], info: ['', 'info', 'info'] };
export const levelChip = c => chip(LEVEL[c.level][2], LEVEL[c.level][0], LEVEL[c.level][1]);
export const needsYou = s => s.state === 'waiting' || s.state === 'approval';
// The board counts waiting sessions apart (none for done tickets), so its fallback chip never says "waiting".
export const boardChipState = s => s.active ? (s.state === 'open' || s.state === 'opening' ? s.state : 'working') : needsYou(s) ? 'idle' : s.state ?? 'idle';
export const agentName = s => agentShort(s.agent);
export const canResume = s => (s.agent !== 'copilot' || !!s.native) && s.state !== 'working' && !s.active && !(s.state === 'failed' && !s.nativeConfirmed);
export const resumeLabel = s => s.agent === 'codex' && !s.native ? 'Open Codex history' : 'Resume';
export const resumeCommand = s => s.agent === 'copilot' ? 'copilot --resume ' + s.native : s.agent === 'codex' ? 'codex resume' + (s.native ? ' ' + s.native : '') : 'claude --resume ' + s.id;
export const copyResume = s => "Set-Location -LiteralPath '" + String(s.cwd).replaceAll("'", "''") + "'; " + resumeCommand(s);
export const sessionChip = s => ({
  opening: () => chip('opening terminal…', '', 'bot'),
  open: () => chip('terminal open', 'ok', 'bot'),
  closed: () => chip('closed', '', 'bot'),
  failed: () => chip('launch or CLI failed', 'danger', 'warn'),
  unknown: () => chip('check terminal', 'attn', 'bot'),
  working: () => `<span class="live">${chip('working now', 'ok', 'bot')}</span>`,
  waiting: () => chip('waiting for you', 'attn', 'bot'),
  approval: () => chip(s.live ? `needs approval: ${s.pendingTool ?? 'a tool'}` : `${s.pendingTool ?? 'tool'} quiet 2+ min — approval?`, 'attn', 'bot'),
})[s.state]?.() ?? chip(`idle ${ago(s.lastAt).replace(' ago', '')}`, '', 'bot');
export const sessionTitle = s => (t => (t.length > 110 ? `${t.slice(0, 110)}…` : t))(s.title || s.firstPrompt?.split('\n')[0] || s.id);
export const buildCmd = b => /\b(?:mvnw?|gradlew?)(?:\.cmd)?\s[^;&|>\n]*/.exec(b?.command ?? '')?.[0].trim().slice(0, 100) ?? null;
export const buildChip = b => `<span title="${esc(b.command ?? '')}">${b.ok
  ? chip(`local build passed ${ago(b.at)}`, 'ok', 'check') : chip(`local build failed ${ago(b.at)}`, 'danger', 'warn')}</span>`;
export const fmtTok = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? 0));
export const tokChip = t => (t?.total ? `<span title="${esc(`output ${fmtTok(t.output)} · input ${fmtTok(t.input + t.cacheWrite)} · cache read ${fmtTok(t.cacheRead)}`)}">${chip(`${fmtTok(t.total)} tokens`)}</span>` : '');
export const usageOf = (usage, day = '') => Object.entries(usage ?? {}).filter(([d]) => !day || d === day).reduce((a, [, u]) => {
  for (const k of ['input', 'output', 'cacheWrite', 'cacheRead']) a[k] += u[k];
  a.total += u.input + u.output + u.cacheWrite + u.cacheRead;
  a.usd += u.usd ?? 0;
  return a;
}, { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0, usd: 0 });
/** A ticket's agent usage this sprint, amber near its budget and red over it. */
export const usageChip = u => {
  if (!u?.total && !u?.usd) return '';
  const tip = [`output ${fmtTok(u.output)} · input ${fmtTok(u.input + u.cacheWrite)} · cache read ${fmtTok(u.cacheRead)}`,
    u.runsUsd ? `background runs ≈ $${u.runsUsd.toFixed(2)}` : '',
    'Estimated at API list prices; a session linked to two tickets counts for both.'].filter(Boolean).join('\n');
  const text = `Agents · ${fmtTok(u.total)} tokens · ≈ $${u.usd.toFixed(2)}${u.budgetUsd ? ` of $${u.budgetUsd}` : ''}`;
  return `<span title="${esc(tip)}">${chip(text, { over: 'danger', near: 'attn' }[u.level] ?? '', 'bot')}</span>`;
};

const linkedParams = new WeakSet(), beforeLink = new Map();
// A link such as #/agents/sessions/<text> filters that visit only; a soft refresh passes the same params, so apply once.
export function linkedFilter(params, filter, fromLink) {
  if (linkedParams.has(params)) return;
  linkedParams.add(params);
  if (params[0]) {
    const set = fromLink(decodeURIComponent(params[0]));
    if (!beforeLink.has(filter)) beforeLink.set(filter, Object.fromEntries(Object.keys(set).map(k => [k, filter[k]])));
    Object.assign(filter, set);
  } else if (beforeLink.has(filter)) {
    Object.assign(filter, beforeLink.get(filter));
    beforeLink.delete(filter);
  }
}

// A question by its text: its place in the plan can change while an answer is typed.
export const draftId = q => `${q.key} ${q.text}`;
/** The question without the part that says who to ask, for places that show the name already. */
export const withoutWho = q => {
  if (!q.who) return q.text;
  const who = q.who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return q.text.replace(new RegExp(`\\s*(?:\\*\\*)?who to ask:(?:\\*\\*)?\\s*${who}\\.?|\\s(?:[—–]\\s|@)${who}\\.?\\s*$`, 'i'), '').trim();
};

export function answerButton(q) {
  if (!q.open) return '';
  const id = `${q.key}#${q.index}`;
  state.current.questions.set(id, q);
  return btn(q.review ? 'Review answer' : 'Answer', { act: 'answer', ic: 'pencil', sm: true, attrs: `data-qid="${esc(id)}"` });
}

export const STALE = Symbol('stale');
let routeSeq = 0;
let view = null;

export async function get(path, { anySprint = false } = {}) {
  const seq = routeSeq;
  const r = await fetch(anySprint ? path : path + (path.includes('?') ? '&' : '?') + (state.n ? `sprint=${state.n}` : ''));
  const body = await r.json();
  if (seq !== routeSeq || !state.ctx.development) throw STALE;
  if (body.error) throw new Error(body.error);
  return body;
}

export async function post(path, body = {}) {
  return state.ctx.api(path, { body: { sprint: state.n, ...body } });
}

export const $ = s => view?.el.querySelector(s);
export const $$ = s => [...(view?.el.querySelectorAll(s) ?? [])];
export const inSprint = () => /^#\/(sprint|agents)(\/|$)/.test(location.hash);

export const page = (name, fn) => async (el, params) => {
  view = { name, fn, el, params };
  await run(false);
};

async function run(soft) {
  const { el, fn, params } = view;
  const seq = ++routeSeq;
  const y = scrollY, open = [...el.querySelectorAll('details')].map(d => d.open);
  const refocus = holdFocus(el);
  try {
    await fn(el, params);
    if (soft) {
      el.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
      scrollTo(0, y);
    }
  } catch (e) {
    if (e === STALE || seq !== routeSeq) return;
    el.innerHTML = `<div class="k-page"><div class="k-card err" role="alert">${icon('warn')}${esc(e.message)}</div></div>`;
  } finally { refocus(); }
}

export const currentPage = () => (inSprint() ? view : null);
export const rerender = () => { if (inSprint() && view) return run(true); };

export function dialog({ title, body, confirm: label, cancel, danger = false, run: work }) {
  const done = confirm({
    title, body, confirmLabel: label, cancelLabel: cancel, danger,
    run: async f => {
      try { return await work(f); } catch (e) { if (e.status === 409) rerender(); throw e; }
    },
  });
  done.then(r => { if (r) { state.ctx.emit('sprint-changed'); rerender(); } });
  return document.querySelector('#k-dialog form');
}

export function copyButton(button, text, label) {
  button.onclick = async () => {
    await navigator.clipboard.writeText(text());
    button.lastChild.textContent = 'Copied';
    setTimeout(() => { button.lastChild.textContent = label; }, 1500);
  };
}

export function notify(title, body = '', href = '', kind = 'ok') {
  if (state.ctx.development) state.ctx.notify(title, body, href, kind === 'error' ? 'error' : '');
}
