import { state, esc, chip, btn, md, get, page, searchBox, seg, pageHead, tHref, LEVEL, sessionChip, buildChip, usageChip, ago, boardChipState } from './core.js';
import { animate, holdFocus } from '../../ui/kit.js';
import { stageBar, remoteChips, legend } from './render.js';

function kpis(d) {
  const sp = d.tickets.reduce((a, t) => a + (Number(/\/\s*(\d+)/.exec(t.typeSp)?.[1]) || 0), 0);
  const pairs = d.tickets.flatMap(t => t.repos);
  const merged = pairs.filter(r => r.stage === 'merged').length;
  const started = pairs.filter(r => r.stage !== 'planned').length;
  const open = d.tickets.reduce((a, t) => a + t.openQuestions, 0);
  const dirty = pairs.filter(r => r.dirty).length;
  const active = d.tickets.reduce((a, t) => a + t.sessions.active, 0);
  const waiting = d.tickets.reduce((a, t) => a + t.sessions.waiting, 0);
  const failed = d.tickets.filter(t => !t.done && t.sessions.build?.ok === false).length;
  const checks = d.tickets.reduce((a, t) => a + t.checks.filter(c => c.level !== 'info').length, 0);
  const stuck = d.tickets.filter(t => t.risks.length).length;
  const wip = d.tickets.filter(t => !t.done && /^(in progress|pr)\b/.test(statusKey({ status: t.planStatus ?? t.status }))).length, over = d.wipLimit > 0 && wip > d.wipLimit;
  const k = (v, l, kind, href) => `<${href ? `a href="${href}"` : 'div'} class="kpi ${kind || ''}"><div class="v">${v}</div><div class="l">${l}</div></${href ? 'a' : 'div'}>`;
  return `<div class="kpis">
    ${k(d.tickets.length, `tickets · ${sp} SP`)}
    ${d.method === 'kanban' ? k(d.wipLimit ? `${wip}/${d.wipLimit}` : wip, over ? 'in progress: over your limit, finish before you start' : 'in progress or in review', over && 'attn') : ''}
    ${d.cycle?.limit ? k(`≤ ${d.cycle.limit}`, `workdays for 85% of done tickets (${d.cycle.samples})`) : ''}
    ${k(`${started}/${pairs.length}`, 'repo tasks started')}
    ${k(`${merged}/${pairs.length}`, 'repo tasks merged')}
    ${stuck ? `<a href="#/sprint" class="kpi attn" data-kpi="stuck" title="Why each one is stuck, the longest wait first"><div class="v">${stuck}</div><div class="l">ticket${stuck > 1 ? 's' : ''} stuck</div></a>` : ''}
    ${k(active, 'sessions working now', active && 'ok')}
    ${k(waiting, 'sessions waiting for you', waiting && 'attn', '#/agents')}
    ${failed ? k(failed, `ticket${failed > 1 ? 's' : ''} with a failed local build`, 'attn') : ''}
    ${k(open, 'open questions', open && 'attn', '#/sprint/questions')}
    ${k(dirty, 'repos with uncommitted work', dirty && 'attn')}
    ${k(checks, 'plan checks to look at', checks && 'attn')}
  </div>`;
}

const STATUS_FILTERS = { all: 'All', open: 'Not done', stuck: 'Stuck', 'in progress': 'In progress', pr: 'PR', planned: 'Planned', blocked: 'Blocked', done: 'Done' };
const statusKey = t => String(t.status ?? '').toLowerCase().split(/\s+[—–-]\s+/)[0].trim();
const inFilter = (t, k) => k === 'all' || (k === 'open' ? !t.done : k === 'stuck' ? t.risks.length > 0 : statusKey(t) === k);
const waitedSince = t => Math.min(...t.risks.filter(r => r.since).map(r => Date.parse(r.since)));

function stuckLines(t) {
  const next = t.risks.map(r => r.next).filter((n, i, all) => all.findIndex(x => x.tab === n.tab) === i);
  return `<div class="chips">${t.risks.map(r => chip(`${r.text}${r.since ? ` · ${ago(r.since).replace(' ago', '')}` : ''}`, 'attn', 'warn')).join('')}</div>
    <div class="chips">${next.map(n => `<a class="k-btn sm" href="${tHref(t.key, n.tab)}">${esc(n.label)}</a>`).join('')}</div>`;
}
const LANE_FILTERS = ['all', 'open', 'stuck'];
let boardView, statusFilter;
const filterKey = () => state.ctx.storageKey + (boardView === 'lanes' ? ':board-lanes' : ':board-status');
const initialFilter = () => localStorage.getItem(state.ctx.storageKey + ':board-status') ?? localStorage.getItem('hq-board-status') ?? (localStorage.getItem('hq-hide-done') === '0' ? 'all' : 'open');

let trackerStatus = new Map(), trackerName = 'Tracker';
const trackerText = s => s.closureReason ? `${esc(s.tracker)} (${esc(s.closureReason.replaceAll('_', ' '))})` : esc(s.tracker);
const trackerChip = key => {
  const s = trackerStatus.get(key);
  if (s?.error) return `<div title="${esc(s.error)}">${chip(trackerName + ' unavailable', 'attn', 'warn')}</div>`;
  return s ? `<div class="muted small">${esc(trackerName)}: ${trackerText(s)}${s.hint ? ` ${chip(s.hint, 'attn', 'warn')}` : ''}</div>` : '';
};

function driftCard(g) {
  if (g?.supported === false) return '';
  const n = esc(g?.name ?? 'the issue tracker');
  if (!g || g.configured === false) return '';
  if (g.error) return `<div class="k-card toolbar-card">${chip(g.name, 'attn', 'warn')}<span class="muted">${esc(g.error)}</span></div>`;
  const { missing, extra, status, unavailable = [] } = g.drift;
  if (g.linked) {
    const off = status.filter(s => s.hint);
    if (!status.length && !unavailable.length) return '';
    return `<div class="k-card"><div class="k-card-head"><h2>Board vs ${n}</h2>
      <span class="k-meta">${status.length} of ${status.length + unavailable.length} linked issues checked · ${off.length} mismatches</span></div>
      ${off.map(s => `<p class="small"><a href="${tHref(s.key)}">${esc(s.key)}</a> · ${esc(s.board)} · ${trackerText(s)} ${chip(s.hint, 'attn', 'warn')}</p>`).join('')}
      ${unavailable.map(s => `<p class="small"><a href="${tHref(s.key)}">${esc(s.key)}</a> ${chip('Unavailable', 'attn', 'warn')} ${esc(s.error)}</p>`).join('')}
    </div>`;
  }
  const where = g.kanban ? 'board' : 'sprint', place = (g.board ?? g.sprint)?.name;
  const off = status.filter(s => s.hint);
  if (!missing.length && !extra.length && !off.length) return `<div class="k-card toolbar-card">${chip(`in sync with ${g.name}`, 'ok', 'check')}<span class="muted small">${esc(place ?? '')}: same tickets, statuses agree</span></div>`;
  return `<div class="k-card"><div class="k-card-head"><h2>Board vs ${n}</h2><span class="k-meta">${esc(place ?? 'no active sprint')}</span></div>
    ${missing.length ? `<div class="toolbar-card" style="padding:0 0 10px"><span>${missing.length} of your ${n} ${where} ticket${missing.length > 1 ? 's are' : ' is'} not on the board:
      ${missing.map(i => `<a href="${esc(g.browse + i.key)}" target="_blank" rel="noopener" title="${esc(i.summary)}">${esc(i.key)}</a> <span class="muted small">${esc(i.status)}</span>`).join(', ')}</span>
      <span class="spacer"></span>${btn('Add to board', { act: 'addticket', ic: 'pencil', sm: true, attrs: `data-keys="${esc(missing.map(i => i.key).join(', '))}"` })}</div>` : ''}
    ${extra.length ? `<p class="muted small" style="margin:0 0 8px">On the board but not ${g.kanban ? 'on' : 'in'} your ${n} ${where}: ${extra.map(x => esc(x.key)).join(', ')}</p>` : ''}
    ${off.map(s => `<p class="small" style="margin:0 0 4px"><a href="${tHref(s.key)}">${esc(s.key)}</a>: board <b>${esc(s.board)}</b>, ${n} <b>${esc(s.tracker)}</b> ${chip(s.hint, 'attn', 'warn')}</p>`).join('')}
  </div>`;
}

const hiddenCard = d => (d.hidden?.length ? `<div class="k-card toolbar-card"><span class="muted">${d.hidden.length} done ticket${d.hidden.length > 1 ? 's' : ''} older than ${d.keepDoneDays} days ${d.hidden.length > 1 ? 'are' : 'is'} hidden:
  ${d.hidden.map(h => `<a href="${tHref(h.key)}" title="${esc(h.title)}">${esc(h.key)}</a>`).join(', ')}</span><span class="spacer"></span>${btn('Tidy board', { act: 'tidy', ic: 'history', sm: true })}</div>` : '');

export function nextCard(x) {
  if (!x) return '';
  const pick = x.ready.find(r => r.key === x.next);
  const ticket = r => `<a href="${tHref(r.key)}">${esc(r.key)}</a> ${esc(r.title)}`;
  const head = x.full ? `${chip(`${x.wip}/${x.wipLimit} in progress`, 'attn', 'warn')}<span class="muted small">At your limit: finish one before you start another.</span>`
    : pick ? `<b>${ticket(pick)}</b><span class="muted small">${esc(pick.why)}</span><span class="spacer"></span>
      ${btn('Start session', { act: 'start-next', ic: 'bot', tone: 'primary', sm: true, attrs: `data-key="${esc(pick.key)}" title="Opens the start dialog: pick the agent and confirm there"` })}`
      : '<span class="muted">No ticket is ready to start.</span>';
  return `<div class="k-card"><div class="k-card-head"><h2>Start next</h2><span class="k-meta">nothing starts until you confirm</span></div>
    <p class="muted small" style="margin:0 0 8px">No open blocker (<code>- **Blocked by:** KEY</code> at the top of a plan), its repositories there; then priority, then board order.</p>
    <div class="toolbar-card" style="padding:0 0 8px">${head}</div>
    ${x.ready.filter(r => r !== pick).map(r => `<p class="small" style="margin:0 0 4px">${ticket(r)} <span class="muted">· ${esc(r.why)}</span></p>`).join('')}
    ${x.skipped.map(s => `<p class="small" style="margin:0 0 4px">${ticket(s)} ${chip(s.cycle ? 'cycle' : 'skipped', s.cycle ? 'danger' : 'attn', 'warn')} <span class="muted">${esc(s.reason)}</span></p>`).join('')}
  </div>`;
}

export function deadlineCard(x) {
  if (!x?.rows.length) return '';
  const days = (lo, hi) => (lo === hi ? `${lo}` : `${lo}–${hi}`);
  const why = r => (r.via ? `for <a href="${tHref(r.via.key)}">${esc(r.via.key)}</a> needed by ${esc(r.via.date)}, estimate ${days(r.via.estimate.low, r.via.estimate.high)} working days, buffer ${r.via.buffer}`
    : 'its own date comes first');
  const line = r => `<p class="small" style="margin:0 0 4px"><a href="${tHref(r.key)}">${esc(r.key)}</a> ${esc(r.title ?? '(not on this board)')}
    ${r.risk ? chip(r.risk, r.risk === 'late' ? 'danger' : 'attn', 'warn') : ''}
    ${r.last ? `<b>done by ${esc(r.last.earliest === r.last.latest ? r.last.latest : `${r.last.earliest} to ${r.last.latest}`)}</b> <span class="muted">· ${why(r)}</span>` : '<span class="muted">no date</span>'}
    ${r.missing.length ? `${chip('no estimate', 'attn', 'warn')} <span class="muted">${r.missing.map(esc).join(', ')} ${r.missing.length > 1 ? 'have' : 'has'} no <code>- **Estimate:**</code> line</span>` : ''}
    ${r.cycle ? `${chip('cycle', 'danger', 'warn')} <span class="muted">${esc(r.cycle.join(' → '))}</span>` : ''}</p>`;
  return `<div class="k-card"><div class="k-card-head"><h2>Prerequisite deadlines</h2><span class="k-meta">${x.release ? `back from the sprint end ${esc(x.release)}` : 'only from <code>- **Needed by:**</code> lines'}</span></div>
    <p class="muted small" style="margin:0 0 8px">Last useful day of each open blocker, in working days: the waiting ticket's date minus its estimate and buffer, earliest when it takes the high estimate.</p>
    ${x.rows.map(line).join('')}
  </div>`;
}

export function capacityCard(x) {
  if (!x || (!x.teams.length && !x.unknown.length)) return '';
  const cell = c => `<td class="num" title="${esc(c.arrive.join(', '))}">${c.arrive.length || c.waiting ? `${c.arrive.length} PR${c.arrive.length === 1 ? '' : 's'} · ${c.slots} slot${c.slots === 1 ? '' : 's'}${c.waiting ? ` ${chip(`${c.waiting} waiting`, 'attn', 'warn')}` : ''}` : '<span class="muted">—</span>'}</td>`;
  const team = r => `<tr><td><b>${esc(r.team)}</b>${r.entered ? '' : ` ${chip('no slots typed in', 'attn', 'warn')}`}${r.later.length ? `<div class="muted small">later: ${r.later.map(esc).join(', ')}</div>` : ''}</td>${r.cells.map(cell).join('')}</tr>`;
  const unknown = u => `<a href="${tHref(u.key)}">${esc(u.key)}</a> ${u.missing === 'team' ? 'no team: no CODEOWNERS team for what its branch changes, and no <code>- **Review team:**</code> line' : 'no date: no <code>- **Needed by:**</code> line and no sprint end'}`;
  return `<div class="k-card"><div class="k-card-head"><h2>Reviewer capacity</h2><span class="k-meta">expected pull requests against the review slots per team</span></div>
    <p class="muted small" style="margin:0 0 8px">A code owner team is not a team with time: one without slots typed in has none. Reviews not taken carry to the next working day.</p>
    ${x.teams.length ? `<table class="k-table"><thead><tr><th>Team</th>${x.days.map(d => `<th class="num">${esc(new Date(`${d}T00:00:00Z`).toUTCString().slice(0, 3))} ${esc(d.slice(5))}</th>`).join('')}</tr></thead>
      <tbody>${x.teams.map(team).join('')}</tbody></table>` : ''}
    ${x.unknown.length ? `<p class="small muted" style="margin:8px 0 0">Not counted: ${x.unknown.map(unknown).join('; ')}.</p>` : ''}
  </div>`;
}

const LANES = [['planned', 'Planned'], ['in progress', 'In progress'], ['pr', 'PR'], ['blocked', 'Blocked'], ['done', 'Done']];
const laneOf = t => t.done ? 'done' : LANES.find(([id]) => new RegExp(`^${id}\\b`).test(statusKey(t)))?.[0] ?? (statusKey(t) || 'planned');

/** The tickets by status, in board order. Blocked shows only when a ticket is; a status HQ does not know gets its own lane, before Done. */
export function lanes(tickets) {
  const ids = tickets.map(laneOf), titles = new Map(LANES);
  const other = [...new Set(ids)].filter(id => !titles.has(id));
  return ['planned', 'in progress', 'pr', ...ids.includes('blocked') ? ['blocked'] : [], ...other, 'done']
    .map(id => ({ id, title: titles.get(id) ?? id, tickets: tickets.filter((t, k) => ids[k] === id) }));
}

function matching(tickets) {
  const f = state.filters.board.toLowerCase();
  const shown = tickets
    .filter(t => inFilter(t, statusFilter))
    .filter(t => !f || [t.key, t.title, t.status, t.typeSp, t.sessions.title, ...t.repos.map(r => r.name)].join(' ').toLowerCase().includes(f));
  if (statusFilter === 'stuck') shown.sort((a, b) => (waitedSince(a) - waitedSince(b)) || 0);
  return shown;
}

function flagChips(t) {
  const serious = t.checks.filter(c => c.level !== 'info');
  const flags = [
    ...serious.slice(0, 2).map(c => chip(`${c.repo ? c.repo + ': ' : ''}${c.text.replace(/[`*]/g, '')}`, LEVEL[c.level][0], 'warn')),
    serious.length > 2 && `<a href="${tHref(t.key, 'checks')}">${chip(`+${serious.length - 2} more`, 'attn')}</a>`,
    t.repos.some(r => r.dirty) && chip('uncommitted changes', 'attn', 'pencil'),
  ].filter(Boolean).join('');
  return `${flags ? `<div class="chips clip">${flags}</div>` : ''}${statusFilter === 'stuck' ? stuckLines(t) : ''}`;
}
const releaseChip = t => t.done ? `<div class="chips">${t.release ? `<a href="${tHref(t.key, 'release')}">${chip('release info ready', 'ok', 'check')}</a>`
  : btn('Generate release info', { act: 'release', ic: 'history', tone: 'amber', sm: true, attrs: `data-key="${esc(t.key)}"` })}</div>` : '';
const sessionLink = (t, s = t.sessions) => s.count ? `<a href="${tHref(t.key, 'sessions')}" title="${esc(s.title ?? '')}">${s.waiting
  ? chip(`${s.waiting > 1 ? `${s.waiting} ` : ''}waiting for you`, 'attn', 'bot')
  : sessionChip({ state: boardChipState(s), lastAt: s.lastAt })}</a>` : '';
const questionLink = t => t.openQuestions ? `<a href="${tHref(t.key, 'questions')}">${chip(`${t.openQuestions} open`, 'attn', 'help')}</a>` : '';

function row(t) {
  const s = t.sessions, usage = usageChip(t.usage);
  return `<tr class="row" data-href="${tHref(t.key)}">
    <td class="key"><a href="${tHref(t.key)}">${esc(t.key)}</a><div class="muted sans">${esc(t.typeSp)}</div></td>
    <td><b>${esc(t.title)}</b><div class="muted small">${esc(t.status)}</div>${trackerChip(t.key)}${flagChips(t)}
      ${releaseChip(t)}</td>
    <td>${stageBar(t.repos)}${remoteChips(t.repos)}</td>
    <td>${s.count ? `${sessionLink(t)}
      <div class="muted small" style="margin-top:4px">${s.count} session${s.count > 1 ? 's' : ''}</div>` : ''}
      ${usage ? `<div class="chips">${usage}</div>` : ''}
      ${s.build ? `<div class="chips">${buildChip(s.build)}</div>` : ''}${!s.count && !usage ? '<span class="muted">—</span>' : ''}</td>
    <td class="num">${questionLink(t) || '<span class="muted">0</span>'}</td>
  </tr>`;
}

function laneCard(t, lane) {
  const s = t.sessions, chips = `${sessionLink(t)}${s.build?.ok === false ? buildChip(s.build) : ''}${questionLink(t)}`;
  return `<article class="lane-card" data-href="${tHref(t.key)}">
    <div class="lane-key"><a href="${tHref(t.key)}">${esc(t.key)}</a><span class="muted">${esc(t.typeSp)}</span></div>
    <b>${esc(t.title)}</b>
    ${String(t.status ?? '').toLowerCase().trim() === lane.id ? '' : `<div class="muted small">${esc(t.status)}</div>`}${trackerChip(t.key)}
    ${t.repos.length ? `<div>${stageBar(t.repos)}${remoteChips(t.repos)}</div>` : ''}
    ${chips ? `<div class="chips">${chips}</div>` : ''}${flagChips(t)}${releaseChip(t)}
  </article>`;
}

function ticketList(tickets) {
  const shown = matching(tickets);
  if (!shown.length) return `<div class="k-empty">${state.filters.board ? `No ticket matches “${esc(state.filters.board)}”.` : 'No ticket with this status.'}</div>`;
  if (boardView === 'table') return `<div class="k-table-box"><table class="k-table">
    <thead><tr><th>Ticket</th><th>Title · status (README) · checks</th><th>Repos by stage</th><th>Sessions</th><th>Questions</th></tr></thead>
    <tbody>${shown.map(row).join('')}</tbody></table></div>`;
  return `<div class="lanes">${lanes(shown).filter(l => l.id !== 'done' || statusFilter === 'all').map(l => `<section class="lane" aria-label="${esc(l.title)}">
    <h2>${esc(l.title)} <span class="muted">${l.tickets.length}</span></h2>${l.tickets.map(t => laneCard(t, l)).join('') || '<p class="muted small">No tickets</p>'}</section>`).join('')}</div>`;
}

const cardPlaces = root => new Map([...root.querySelectorAll('.lane-card')].map(card => {
  const at = card.getBoundingClientRect(), box = card.closest('.lanes'), from = box.getBoundingClientRect();
  return [card.dataset.href, { x: at.left - from.left + box.scrollLeft, y: at.top - from.top, lane: card.parentElement.getAttribute('aria-label') }];
}));

// One change often brings two refreshes; the second replaces the cards, so the light continues from when the lane changed.
const LIT = 1600, movedAt = new Map();
/** After a refresh, cards slide from where they were; one that changed lanes is lit up for a moment. */
function slideCards(root, was) {
  const now = cardPlaces(root);
  for (const card of root.querySelectorAll('.lane-card')) {
    const a = was.get(card.dataset.href), b = now.get(card.dataset.href);
    if (!a) continue;
    if (a.x !== b.x || a.y !== b.y) animate(card, [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], 280);
    if (a.lane !== b.lane) movedAt.set(card.dataset.href, performance.now());
    const since = performance.now() - movedAt.get(card.dataset.href);
    const light = since < LIT && animate(card, [{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 3px transparent' }], LIT);
    if (light) light.currentTime = since;
  }
}

export const board = page('board', async el => {
  const d = await get('/api/sprint');
  const newWork = btn('New work', { act: 'newwork', ic: 'pencil', tone: 'primary' });
  if (d.noSprint) {
    el.innerHTML = `<div class="k-page">${pageHead('Start your board')}<div class="k-card"><div class="k-empty">
      Describe a feature to start a continuous Kanban board without a tracker.
      <div style="margin-top:12px">${newWork} ${d.method === 'kanban' ? '' : btn('Plan the first sprint', { act: 'newsprint', ic: 'bot' })}</div></div></div></div>`;
    return;
  }
  state.board = d;
  const [name, dates] = d.title.split(/\s+—\s+/);
  const was = cardPlaces(el);
  const scrolled = el.querySelector('#rows')?.firstElementChild.scrollLeft;
  el.innerHTML = `<div class="k-page wide">
    ${pageHead(name, dates ? `<span class="mono">${esc(dates)}</span>` : '',
      `${newWork}${btn('Add ticket', { act: 'addticket', ic: 'pencil' })}${d.method === 'kanban' ? '' : btn('Plan next sprint', { act: 'newsprint', ic: 'bot' })}`)}
    ${kpis(d)}
    <div class="k-card flush" id="tickets"></div>
    ${nextCard(d.next)}
    ${deadlineCard(d.deadlines)}
    ${capacityCard(d.capacity)}
    <div id="tracker-drift"></div>
    ${hiddenCard(d)}
    <div class="k-card"><details><summary>${d.method === 'kanban' ? 'Board' : 'Sprint'} README</summary><div class="md">${md(d.readme)}</div></details></div></div>`;
  const box = el.querySelector('#tickets');
  let painted;
  const paintRows = () => {
    const rows = box.querySelector('#rows'), x = rows.firstElementChild?.scrollLeft ?? 0, refocus = holdFocus(rows), html = ticketList(d.tickets);
    if (html === painted) return;
    rows.innerHTML = painted = html;
    rows.firstElementChild.scrollLeft = x;
    refocus();
  };
  const paintTickets = () => {
    const refocus = holdFocus(box);
    boardView = localStorage.getItem(state.ctx.storageKey + ':board-view') === 'table' ? 'table' : 'lanes';
    const inLanes = boardView === 'lanes';
    const counts = Object.fromEntries(Object.keys(STATUS_FILTERS).map(k => [k, d.tickets.filter(t => inFilter(t, k)).length]));
    const filters = Object.fromEntries(Object.entries(STATUS_FILTERS).filter(([k]) => (inLanes ? LANE_FILTERS.includes(k) : true) && (k === 'all' || k === 'open' || counts[k]))
      .map(([k, v]) => [k, `${v} ${counts[k]}`]));
    statusFilter = inLanes ? localStorage.getItem(filterKey()) ?? 'all' : initialFilter();
    if (!filters[statusFilter]) statusFilter = inLanes ? 'all' : 'open';
    box.innerHTML = `<div class="toolbar">${searchBox('filter', 'Filter by ticket, title, repo, session', state.filters.board)}
      ${seg('status', filters, statusFilter)}${seg('view', { lanes: 'Lanes', table: 'Table' }, boardView)}<span class="spacer"></span>${legend()}</div>
      <div id="rows">${painted = ticketList(d.tickets)}</div>`;
    box.querySelector('#filter').oninput = e => {
      state.filters.board = e.target.value;
      sessionStorage.setItem(state.ctx.storageKey + ':board-query', state.filters.board);
      paintRows();
    };
    box.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => {
      localStorage.setItem(b.dataset.seg === 'view' ? state.ctx.storageKey + ':board-view' : filterKey(), b.dataset.v);
      paintTickets();
    });
    refocus();
  };
  paintTickets();
  if (scrolled) box.querySelector('#rows').firstElementChild.scrollLeft = scrolled;
  slideCards(el, was);
  const stuckKpi = el.querySelector('[data-kpi="stuck"]');
  if (stuckKpi) stuckKpi.onclick = e => { e.preventDefault(); el.querySelector('[data-seg="status"][data-v="stuck"]').click(); };
  get('/api/tracker/drift').then(g => {
    trackerStatus = new Map([...(g.drift?.status ?? []), ...(g.drift?.unavailable ?? [])].map(s => [s.key, s]));
    trackerName = g.name ?? trackerName;
    if (!box.isConnected) return;
    el.querySelector('#tracker-drift').innerHTML = driftCard(g);
    const places = cardPlaces(el);
    paintRows();
    slideCards(el, places);
  }, () => {});
});
