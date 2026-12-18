import {
  esc, chip, icon, btn, ago, tHref, needsYou, sessionChip, sessionTitle, agentName, canResume, resumeLabel, copyResume, buildChip, fmtTok, usageOf,
} from './core.js';
import { remoteChips } from './render.js';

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
    ${s.agent !== 'codex' && canResume(s) ? copyBtn(copyResume(s), 'Copy command') : ''}`;

export const card = ({ s, t, key, other, today }) => `<section class="k-card agent">
  <div class="agent-h">${sessionChip(s)}${needsYou(s) ? `<span class="muted xs">for ${ago(s.lastAt).replace(' ago', '')}</span>` : ''}
    <a class="mono" href="${tHref(key, 'sessions')}">${esc(key)}</a><b>${esc(t.title)}</b></div>
  <div class="muted small">${agentName(s)} · ${esc(sessionTitle(s))}</div>
  <div class="chips">${s.gitBranch ? chip(s.gitBranch, '', 'branch') : ''}${s.lastBuild ? buildChip(s.lastBuild) : ''}${todayChip(today)}</div>
  ${remoteChips(t.repos)}
  <div class="quote sq">${esc(s.lastText ?? s.lastPrompt ?? '')}</div>
  <div class="k-row">${sessionActions(s)}
    <a class="k-btn sm" href="${tHref(key, 'sessions')}"><span>Open ticket</span></a>
    ${other.length ? `<span class="muted xs">also: ${other.map(k => `<a class="mono" href="${tHref(k, 'sessions')}">${esc(k)}</a>`).join(', ')}</span>` : ''}</div>
</section>`;
