import { esc, card, chip } from '../../ui/kit.js';

const time = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const clamp = h => Math.min(24, Math.max(0, h));

/** Today's meetings from GET /api/calendar as a timeline strip and a list, in the browser's local time. */
export function meetingsCard(cal, now = Date.now()) {
  if (!cal?.configured) return card({ title: 'Meetings today', body: '<p class="k-meta">Add the ICS link of your calendar in <a href="#/settings/services">Settings → Services → Calendar</a>.</p>' });
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const hours = iso => clamp((Date.parse(iso) - midnight) / 36e5);
  const timed = cal.events.filter(e => !e.allDay), allDay = cal.events.filter(e => e.allDay);
  const from = Math.floor(Math.min(8, ...timed.map(e => hours(e.start)))), to = Math.ceil(Math.max(18, ...timed.map(e => hours(e.end))));
  const at = h => `${(((clamp(h) - from) / (to - from)) * 100).toFixed(2)}%`;
  const nowHours = (now - midnight) / 36e5;
  const strip = timed.length ? `<div aria-hidden="true" style="position:relative;height:34px;margin:4px 0 2px;background:var(--sunken);border-radius:var(--r-sm)">
    ${timed.map(e => `<div title="${esc(`${time(e.start)}–${time(e.end)} ${e.title}`)}" style="position:absolute;top:4px;bottom:4px;left:${at(hours(e.start))};width:max(4px, calc(${at(hours(e.end))} - ${at(hours(e.start))}));background:var(--accent-tint);border-left:3px solid var(--accent);border-radius:var(--r-sm);padding:0 6px;font-size:12px;line-height:26px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${esc(e.title)}</div>`).join('')}
    ${nowHours >= from && nowHours <= to ? `<div style="position:absolute;top:0;bottom:0;left:${at(nowHours)};width:2px;background:var(--red)"></div>` : ''}</div>
    <div aria-hidden="true" class="k-meta" style="display:flex;justify-content:space-between"><span>${String(from).padStart(2, '0')}:00</span><span>${String(to % 24).padStart(2, '0')}:00</span></div>` : '';
  const rows = timed.map(e => `<div class="k-row" style="min-height:30px;gap:10px;border-bottom:1px solid var(--line)"><span class="mono k-meta">${time(e.start)}–${time(e.end)}</span><span>${esc(e.title)}</span></div>`).join('');
  return card({ title: 'Meetings today', meta: `${timed.length || 'No'} meeting${timed.length === 1 ? '' : 's'} · from your calendar, read only`, body: [
    cal.error && `<p class="k-meta attn-text">${esc(cal.error)}</p>`,
    allDay.length && `<div class="k-row" style="gap:6px;flex-wrap:wrap">${allDay.map(e => chip(`All day: ${e.title}`, 'blue')).join('')}</div>`,
    strip, rows,
    !cal.error && !cal.events.length && '<p class="k-meta">No meetings today.</p>',
    cal.unexpanded?.length && `<p class="k-meta">Repeating, not placed by HQ (check your calendar): ${esc(cal.unexpanded.join(', '))}.</p>`,
  ].filter(Boolean).join('') });
}
