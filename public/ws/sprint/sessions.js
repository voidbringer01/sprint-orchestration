import {
  state, esc, chip, ago, get, page, tHref, searchBox, seg, pageHead, needsYou, sessionChip,
  sessionTitle, agentName, buildChip, tokChip, kanban,
} from './core.js';
import { agentIds, agentShort } from '../../shell/features.js';
import { sessionActions } from './agents.js';

const savedFilter = { agent: 'all', state: 'all', scope: 'sprint', q: '', hideDone: true };
const visits = new WeakMap();
const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };

// A soft refresh reuses the route params. Keep linked searches separate from the user's History filters.
export function historyFilter(params) {
  if (!params[0]) return savedFilter;
  if (!visits.has(params)) {
    const needs = params[0] === 'view' && params[1] === 'needs';
    visits.set(params, {
      agent: 'all', state: needs ? 'needs' : 'all', scope: 'all',
      q: needs ? '' : decoded(params[0]), hideDone: false,
    });
  }
  return visits.get(params);
}

export const sessionsPage = page('sessions', async (el, params) => {
  const { sessions, since } = await get('/api/sessions');
  state.sessions = sessions;
  renderHistory(el, sessions, since, historyFilter(params));
});

const SESS_STATES = { all: 'All', needs: 'Needs you', working: 'Working', idle: 'Idle' };
const SESS_SCOPES = { sprint: 'Sprint tickets', other: 'Not on the board', all: 'All' };
const dur = iso => ago(iso).replace(' ago', '');

function renderHistory(el, sessions, since, sessFilter) {
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('All sessions', '<span id="scount"></span>')}
    <div class="k-card flush">
      <div class="toolbar">${searchBox('sfilter', 'Filter by title, ticket, folder, reply', sessFilter.q)}
        ${new Set(sessions.map(s => s.agent)).size > 1 ? seg('agent', { all: 'All agents', ...Object.fromEntries(agentIds.map(id => [id, agentShort(id)])) }, sessFilter.agent) : ''}
        ${seg('state', SESS_STATES, sessFilter.state)}${seg('scope', SESS_SCOPES, sessFilter.scope)}
        <label class="check"><input id="shidedone" type="checkbox" ${sessFilter.hideDone ? 'checked' : ''}> Hide done tickets</label></div>
      <div class="k-table-box"><table class="k-table">
        <thead><tr><th>State</th><th>Session</th><th>Ticket</th><th>Last reply</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody id="srows"></tbody></table></div></div>
    <p class="muted small">Agent sessions ${kanban() && since ? `since ${esc(new Date(since).toLocaleString())}` : 'since the sprint started'}. Needs-you first, longest waiting at the top.</p></div>`;
  const paint = () => {
    const f = sessFilter.q.toLowerCase();
    const shown = sessions.filter(s =>
      (sessFilter.agent === 'all' || sessFilter.agent === s.agent) &&
      (sessFilter.state === 'all' || (sessFilter.state === 'needs' ? needsYou(s) : s.state === sessFilter.state))
      && (sessFilter.scope === 'all' || (sessFilter.scope === 'sprint' ? s.keys.some(k => k.onBoard) : !s.keys.some(k => k.onBoard)))
      && !(sessFilter.hideDone && s.keys.length && s.keys.every(k => k.done))
      && (!f || [s.id, s.native, s.title, s.firstPrompt, s.lastText, s.cwd, s.gitBranch, ...s.keys.map(k => k.key)].join(' ').toLowerCase().includes(f)));
    el.querySelector('#srows').innerHTML = shown.map(s => `<tr>
      <td style="white-space:nowrap">${sessionChip(s)}${needsYou(s) ? `<div class="muted xs" style="margin-top:4px">for ${dur(s.lastAt)}</div>` : ''}</td>
      <td style="min-width:260px"><b>${agentName(s)} · ${esc(sessionTitle(s))}</b>
        <div class="muted mono xs">${esc(s.cwd ?? '')}</div>
        <div class="chips">${s.entrypoint ? chip(s.entrypoint === 'claude-desktop' ? 'desktop' : s.entrypoint) : ''}${s.gitBranch ? chip(s.gitBranch, '', 'branch') : ''}
          ${s.lastBuild ? buildChip(s.lastBuild) : ''}${tokChip(s.tokens)}<span class="muted xs">started ${ago(s.startedAt)}</span></div></td>
      <td style="white-space:nowrap">${s.keys.map(k => (k.onBoard
        ? `<a class="mono" href="${tHref(k.key, 'sessions')}">${esc(k.key)}</a>${k.done ? ' <span class="muted">(done)</span>' : ''}`
        : `<span class="mono muted" title="not on this sprint's board">${esc(k.key)}</span>`)).join('<br>') || '<span class="muted">—</span>'}</td>
      <td style="max-width:520px"><div class="quote sq">${esc(s.lastText ?? s.lastPrompt ?? '')}</div></td>
      <td class="acts">${sessionActions(s)}</td>
    </tr>`).join('') || `<tr><td colspan="5"><div class="k-empty">No session matches${sessFilter.state === 'needs' ? ' — nothing is waiting for you' : ''}.</div></td></tr>`;
    el.querySelector('#scount').textContent = `${shown.length} of ${sessions.length}`;
  };
  el.querySelector('#sfilter').oninput = e => { sessFilter.q = e.target.value; paint(); };
  el.querySelector('#shidedone').onchange = e => { sessFilter.hideDone = e.target.checked; paint(); };
  el.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => {
    sessFilter[b.dataset.seg] = b.dataset.v;
    el.querySelectorAll(`[data-seg="${b.dataset.seg}"]`).forEach(x => x.setAttribute('aria-pressed', x === b));
    paint();
  });
  paint();
}
