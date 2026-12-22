import { esc, fmtTok, tLink, usageOf } from './core.js';

export const PHASE = { working: 'Working', pickup: 'Waiting for review', review: 'In review' };
export const stage = phase => PHASE[phase] ?? (phase === 'unknown' ? 'Unknown' : phase);

const parts = t => [
  ...Object.keys(PHASE).map(k => [k, PHASE[k], t[k]]),
  ...(t.waits ?? []).map(w => ['marked', w.reason, w.days]),
  ['unknown', 'Unknown', t.unknown],
].filter(([, , days]) => days > 0);

/** One bar per ticket, split into where its days went; all bars share one scale, so the longest ticket fills the width. */
export function flowBars(tickets) {
  const rows = tickets.map(t => ({ t, days: t.cycle ?? t.age, parts: parts(t) }));
  const max = Math.max(...rows.map(r => r.parts.reduce((sum, [, , d]) => sum + d, 0)), 0.1);
  const used = new Set(rows.flatMap(r => r.parts.map(([k]) => k)));
  const legend = [...Object.entries(PHASE), ['marked', 'Waits you marked'], ['unknown', 'Unknown']].filter(([k]) => used.has(k));
  return `<ul class="viz-legend">${legend.map(([k, label]) => `<li><i class="viz-${k}"></i>${label}</li>`).join('')}</ul>
    <ul class="flow-bars">${rows.map(({ t, days, parts: ps }) => `<li><div class="flow-name">${tLink(t.key)} <span class="muted">${esc(t.title)}</span></div>
      <div class="flow-bar">${ps.map(([k, label, d]) => `<i class="viz-${k}" style="width:${(d / max * 100).toFixed(1)}%" title="${esc(`${label}: ${d} d`)}"></i>`).join('')}</div>
      <div><b>${days} d</b>${t.cycle == null ? ' so far' : ''}${t.biggest.days ? ` <span class="muted">· longest: ${esc(stage(t.biggest.phase))}, ${t.biggest.days} d</span>` : ''}</div></li>`).join('')}</ul>`;
}

const nextDay = day => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + 1); return d.toLocaleDateString('sv-SE'); };

/** Tokens per day from the first day to the last, days without usage included; a click selects the day. */
export function dayBars(usage, from, to, selected = '') {
  const days = [];
  for (let d = from; d <= to; d = nextDay(d)) days.push([d, usageOf(usage, d).total]);
  const max = Math.max(...days.map(([, n]) => n), 1);
  return `<div class="day-bars" role="group" aria-label="Tokens per day">${days.map(([d, n]) => `<button type="button" data-day="${d}" aria-pressed="${d === selected}"
    aria-label="${d}: ${fmtTok(n)} tokens" title="${d}: ${fmtTok(n)} tokens"${n ? '' : ' disabled'}><span class="day-n">${n === max || d === selected ? fmtTok(n) : ''}</span><i style="height:${(n / max * 100).toFixed(1)}px"></i><span class="day-l">${d.slice(8)}</span></button>`).join('')}</div>`;
}

export const budgetBar = ({ usd, budgetUsd, level }) => `<div class="budget ${level ?? ''}"><span><i style="width:${Math.min(100, usd / budgetUsd * 100).toFixed(1)}%"></i></span>
  <small>$${usd.toFixed(2)} of $${budgetUsd}${level ? ` · ${level === 'over' ? 'over budget' : 'near the limit'}` : ''}</small></div>`;
