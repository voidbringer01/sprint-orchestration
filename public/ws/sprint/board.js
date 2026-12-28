import { state, esc, chip, icon, btn, md, get, helpTip, page, searchBox, seg, pageHead, tHref, LEVEL, sessionChip, buildChip, usageChip, ago, boardChipState, STATUSES } from './core.js';
import { moveDialog, workflowMarkDialog } from './dialogs.js';
import { animate, holdFocus } from '../../ui/kit.js';
import { stageBar, remoteChips, remoteStatuses, legend } from './render.js';

const inWork = t => !t.done && /^(in progress|pr)\b/.test(statusKey({ status: t.planStatus ?? t.status }));
const checksOf = t => t.checks.filter(c => c.level !== 'info').length;
// What a counter counts, and the tickets it leaves in the list.
const TILES = {
  stuck: { count: d => d.tickets.filter(t => t.risks.length).length, label: () => 'stuck', title: 'Why each one is stuck, the longest wait first', tone: 'attn' },
  working: { name: 'Session working', count: d => d.tickets.reduce((a, t) => a + t.sessions.active, 0), label: n => `session${n > 1 ? 's' : ''} working`, tone: 'ok', test: t => t.sessions.active > 0 },
  build: { name: 'Local build failed', count: d => d.tickets.filter(t => TILES.build.test(t)).length, label: n => `ticket${n > 1 ? 's' : ''} with failed builds`, tone: 'attn', test: t => !t.done && t.sessions.build?.ok === false },
  dirty: { name: 'Uncommitted work', count: d => d.tickets.flatMap(t => t.repos).filter(r => r.dirty).length, label: n => `repo${n > 1 ? 's' : ''} with uncommitted work`, tone: 'attn', test: t => t.repos.some(r => r.dirty) },
  checks: { name: 'Plan checks', count: d => d.tickets.reduce((a, t) => a + checksOf(t), 0), label: n => `plan check${n > 1 ? 's' : ''}`, tone: 'attn', test: t => checksOf(t) > 0 },
};

/** Only controls that filter the current board belong in this row. */
export function kpis(d) {
  const wip = d.tickets.filter(inWork).length, over = d.wipLimit > 0 && wip > d.wipLimit;
  const inner = (v, l) => `<strong>${v}</strong> ${l}`;
  const filter = (id, v, l, tone = '', title = '') => `<button type="button" class="kpi ${tone}" data-kpi="${id}" title="${title || 'Show only these tickets'}">${inner(v, l)}</button>`;
  return `<div class="board-counts">
    ${filter('all', d.tickets.length, 'tickets', '', 'Show every ticket')}
    ${d.method === 'kanban' ? filter('wip', d.wipLimit ? `${wip}/${d.wipLimit}` : wip, over ? 'in progress: over your limit, finish before you start' : 'in progress or in review', over ? 'attn' : '') : ''}
    ${Object.entries(TILES).map(([id, x]) => { const n = x.count(d); return n ? filter(id, n, x.label(n), x.tone, x.title) : ''; }).join('')}
  </div>`;
}

/** Story points and how far the repo tasks are, for the line under the title. */
function progress(d) {
  const sp = d.tickets.reduce((a, t) => a + (Number(/\/\s*(\d+)/.exec(t.typeSp)?.[1]) || 0), 0), pairs = d.tickets.flatMap(t => t.repos);
  const n = of => pairs.filter(of).length;
  return [sp && `${sp} SP`, pairs.length && `${n(r => r.stage !== 'planned')} of ${pairs.length} repo tasks started, ${n(r => r.stage === 'merged')} merged`].filter(Boolean).join(' · ');
}

const STATUS_FILTERS = { all: 'All', open: 'Not done', stuck: 'Stuck', 'in progress': 'In progress', pr: 'PR', planned: 'Planned', blocked: 'Blocked', done: 'Done' };
const TILE_FILTERS = { wip: ['In progress or PR', inWork], ...Object.fromEntries(Object.entries(TILES).flatMap(([id, x]) => (x.test ? [[id, [x.name, x.test]]] : []))) };
const statusKey = t => String(t.status ?? '').toLowerCase().split(/\s+[—–-]\s+/)[0].trim();
const inFilter = (t, k) => k === 'all' || (k === 'open' ? (boardView === 'workflow' ? !t.hasPlan || !!t.workflow?.current : !t.done) : k === 'stuck' ? t.risks.length > 0 : TILE_FILTERS[k] ? TILE_FILTERS[k][1](t) : statusKey(t) === k);
const waitedSince = t => Math.min(...t.risks.filter(r => r.since).map(r => Date.parse(r.since)));

function stuckLines(t) {
  const next = t.risks.map(r => r.next).filter((n, i, all) => all.findIndex(x => x.tab === n.tab) === i);
  return `<div class="chips">${t.risks.map(r => chip(`${r.text}${r.since ? ` · ${ago(r.since).replace(' ago', '')}` : ''}`, 'attn', 'warn')).join('')}</div>
    <div class="chips">${next.map(n => `<a class="k-btn sm" href="${tHref(t.key, n.tab)}">${esc(n.label)}</a>`).join('')}</div>`;
}
const LANE_FILTERS = ['all', 'open', 'stuck'];
let boardView, statusFilter;
const filterKey = () => state.ctx.storageKey + (boardView === 'workflow' ? ':board-workflow' : boardView === 'lanes' ? ':board-lanes' : ':board-status');
const initialFilter = () => localStorage.getItem(state.ctx.storageKey + ':board-status') ?? localStorage.getItem('hq-board-status') ?? (localStorage.getItem('hq-hide-done') === '0' ? 'all' : 'open');

let trackerStatus = new Map(), trackerName = 'Tracker', tracker = {}; // the last answer and its sprint, so the Planning row does not jump on a repaint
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
  return `<div class="k-card"><div class="k-card-head"><h2>Start next ${helpTip('tip-next', 'A ticket is ready when no open ticket blocks it and its repositories are there. HQ offers the highest priority, then the board order.<br>Name a blocker at the top of a plan: <code>- **Blocked by:** KEY</code>', 'which ticket is next')}</h2><span class="k-meta">nothing starts until you confirm</span></div>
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
    ${r.missing.length ? `${chip('no estimate', 'attn', 'warn')} <span class="muted">${r.missing.map(esc).join(', ')} ${r.missing.length > 1 ? 'have' : 'has'} none</span>` : ''}
    ${r.cycle ? `${chip('cycle', 'danger', 'warn')} <span class="muted">${esc(r.cycle.join(' → '))}</span>` : ''}</p>`;
  return `<div class="k-card"><div class="k-card-head"><h2>Prerequisite deadlines ${helpTip('tip-deadlines', `The last useful day of each open blocker, in working days: the waiting ticket's date minus its estimate and buffer, earliest when it takes the high estimate.<br>Lines at the top of a plan: <code>- **Needed by:** 2026-12-18</code> <code>- **Estimate:** 2-3 days</code> <code>- **Buffer:** 1 day</code>`, 'how the dates are found')}</h2><span class="k-meta">${x.release ? `back from the sprint end ${esc(x.release)}` : 'only for plans with a date'}</span></div>
    ${x.rows.map(line).join('')}
  </div>`;
}

export function capacityCard(x) {
  if (!x || (!x.teams.length && !x.unknown.length)) return '';
  const cell = c => `<td class="num" title="${esc(c.arrive.join(', '))}">${c.arrive.length || c.waiting ? `${c.arrive.length} PR${c.arrive.length === 1 ? '' : 's'} · ${c.slots} slot${c.slots === 1 ? '' : 's'}${c.waiting ? ` ${chip(`${c.waiting} waiting`, 'attn', 'warn')}` : ''}` : '<span class="muted">—</span>'}</td>`;
  const team = r => `<tr><td><b>${esc(r.team)}</b>${r.entered ? '' : ` ${chip('no slots typed in', 'attn', 'warn')}`}${r.later.length ? `<div class="muted small">later: ${r.later.map(esc).join(', ')}</div>` : ''}</td>${r.cells.map(cell).join('')}</tr>`;
  const unknown = u => `<a href="${tHref(u.key)}">${esc(u.key)}</a> ${u.missing === 'team' ? 'has no review team' : 'has no date'}`;
  return `<div class="k-card"><div class="k-card-head"><h2>Reviewer capacity ${helpTip('tip-capacity', 'A code owner team without slots typed in has none. Reviews not taken carry to the next working day.<br>The team comes from the CODEOWNERS of what the branch changes, or from the plan: <code>- **Review team:** @acme/data</code>. The day comes from <code>- **Needed by:**</code> or the sprint end.', 'how the reviews are counted')}</h2><span class="k-meta">expected pull requests against the review slots per team</span></div>
    ${x.teams.length ? `<div class="k-table-box"><table class="k-table"><thead><tr><th>Team</th>${x.days.map(d => `<th class="num">${esc(new Date(`${d}T00:00:00Z`).toUTCString().slice(0, 3))} ${esc(d.slice(5))}</th>`).join('')}</tr></thead>
      <tbody>${x.teams.map(team).join('')}</tbody></table></div>` : ''}
    ${x.unknown.length ? `<p class="small muted" style="margin:8px 0 0">Not counted: ${x.unknown.map(unknown).join('; ')}.</p>` : ''}
  </div>`;
}

let planningOpen = null;
/** The planning cards behind one row of buttons, each with the one thing it has to say; [] when nothing is turned on. */
export function planning(d, drift) {
  const waiting = d.capacity?.teams.reduce((a, t) => a + t.peak, 0), late = d.deadlines?.rows.filter(r => r.risk === 'late').length;
  const off = drift?.drift ? (drift.drift.missing?.length ?? 0) + (drift.drift.extra?.length ?? 0) + (drift.drift.unavailable?.length ?? 0) + drift.drift.status.filter(s => s.hint).length : 0;
  return [
    ['next', nextCard(d.next), 'Start next', d.next?.full ? `at limit ${d.next.wip}/${d.next.wipLimit}` : d.next?.next ?? 'none ready', d.next?.full],
    ['deadlines', deadlineCard(d.deadlines), 'Deadlines', late ? `${late} late` : d.deadlines?.rows.length, late],
    ['capacity', capacityCard(d.capacity), 'Reviewer capacity', waiting ? `${waiting} waiting` : 'enough slots', waiting],
    ['drift', driftCard(drift), `Board vs ${drift?.name ?? 'tracker'}`, drift?.error ? 'unavailable' : off ? `${off} to look at` : 'in sync', off || drift?.error],
  ].flatMap(([id, html, label, says, attn]) => (html ? [{ id, html, label, says, attn: !!attn }] : []));
}

const boardViews = { workflow: 'Workflow', lanes: 'Status', table: 'Table' };

function overlapNotice(report) {
  if (!report) return '';
  const { pairs, incomplete } = report;
  const link = key => `<a href="${tHref(key)}">${esc(key)}</a>`;
  return `<details class="k-card small">
    <summary>${pairs.length ? chip(`${pairs.length} shared-file warning${pairs.length === 1 ? '' : 's'}`, 'attn', 'warn') : incomplete.length ? 'File overlap check incomplete' : 'No shared files found in declared plans'}
    ${incomplete.length ? ` · ${incomplete.length} ticket${incomplete.length === 1 ? '' : 's'} with incomplete file lists` : ''}</summary>
    ${pairs.length ? '<p>Consider working on these tickets one at a time. You can still run them together.</p>' : ''}
    ${pairs.map(p => `<p>${link(p.first)} and ${link(p.second)} · ${esc(p.repo)} · <code>${p.files.map(esc).join(', ')}</code></p>`).join('')}
    ${incomplete.length ? `<p>Incomplete lists for ${incomplete.map(link).join(', ')}. Add a Planned files column to each plan’s Repositories table with comma-separated paths relative to the repo.</p>` : ''}
    <p class="muted">Only exact file matches across unfinished tickets on this board are shown.</p>
  </details>`;
}

function boardHeader(d, name, dates) {
  const sum = of => d.tickets.reduce((a, t) => a + of(t), 0);
  const open = sum(t => t.openQuestions), waiting = sum(t => t.sessions.waiting);
  const details = [dates, progress(d)].filter(Boolean);
  return `<header class="board-head">
    <div class="board-actions">
      <h1>${esc(name)}${details.length ? `<button type="button" popovertarget="board-details" aria-label="Board information" title="Board information">${icon('info')}</button>` : ''}</h1>
      <div class="k-menu board-details" id="board-details" popover>${details.map(x => `<div>${esc(x)}</div>`).join('')}</div>
      ${btn('Workflow ⌄', { sm: true, attrs: 'id="board-view" popovertarget="board-views"' })}
      <div class="k-menu" id="board-views" popover>
        ${Object.entries(boardViews).map(([id, label]) => btn(label, { attrs: `data-board-view="${id}"` })).join('')}
      </div>
      ${btn('+ Create ⌄', { sm: true, attrs: 'popovertarget="board-create"' })}
      <div class="k-menu" id="board-create" popover>
        ${btn('New work', { act: 'newwork', ic: 'pencil' })}
        ${btn('Add ticket', { act: 'addticket', ic: 'pencil' })}
        ${d.method === 'kanban' ? '' : btn('Plan next sprint', { act: 'newsprint', ic: 'bot' })}
      </div>
      <button type="button" class="k-btn sm" id="board-more" popovertarget="board-tools" aria-label="More board actions">•••</button>
      <div class="k-menu" id="board-tools" popover>
        <a href="#/agents">Waiting sessions <span class="muted">${waiting}</span></a>
        <a href="#/sprint/questions">Open questions <span class="muted">${open}</span></a>
        ${d.cycle?.limit ? `<a href="#/sprint/flow">Cycle time · ≤ ${d.cycle.limit} workdays for 85% of done tickets (${d.cycle.samples})</a>` : ''}
        <span id="planning-options"></span>
      </div>
    </div>
    ${kpis(d)}
  </header>`;
}

const LANES = [['planned', 'Planned'], ['in progress', 'In progress'], ['pr', 'PR'], ['blocked', 'Blocked'], ['done', 'Done']];
const statusOf = lane => STATUSES.find(s => s.toLowerCase() === lane);
const laneOf = t => t.done ? 'done' : LANES.find(([id]) => new RegExp(`^${id}\\b`).test(statusKey(t)))?.[0] ?? (statusKey(t) || 'planned');

/** The tickets by status, in board order. Blocked is there only when a ticket is, or with `all`; a status HQ does not know gets its own lane, before Done. */
export function lanes(tickets, all = false) {
  const ids = tickets.map(laneOf), titles = new Map(LANES);
  const other = [...new Set(ids)].filter(id => !titles.has(id));
  return ['planned', 'in progress', 'pr', ...all || ids.includes('blocked') ? ['blocked'] : [], ...other, 'done']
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

const checkLabel = c => `${c.repo ? c.repo + ': ' : ''}${c.text.replace(/[`*]/g, '')}`;
const checkChip = c => chip(checkLabel(c), LEVEL[c.level][0], 'warn');

function flagChips(t) {
  const serious = t.checks.filter(c => c.level !== 'info');
  const flags = [
    ...serious.slice(0, 2).map(checkChip),
    serious.length > 2 && `<a href="${tHref(t.key, 'checks')}">${chip(`+${serious.length - 2} more`, 'attn')}</a>`,
    t.repos.some(r => r.dirty) && chip('uncommitted changes', 'attn', 'pencil'),
  ].filter(Boolean).join('');
  return `${flags ? `<div class="chips clip">${flags}</div>` : ''}${statusFilter === 'stuck' ? stuckLines(t) : ''}`;
}
const sessionLink = (t, s = t.sessions) => s.count ? `<a href="${tHref(t.key, 'sessions')}" title="${esc(s.title ?? '')}">${s.waiting
  ? chip(`${s.waiting > 1 ? `${s.waiting} ` : ''}waiting for you`, 'attn', 'bot')
  : sessionChip({ state: boardChipState(s), lastAt: s.lastAt })}</a>` : '';
const questionLink = t => t.openQuestions ? `<a href="${tHref(t.key, 'questions')}">${chip(`${t.openQuestions} open`, 'attn', 'help')}</a>` : '';

function row(t) {
  const s = t.sessions, usage = usageChip(t.usage);
  return `<tr class="row" data-href="${tHref(t.key)}">
    <td class="key"><a href="${tHref(t.key)}">${esc(t.key)}</a><div class="muted sans">${esc(t.typeSp)}</div></td>
    <td><b>${esc(t.title)}</b><div class="muted small">${esc(t.status)}</div>${trackerChip(t.key)}${flagChips(t)}
      </td>
    <td>${stageBar(t.repos)}${remoteChips(t.repos)}</td>
    <td>${s.count ? `${sessionLink(t)}
      <div class="muted small" style="margin-top:4px">${s.count} session${s.count > 1 ? 's' : ''}</div>` : ''}
      ${usage ? `<div class="chips">${usage}</div>` : ''}
      ${s.build ? `<div class="chips">${buildChip(s.build)}</div>` : ''}${!s.count && !usage ? '<span class="muted">—</span>' : ''}</td>
    <td class="num">${questionLink(t) || '<span class="muted">0</span>'}</td>
  </tr>`;
}

export function priorityStack(t, badges) {
  const s = t.sessions;
  const checks = t.checks.filter(c => c.level !== 'info')
    .sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'))
    .map(c => `<a href="${tHref(t.key, 'checks')}" title="${esc(checkLabel(c))}">${checkChip(c)}</a>`);
  const actions = [
    badges.conflicts, badges.failed, s.build?.ok === false && buildChip(s.build),
    badges.changes, ...checks, s.waiting && sessionLink(t), questionLink(t), badges.comments,
    t.repos.some(r => r.dirty) && chip('uncommitted changes', 'attn', 'pencil'),
  ].filter(Boolean);
  const activity = [badges.running, !s.waiting && sessionLink(t)].filter(Boolean);
  const primary = actions.shift() || '';
  const count = actions.length + activity.length;
  if (!count && !primary) return '';
  const group = (title, items) => items.length ? `<div class="muted small">${title}</div>${items.map(item => `<div>${item}</div>`).join('')}` : '';
  const id = `statuses-${esc(t.key)}`;
  return `<div class="chips priority-stack">${primary}${count ? `
    <button type="button" class="stack-toggle" popovertarget="${id}" aria-label="Show ${count} more statuses for ${esc(t.key)}">${primary ? '+' + count : 'Activity'} ⌄</button>
    <div class="k-menu stack-menu" id="${id}" popover>
      ${group('Needs attention', checks.includes(primary) ? [primary, ...actions] : actions)}${group('Activity', activity)}
    </div>` : ''}</div>`;
}

function laneCard(t, lane) {
  const { summary, badges } = remoteStatuses(t.repos);
  const flow = boardView === 'workflow';
  const canAdvance = flow && t.hasPlan && t.workflow.current && !t.workflow.blocked;
  return `<article class="lane-card" draggable="${!flow || !!canAdvance}" data-next="${canAdvance ? esc(nextLane(t)) : ''}" data-key="${esc(t.key)}" data-href="${tHref(t.key)}">
    ${flow ? '' : btn('Move', { act: 'move', sm: true, attrs: `data-key="${esc(t.key)}" aria-label="Move ${esc(t.key)} to another status"` })}
    <div class="lane-key"><a href="${tHref(t.key)}">${esc(t.key)}</a><span class="muted">${esc(t.typeSp)}</span></div>
    <b>${esc(t.title)}</b>
    ${flow && t.workflow.blocked ? '<strong class="attn-text small">Blocked</strong>' : ''}
    ${String(t.status ?? '').toLowerCase().trim() === lane.id ? '' : `<div class="muted small">${esc(t.status)}</div>`}${trackerChip(t.key)}
    ${t.repos.length ? `<div>${stageBar(t.repos, summary)}</div>` : ''}
    ${priorityStack(t, badges)}${statusFilter === 'stuck' ? stuckLines(t) : ''}
  </article>`;
}

const laneId = t => !t.hasPlan ? ':inbox' : t.workflow.current ?? ':completed';
const nextLane = t => t.workflow.steps.find(s => s.state === 'todo')?.id ?? ':completed';

export function workflowLanes(tickets) {
  const steps = tickets[0]?.workflow.steps ?? [];
  return [{ id: ':inbox', label: 'Inbox' }, ...steps, { id: ':completed', label: 'Completed' }]
    .map(({ id, label }) => ({ id, title: label, tickets: tickets.filter(t => laneId(t) === id) }));
}

function workflowBoard(tickets) {
  return `<div class="lanes workflow-lanes">${workflowLanes(tickets).map(l => {
    const title = `${esc(l.title)} <span class="muted">${l.tickets.length}</span>`;
    const cards = l.tickets.map(t => laneCard(t, l)).join('');
    const completed = l.id === ':completed';
    return `<section class="lane${l.tickets.length ? '' : ' drop-only'}" aria-label="${esc(l.title)}" data-step="${esc(l.id)}">
      ${completed ? `<details><summary>${title}</summary>${cards}</details>` : `<h2>${title}</h2>${cards}`}
    </section>`;
  }).join('')}</div>`;
}

function ticketList(tickets) {
  const shown = matching(tickets);
  if (!shown.length) return `<div class="k-empty">${state.filters.board ? `No ticket matches “${esc(state.filters.board)}”.` : 'No ticket with this status.'}</div>`;
  if (boardView === 'workflow') return workflowBoard(shown);
  if (boardView === 'table') return `<div class="k-table-box"><table class="k-table">
    <thead><tr><th>Ticket</th><th>Title · status (README) · checks</th><th>Repos by stage</th><th>Sessions</th><th>Questions</th></tr></thead>
    <tbody>${shown.map(row).join('')}</tbody></table></div>`;
  const onlyForDrop = l => !l.tickets.length && (l.id === 'blocked' || (l.id === 'done' && statusFilter !== 'all'));
  return `<div class="lanes">${lanes(shown, true).map(l => `<section class="lane${onlyForDrop(l) ? ' drop-only' : ''}" aria-label="${esc(l.title)}" data-status="${esc(statusOf(l.id) ?? '')}">
    <h2>${esc(l.title)} <span class="muted">${l.tickets.length}</span></h2>${l.tickets.map(t => laneCard(t, l)).join('') || '<p class="muted small">No tickets</p>'}</section>`).join('')}</div>`;
}

/** A card dropped on another lane opens the status dialog for it; nothing is written before that is confirmed. */
function dragCards(box, tickets) {
  let card = null;
  const near = (e, selector) => (e.target.closest ? e.target : e.target.parentElement)?.closest(selector); // a dragged selection starts at a text node
  const clear = name => box.querySelectorAll(`.${name}`).forEach(x => x.classList.remove(name));
  const laneAt = e => {
    const lane = card && near(e, '.lane');
    if (lane?.dataset.step) return lane.dataset.step === card.dataset.next ? lane : null;
    return lane?.dataset.status && lane !== card.closest('.lane') ? lane : null;
  };
  box.addEventListener('dragstart', e => {
    if (near(e, '.stack-menu')) return e.preventDefault();
    card = near(e, '.lane-card');
    if (!card) return;
    if (!card.draggable) { card = null; e.preventDefault(); return; }
    const at = card.getBoundingClientRect();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.dataset.key);
    e.dataTransfer.setDragImage(card, e.clientX - at.left, e.clientY - at.top);
    // Chrome ends the drag when the page moves under it within this event.
    setTimeout(() => card?.closest('.lanes').classList.add('dragging'));
  });
  box.addEventListener('dragover', e => {
    const lane = laneAt(e);
    if (lane) e.preventDefault();
    if (lane?.classList.contains('over')) return;
    clear('over');
    lane?.classList.add('over');
  });
  box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) clear('over'); });
  box.addEventListener('drop', e => {
    const lane = laneAt(e);
    if (!lane) return;
    e.preventDefault();
    if (!lane.dataset.step) return moveDialog(card.dataset.key, lane.dataset.status);
    const t = tickets.find(x => x.key === card.dataset.key);
    if (t.workflow.current === 'done') return moveDialog(t.key, statusOf('done'));
    workflowMarkDialog(t, t.workflow.current, 'done');
  });
  box.addEventListener('dragend', () => {
    card = null;
    clear('over');
    clear('dragging');
  });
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
    ${boardHeader(d, name, dates)}
    ${d.tickets.filter(t => !t.done).length > 1 ? overlapNotice(d.fileOverlaps) : ''}
    <div id="planning"></div>
    <div class="k-card flush" id="tickets"></div>
    ${hiddenCard(d)}
    <div class="k-card"><details><summary>${d.method === 'kanban' ? 'Board' : 'Sprint'} README</summary><div class="md">${md(d.readme)}</div></details></div></div>`;
  const box = el.querySelector('#tickets'), plan = el.querySelector('#planning');
  let painted, drift = tracker.n === state.n ? tracker.g : null;
  const paintPlanning = () => {
    const items = planning(d, drift), active = items.find(x => x.id === planningOpen);
    const options = el.querySelector('#planning-options'), more = el.querySelector('#board-more');
    more.classList.toggle('attention', items.some(x => x.attn));
    options.innerHTML = items.map(x => `<button type="button" data-plan="${x.id}" aria-expanded="${x === active}">${esc(x.label)} <span class="${x.attn ? 'attn-text' : 'muted'}">${esc(x.says)}</span></button>`).join('');
    plan.innerHTML = active ? `<button type="button" class="k-btn sm ghost" id="close-plan">Close ${esc(active.label)} ×</button>${active.html}` : '';
    const choose = id => {
      el.querySelector('#board-tools').hidePopover();
      planningOpen = id;
      paintPlanning();
      (plan.querySelector('#close-plan') ?? more).focus();
    };
    options.querySelectorAll('[data-plan]').forEach(b => b.onclick = () => choose(planningOpen === b.dataset.plan ? null : b.dataset.plan));
    if (active) plan.querySelector('#close-plan').onclick = () => choose(null);
  };
  paintPlanning();
  dragCards(box, d.tickets);
  const paintRows = () => {
    const rows = box.querySelector('#rows'), x = rows.firstElementChild?.scrollLeft ?? 0, refocus = holdFocus(rows), html = ticketList(d.tickets);
    if (html === painted) return;
    rows.innerHTML = painted = html;
    rows.firstElementChild.scrollLeft = x;
    refocus();
  };
  const paintTickets = () => {
    const refocus = holdFocus(box);
    const saved = localStorage.getItem(state.ctx.storageKey + ':board-view');
    const view = el.querySelector('#board-view');
    const hasWorkflow = d.tickets.every(t => Array.isArray(t.workflow?.steps));
    el.querySelector('[data-board-view="workflow"]').disabled = !hasWorkflow;
    boardView = ['lanes', 'table'].includes(saved) ? saved : hasWorkflow ? 'workflow' : 'lanes';
    view.querySelector('span').textContent = boardViews[boardView] + ' ⌄';
    view.setAttribute('aria-label', 'Board view: ' + boardViews[boardView]);
    el.querySelectorAll('[data-board-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.boardView === boardView));
    const inLanes = boardView !== 'table';
    const counts = Object.fromEntries(Object.keys(STATUS_FILTERS).map(k => [k, d.tickets.filter(t => inFilter(t, k)).length]));
    const filters = Object.fromEntries(Object.entries(STATUS_FILTERS).filter(([k]) => (inLanes ? LANE_FILTERS.includes(k) : true) && (k === 'all' || k === 'open' || counts[k]))
      .map(([k, v]) => [k, `${v} ${counts[k]}`]));
    statusFilter = inLanes ? localStorage.getItem(filterKey()) ?? 'all' : initialFilter();
    if (TILE_FILTERS[statusFilter]) {
      const [name, test] = TILE_FILTERS[statusFilter], n = d.tickets.filter(test).length;
      if (n) filters[statusFilter] = `${name} ${n}`;
    }
    if (!filters[statusFilter]) statusFilter = inLanes ? 'all' : 'open';
    el.querySelectorAll('[data-kpi]').forEach(b => b.setAttribute('aria-pressed', b.dataset.kpi === statusFilter));
    box.innerHTML = `<div class="toolbar">${searchBox('filter', 'Filter by ticket, title, repo, session', state.filters.board)}
      ${seg('status', filters, statusFilter)}<span class="spacer"></span>${legend()}</div>
      <div id="rows">${painted = ticketList(d.tickets)}</div>`;
    box.querySelector('#filter').oninput = e => {
      state.filters.board = e.target.value;
      sessionStorage.setItem(state.ctx.storageKey + ':board-query', state.filters.board);
      paintRows();
    };
    box.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => {
      localStorage.setItem(filterKey(), b.dataset.v);
      paintTickets();
    });
    refocus();
  };
  el.querySelectorAll('[data-board-view]').forEach(b => b.onclick = () => {
    localStorage.setItem(state.ctx.storageKey + ':board-view', b.dataset.boardView);
    paintTickets();
  });
  el.querySelectorAll('[data-kpi]').forEach(b => b.onclick = () => {
    localStorage.setItem(filterKey(), b.dataset.kpi === statusFilter ? 'all' : b.dataset.kpi);
    paintTickets();
  });
  paintTickets();
  if (scrolled) box.querySelector('#rows').firstElementChild.scrollLeft = scrolled;
  slideCards(el, was);
  get('/api/tracker/drift').then(g => {
    trackerStatus = new Map([...(g.drift?.status ?? []), ...(g.drift?.unavailable ?? [])].map(s => [s.key, s]));
    trackerName = g.name ?? trackerName;
    tracker = { n: state.n, g: drift = g };
    if (!box.isConnected) return;
    paintPlanning();
    const places = cardPlaces(el);
    paintRows();
    slideCards(el, places);
  }, () => {});
});
