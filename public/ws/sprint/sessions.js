import {
  state, esc, chip, ago, get, page, tHref, searchBox, seg, pageHead, emptyCard, needsYou, sessionChip,
  sessionTitle, agentName, buildChip, tokChip, kanban,
} from './core.js';
import { agentCards, card, sessionActions } from './agents.js';

const liveUrl = '#/sprint/sessions';
const historyUrl = liveUrl + '/view/history';
const heading = (live, subtitle) => `${pageHead('Sessions', subtitle)}
  <nav class="k-tabs" aria-label="Session views">
    <a href="${liveUrl}"${live ? ' aria-current="page"' : ''}>Live</a>
    <a href="${historyUrl}"${live ? '' : ' aria-current="page"'}>History</a>
  </nav>`;

const savedFilter = { agent: 'all', state: 'all', scope: 'sprint', q: '', hideDone: true };
const visits = new WeakMap();
const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };

// A soft refresh reuses the route params. Keep linked searches separate from the user's History filters.
export function historyFilter(params) {
  if (!params[0]) return null;
  if (params[0] === 'view' && params[1] === 'history') return savedFilter;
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
  const filter = historyFilter(params);
  const [{ sessions, since }, board] = await Promise.all([get('/api/sessions'), filter ? null : get('/api/sprint')]);
  state.sessions = sessions;
  if (filter) return renderHistory(el, sessions, since, filter);

  const { cards, others } = agentCards(sessions, board.tickets ?? [], new Date().toLocaleDateString('sv-SE'));
  const need = cards.filter(c => needsYou(c.s)).length;
  const working = cards.filter(c => c.s.state === 'working').length;
  el.innerHTML = `<div class="k-page wide">
    ${heading(true, `${need} ${need === 1 ? 'needs' : 'need'} you · ${working} working`)}
    ${others ? `<p class="muted small">${others} other session${others === 1 ? ' needs' : 's need'} you outside open board tickets. <a href="${liveUrl}/view/needs">Review in History</a></p>` : ''}
    ${cards.length ? `<div class="agent-grid">${cards.map(card).join('')}</div>` : emptyCard(`No active sessions on open board tickets. <a href="${historyUrl}">Browse history</a>`)}
  </div>`;
});

const SESS_STATES = { all: 'All', needs: 'Needs you', working: 'Working', idle: 'Idle' };
const SESS_SCOPES = { sprint: 'Sprint tickets', other: 'Not on the board', all: 'All' };
const dur = iso => ago(iso).replace(' ago', '');

function renderHistory(el, sessions, since, sessFilter) {
  el.innerHTML = `<div class="k-page wide">
    ${heading(false, '<span id="scount"></span>')}
    <div class="k-card flush">
      <div class="toolbar">${searchBox('sfilter', 'Filter by title, ticket, folder, reply', sessFilter.q)}
        ${sessions.some(s => s.agent && s.agent !== 'claude') ? seg('agent', { all: 'All agents', claude: 'Claude', codex: 'Codex', copilot: 'Copilot' }, sessFilter.agent) : ''}
        ${seg('state', SESS_STATES, sessFilter.state)}${seg('scope', SESS_SCOPES, sessFilter.scope)}
        <label class="check"><input id="shidedone" type="checkbox" ${sessFilter.hideDone ? 'checked' : ''}> Hide done tickets</label></div>
      <div class="k-table-box"><table class="k-table">
        <thead><tr><th>State</th><th>Session</th><th>Ticket</th><th>Last reply</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody id="srows"></tbody></table></div></div>
    <p class="muted small">Claude sessions and HQ-launched agent sessions ${kanban() && since ? `since ${esc(new Date(since).toLocaleString())}` : 'since the sprint started'}. Needs-you first, longest waiting at the top.</p></div>`;
  const paint = () => {
    const f = sessFilter.q.toLowerCase();
    const shown = sessions.filter(s =>
      (sessFilter.agent === 'all' || sessFilter.agent === s.agent) &&
      (sessFilter.state === 'all' || (sessFilter.state === 'needs' ? needsYou(s) : s.state === sessFilter.state))
      && (sessFilter.scope === 'all' || (sessFilter.scope === 'sprint' ? s.keys.some(k => k.onBoard) : !s.keys.some(k => k.onBoard)))
      && !(sessFilter.hideDone && s.keys.length && s.keys.every(k => k.done))
      && (!f || [s.id, s.title, s.firstPrompt, s.lastText, s.cwd, s.gitBranch, ...s.keys.map(k => k.key)].join(' ').toLowerCase().includes(f)));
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
