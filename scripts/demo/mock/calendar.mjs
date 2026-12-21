// A calendar published as an ICS link, made at each request around now: one meeting 15 to 20 minutes from now, so the start dialog warns.
export const LINK = 'https://calendar.example.com/private-demo/basic.ics';
const MIN = 60_000, STEP = 5 * MIN;

const utc = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const date = ms => new Date(ms).toLocaleDateString('sv-SE').replaceAll('-', '');
function berlin(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(ms).map(x => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}T${p.hour}${p.minute}00`;
}

const event = (uid, lines) => ['BEGIN:VEVENT', `UID:${uid}@calendar.example.com`, ...lines, 'END:VEVENT'];

export function ics(now = Date.now()) {
  const soon = Math.ceil(now / STEP) * STEP + 15 * MIN, today = new Date(now);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sprint HQ demo//EN',
    ...event('release', [`DTSTART;VALUE=DATE:${date(now)}`, `DTEND;VALUE=DATE:${date(today.setDate(today.getDate() + 1))}`, 'SUMMARY:Release day']),
    ...event('standup', [`DTSTART:${utc(soon - 150 * MIN)}`, `DTEND:${utc(soon - 135 * MIN)}`, 'SUMMARY:Standup']),
    ...event('planning', [`DTSTART:${utc(soon)}`, 'DURATION:PT45M', 'SUMMARY:Sprint planning']),
    ...event('design', [`DTSTART:${utc(soon + 60 * MIN)}`, `DTEND:${utc(soon + 90 * MIN)}`, 'STATUS:CANCELLED', 'SUMMARY:Design review']),
    ...event('customer', [`DTSTART;TZID=Europe/Berlin:${berlin(soon + 120 * MIN)}`, `DTEND;TZID=Europe/Berlin:${berlin(soon + 150 * MIN)}`, 'SUMMARY:Customer call (Acme)']),
    ...event('sync', [`DTSTART:${utc(soon + 180 * MIN - 14 * 864e5)}`, `DTEND:${utc(soon + 210 * MIN - 14 * 864e5)}`, 'RRULE:FREQ=WEEKLY', 'SUMMARY:Team sync']),
    ...event('monthly', [`DTSTART:${utc(soon - 40 * 864e5)}`, 'DURATION:PT1H', 'RRULE:FREQ=MONTHLY;BYDAY=1MO', 'SUMMARY:Monthly review']),
    'END:VCALENDAR', ''].join('\r\n');
}

export function reset() {}

export function handle(url) {
  return url.href === LINK ? new Response(ics(), { headers: { 'content-type': 'text/calendar; charset=utf-8' } }) : null;
}
