import { esc, tLink } from './core.js';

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
