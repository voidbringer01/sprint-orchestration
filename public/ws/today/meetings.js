import { esc, card } from '../../ui/kit.js';

const MIN = 60_000;
const time = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const span = ms => {
  const m = Math.ceil(ms / MIN), h = Math.floor(m / 60);
  return [h && `${h} h`, (m % 60 || !h) && `${m % 60} min`].filter(Boolean).join(' ');
};

/** Meetings that overlap, directly or through another one, share a group and stand side by side. */
function groups(events) {
  const out = [];
  for (const e of events) {
    const last = out.at(-1);
    if (last && e.from < last.to) {
      last.events.push(e);
      last.to = Math.max(last.to, e.to);
    } else out.push({ from: e.from, to: e.to, events: [e] });
  }
  return out;
}

function block(e, now, next) {
  const state = e.to <= now ? 'past' : e.from <= now ? 'now' : e === next ? 'next' : '';
  const note = state === 'now' ? `${span(e.to - now)} left` : state === 'next' ? `in ${span(e.from - now)}` : span(e.to - e.from);
  const height = Math.min(112, Math.max(48, 28 + (e.to - e.from) / MIN * .6));
  return `<div class="meet-ev ${state}" style="min-height:${Math.round(height)}px"><div><div class="meet-title">${esc(e.title)}</div><div class="meet-time">${time(e.from)}–${time(e.to)}</div></div><span class="meet-note">${note}</span></div>`;
}

const free = ms => (ms >= 15 * MIN ? `<div class="meet-free">${span(ms)} free</div>` : '');

function agenda(timed, now) {
  const next = timed.find(e => e.from > now);
  const line = `<div class="meet-now"><span><span class="sr-only">Now </span>${time(now)}</span></div>`;
  let reached = false, end = now, html = '';
  for (const g of groups(timed)) {
    if (g.to > now) {
      if (!reached && g.from > now) html += line;
      if (g.from > now) html += free(g.from - end);
      reached = true;
      end = g.to;
    }
    html += `<div class="meet-group">${g.events.map(e => block(e, now, next)).join('')}</div>`;
  }
  return reached ? html : `${html}${line}<div class="meet-free">No more meetings today</div>`;
}

/** Today's meetings from GET /api/calendar as an agenda with the free time between them, in the browser's local time. */
export function meetingsCard(cal, now = Date.now()) {
  if (!cal?.configured) return card({ title: 'Meetings today', body: '<p class="k-meta">Add the ICS link of your calendar in <a href="#/settings/services">Settings → Services → Calendar</a>.</p>' });
  const timed = cal.events.filter(e => !e.allDay).map(e => ({ title: e.title, from: Date.parse(e.start), to: Date.parse(e.end) }));
  const allDay = cal.events.filter(e => e.allDay), left = timed.filter(e => e.to > now).length, today = new Date(now);
  const body = [
    allDay.map(e => `<div class="meet-ev allday"><span class="meet-title">${esc(e.title)}</span><span class="meet-note">All day</span></div>`).join(''),
    timed.length ? agenda(timed, now) : !cal.error && '<div class="meet-free">No meetings today</div>',
  ].filter(Boolean).join('');
  return card({ title: 'Meetings today', meta: timed.length ? `${left} of ${timed.length} left` : '', body: [
    cal.error && `<p class="k-meta attn-text">${esc(cal.error)}</p>`,
    body && `<div class="meet"><div class="meet-date"><span>${today.toLocaleDateString('en-GB', { weekday: 'short' })}</span><b>${today.getDate()}</b></div><div class="meet-day">${body}</div></div>`,
    cal.unexpanded?.length && `<p class="k-meta meet-foot">Repeating, not placed by HQ (check your calendar): ${esc(cal.unexpanded.join(', '))}.</p>`,
  ].filter(Boolean).join('') });
}
