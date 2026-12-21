import {
  state, esc, chip, icon, btn, ago, get, page, tHref, pageHead, emptyCard, needsYou, sessionChip, sessionTitle, agentName, canResume, resumeLabel, copyResume, buildChip, fmtTok, usageOf,
} from './core.js';
import { remoteChips } from './render.js';
import { isOn } from '../../shell/features.js';
import { mountRetrospective } from './retrospective.js';
import { runRow } from './runs.js';

const RANK = { waiting: 0, approval: 1, working: 2 };
const rank = s => RANK[s.state] ?? 4;

export function agentCards(sessions, tickets, day) {
  const byKey = new Map(tickets.map(t => [t.key, t]));
  const cards = [], others = [];
  for (const s of sessions) {
    const today = usageOf(s.usage, day);
    const keys = s.keys.filter(k => k.onBoard && !k.done && byKey.has(k.key)).map(k => k.key);
    if (keys.length && (needsYou(s) || s.state === 'working')) cards.push({ s, t: byKey.get(keys[0]), key: keys[0], other: keys.slice(1), today });
    else others.push(s);
  }
  cards.sort((a, b) => rank(a.s) - rank(b.s)
    || (rank(a.s) < 2 ? a.s.lastAt.localeCompare(b.s.lastAt) : b.s.lastAt.localeCompare(a.s.lastAt)));
  return { cards, others: others.filter(needsYou).length };
}

export const todayChip = t => (t.total ? `<span title="${esc(`output ${fmtTok(t.output)} · input ${fmtTok(t.input + t.cacheWrite)} · cache read ${fmtTok(t.cacheRead)}\nEstimated at API list prices.`)}">${chip(`${fmtTok(t.total)} tokens · ≈ $${t.usd.toFixed(2)} today`, '', 'bot')}</span>` : '');

const copyBtn = (text, label) => `<button type="button" class="k-btn sm" data-copy="${esc(text)}">${icon('copy', 'sm')}<span>${esc(label)}</span></button>`;

export const sessionActions = s => `${canResume(s) ? btn(resumeLabel(s), { act: 'resume-any', ic: 'bot', sm: true, tone: needsYou(s) ? 'amber' : '', attrs: `data-id="${esc(s.id)}"` }) : ''}
    ${canResume(s) && (s.agent !== 'codex' || s.native) ? copyBtn(copyResume(s), 'Copy command') : ''}`;

const card = ({ s, t, key, other, today }) => `<section class="k-card agent">
  <div class="agent-h">${sessionChip(s)}${needsYou(s) ? `<span class="muted xs">for ${ago(s.lastAt).replace(' ago', '')}</span>` : ''}
    <a class="mono" href="${tHref(key, 'sessions')}">${esc(key)}</a><b>${esc(t.title)}</b></div>
  <div class="agent-said">${esc(s.lastText ?? s.lastPrompt ?? '')}</div>
  <div class="muted small">${agentName(s)} · ${esc(sessionTitle(s))}</div>
  <div class="chips">${s.gitBranch ? chip(s.gitBranch, '', 'branch') : ''}${s.lastBuild ? buildChip(s.lastBuild) : ''}${todayChip(today)}</div>
  ${remoteChips(t.repos)}
  <div class="k-row">${sessionActions(s)}
    <a class="k-btn sm" href="${tHref(key, 'sessions')}"><span>Open ticket</span></a>
    ${other.length ? `<span class="muted xs">also: ${other.map(k => `<a class="mono" href="${tHref(k, 'sessions')}">${esc(k)}</a>`).join(', ')}</span>` : ''}</div>
</section>`;

export function backgroundRuns({ runs, reserved, spentToday, dayUsd }, tickets) {
  const keys = new Set(tickets.map(t => t.key));
  return `<section class="k-card"><h2>Background runs · today</h2>
    <div class="muted small">All tickets · $${spentToday.toFixed(2)} of $${dayUsd.toFixed(2)} used${reserved ? ` (includes $${reserved.toFixed(2)} reserved)` : ''}</div>
    ${runs.map(r => runRow(r, keys)).join('') || '<p class="muted small">No active runs or results today.</p>'}</section>`;
}

export const agentsPage = page('agents', async el => {
  const [{ sessions }, board, dashboard] = await Promise.all([get('/api/sessions'), get('/api/sprint'), get('/api/runs/dashboard')]);
  state.current.runs = dashboard.runs;
  state.sessions = sessions;
  const { cards, others } = agentCards(sessions, board.tickets ?? [], new Date().toLocaleDateString('sv-SE'));
  const need = cards.filter(c => needsYou(c.s)).length, working = cards.filter(c => c.s.state === 'working').length;
  el.innerHTML = `<div class="k-page wide">
    ${pageHead('Agents', `${need} need you · ${working} working`)}
    ${others ? `<p class="muted small">${others} other session${others === 1 ? ' needs' : 's need'} you outside open board tickets. <a href="#/agents/sessions/view/needs">Show them in All sessions</a></p>` : ''}
    ${cards.length ? `<div class="agent-grid">${cards.map(card).join('')}</div>` : emptyCard('No session on an open board ticket is waiting or working. <a href="#/agents/sessions">Browse all sessions</a>')}
    ${backgroundRuns(dashboard, board.tickets ?? [])}
  </div>`;
  if (isOn(state.ctx.settings, 'runreviews')) mountRetrospective(el.querySelector('.k-page'), dashboard.runs, state.ctx.storageKey);
});
