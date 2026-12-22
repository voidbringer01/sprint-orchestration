import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createCalendar } from '../lib/calendar/index.mjs';
import { icsLink } from '../lib/calendar/ics.mjs';
import { calendarContract } from './contracts/calendar.contract.mjs';
import { createCalendarView } from '../lib/services/calendar.mjs';
import { meetingsCard } from '../public/ws/today/meetings.js';
import { meetingNote } from '../public/ws/sprint/dialogs.js';

process.env.TZ = 'Europe/Berlin';

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Example//Test//EN
BEGIN:VTIMEZONE
TZID:W. Europe Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:a
DTSTART:20260330T070000Z
DTEND:20260330T071500Z
SUMMARY:Standup
END:VEVENT
BEGIN:VEVENT
UID:b
DTSTART;TZID=America/New_York:20260330T090000
DTEND;TZID=America/New_York:20260330T100000
SUMMARY:Customer call
END:VEVENT
BEGIN:VEVENT
UID:c
DTSTART;TZID="W. Europe Standard Time":20260330T110000
DURATION:PT30M
SUMMARY:Architecture review
END:VEVENT
BEGIN:VEVENT
UID:d
DTSTART;VALUE=DATE:20260330
DTEND;VALUE=DATE:20260331
SUMMARY:Release day
END:VEVENT
BEGIN:VEVENT
UID:e
DTSTART:20260330T100000Z
DTEND:20260330T110000Z
STATUS:CANCELLED
SUMMARY:Design review
END:VEVENT
BEGIN:VEVENT
UID:f
DTSTART;TZID=Europe/Berlin:20260302T100000
DTEND;TZID=Europe/Berlin:20260302T103000
RRULE:FREQ=WEEKLY;BYDAY=MO
SUMMARY:Team sync
END:VEVENT
BEGIN:VEVENT
UID:g
DTSTART;TZID=Europe/Berlin:20260302T120000
DTEND;TZID=Europe/Berlin:20260302T123000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE;TZID=Europe/Berlin:20260330T120000
SUMMARY:Lunch talk
END:VEVENT
BEGIN:VEVENT
UID:h
DTSTART:20260327T150000Z
DTEND:20260327T153000Z
RRULE:FREQ=DAILY;COUNT=3
SUMMARY:Workshop
END:VEVENT
BEGIN:VEVENT
UID:i
DTSTART:20260105T140000Z
DTEND:20260105T150000Z
RRULE:FREQ=MONTHLY;BYDAY=1MO
SUMMARY:Monthly planning
END:VEVENT
BEGIN:VEVENT
UID:j
DTSTART;TZID=Europe/Berlin:20260316T140000
DTEND;TZID=Europe/Berlin:20260316T143000
RRULE:FREQ=WEEKLY;INTERVAL=2
SUMMARY:1:1
END:VEVENT
BEGIN:VEVENT
UID:j
RECURRENCE-ID;TZID=Europe/Berlin:20260330T140000
DTSTART;TZID=Europe/Berlin:20260330T160000
DTEND;TZID=Europe/Berlin:20260330T163000
SUMMARY:1:1
END:VEVENT
BEGIN:VEVENT
UID:k
DTSTART:20260331T090000Z
DTEND:20260331T093000Z
SUMMARY:Tomorrow
END:VEVENT
BEGIN:VEVENT
UID:l
DTSTART:20260330T150000Z
DTEND:20260330T160000Z
SUMMARY:Retro with a long ti
 tle\\, and a comma
END:VEVENT
BEGIN:VEVENT
UID:m
DTSTART;TZID=Europe/Berlin:20260320T083000
DTEND;TZID=Europe/Berlin:20260320T084500
RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20260329T235959Z
SUMMARY:Old daily
END:VEVENT
BEGIN:VEVENT
UID:n
DTSTART:20260325T113000Z
DTEND:20260325T114500Z
RRULE:FREQ=DAILY
SUMMARY:Check-in
END:VEVENT
BEGIN:VEVENT
UID:n
RECURRENCE-ID:20260330T113000Z
DTSTART:20260330T113000Z
STATUS:CANCELLED
SUMMARY:Check-in
END:VEVENT
BEGIN:VEVENT
UID:o
DTSTART:20260330T230000Z
DTEND:20260330T233000Z
SUMMARY:Late call
END:VEVENT
END:VCALENDAR
`.replace(/\n/g, '\r\n');

const LINK = 'https://calendar.example.com/private-a1b2c3/basic.ics';
let reply = (req, res) => res.writeHead(200, { 'content-type': 'text/calendar' }).end(ICS);
const server = http.createServer((req, res) => reply(req, res)).listen(0, '127.0.0.1');
await once(server, 'listening');
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const seen = [];
const request = (url, init) => { seen.push(url); return fetch(url.replace('https://calendar.example.com', base), init); };
const create = (auth = {}) => createCalendar({ timeZone: 'Europe/Berlin', request, ...auth });

calendarContract('ICS', { create, auth: { url: LINK }, day: '2026-03-30', title: 'Customer call', cancelled: 'Design review' });

test('a day in local time: UTC, an IANA TZID, an Outlook VTIMEZONE, all-day, durations and repeating events', async () => {
  const cal = create({ url: LINK });
  const { events, unexpanded } = await cal.eventsOn('2026-03-30');
  assert.deepEqual(events.map(e => [e.title, e.start, e.end]), [
    ['Release day', '2026-03-30', '2026-03-31'],
    ['Standup', '2026-03-30T07:00:00.000Z', '2026-03-30T07:15:00.000Z'],
    ['Team sync', '2026-03-30T08:00:00.000Z', '2026-03-30T08:30:00.000Z'],
    ['Architecture review', '2026-03-30T09:00:00.000Z', '2026-03-30T09:30:00.000Z'],
    ['Customer call', '2026-03-30T13:00:00.000Z', '2026-03-30T14:00:00.000Z'],
    ['1:1', '2026-03-30T14:00:00.000Z', '2026-03-30T14:30:00.000Z'],
    ['Retro with a long title, and a comma', '2026-03-30T15:00:00.000Z', '2026-03-30T16:00:00.000Z'],
  ], 'weekly across the DST change keeps 10:00 local; EXDATE, COUNT, UNTIL, a cancelled and a moved occurrence are honoured');
  assert.deepEqual(unexpanded, ['Monthly planning'], 'a monthly rule is named, never placed on a guessed day');
  assert.deepEqual((await cal.eventsOn('2026-03-31')).events.map(e => e.title), ['Late call', 'Tomorrow', 'Check-in'],
    '23:00 UTC is the next day in Berlin');
  const ny = createCalendar({ url: LINK, timeZone: 'America/New_York', request });
  const there = (await ny.eventsOn('2026-03-30')).events;
  assert.ok(there.some(e => e.title === 'Late call'), 'and the same day in New York');
  assert.equal(there.find(e => e.title === 'Architecture review').start, '2026-03-30T09:00:00.000Z', 'the VTIMEZONE, not the local zone');
});

test('the link: only https, webcal becomes https, and errors name the host, never the link', async t => {
  t.after(() => { reply = (req, res) => res.writeHead(200).end(ICS); });
  assert.equal(icsLink('webcal://calendar.example.com/x.ics').href, 'https://calendar.example.com/x.ics');
  for (const bad of ['http://calendar.example.com/x.ics', 'file:///c:/x.ics', 'not a link', '']) assert.equal(icsLink(bad), null, bad);
  assert.equal(createCalendar({ url: 'http://calendar.example.com/private-a1b2c3/basic.ics' }).configured(), false);

  const cal = create({ url: 'webcal://calendar.example.com/private-a1b2c3/basic.ics' });
  assert.equal((await cal.eventsOn('2026-03-30')).events.length, 7);
  assert.equal(seen.at(-1), LINK);
  const leaks = e => !/private-a1b2c3|basic\.ics/.test(e.message) && /calendar\.example\.com/.test(e.message);
  for (const [answer, status] of [[(req, res) => res.writeHead(500).end('private-a1b2c3'), 502], [(req, res) => res.writeHead(404).end(), 409],
    [(req, res) => res.writeHead(200).end('<html>sign in</html>'), 502], [(req, res) => res.writeHead(200).end('BEGIN:VCALENDAR\r\n' + 'x'.repeat(6 * 1024 * 1024)), 502],
    [(req, res) => res.writeHead(302, { location: 'http://calendar.example.com/x' }).end(), 502]]) {
    reply = answer;
    await assert.rejects(cal.eventsOn('2026-03-30', { fresh: true }), e => e.status === status && leaks(e));
  }
  const down = createCalendar({ url: LINK, request: () => Promise.reject(new TypeError('fetch failed ' + LINK)) });
  await assert.rejects(down.eventsOn('2026-03-30'), e => e.status === 502 && leaks(e));
  const checked = await down.check();
  assert.equal(checked.ok, false);
  assert.doesNotMatch(checked.text, /private-a1b2c3/);
});

const day = [
  { title: 'Release day', start: '2026-03-30', end: '2026-03-31', allDay: true },
  { title: 'Standup', start: '2026-03-30T07:00:00.000Z', end: '2026-03-30T07:15:00.000Z', allDay: false },
  { title: 'Customer call', start: '2026-03-30T13:00:00.000Z', end: '2026-03-30T14:00:00.000Z', allDay: false },
];

test('the next meeting: only a timed one that starts within 30 minutes; off, no link or a failure: nothing', async () => {
  const asked = [];
  const port = { configured: () => true, eventsOn: async d => { asked.push(d); return { events: day, unexpanded: [] }; } };
  const view = createCalendarView({ calendar: () => port, on: () => true });
  assert.deepEqual(await view.nextMeeting(new Date('2026-03-30T12:31:00Z')), { title: 'Customer call', start: '2026-03-30T13:00:00.000Z', minutes: 29 });
  assert.equal(await view.nextMeeting(new Date('2026-03-30T12:29:00Z')), null, '31 minutes away');
  assert.equal(await view.nextMeeting(new Date('2026-03-30T13:05:00Z')), null, 'already started');
  assert.equal(await view.nextMeeting(new Date('2026-03-29T23:50:00Z')), null, 'an all-day event is no meeting');
  assert.deepEqual(asked.slice(0, 1), ['2026-03-30'], 'the local day');
  assert.deepEqual(await view.today(new Date('2026-03-30T12:00:00Z')), { configured: true, day: '2026-03-30', events: day, unexpanded: [] });

  for (const off of [createCalendarView({ calendar: () => port, on: () => false }), createCalendarView({ calendar: () => ({ configured: () => false }), on: () => true })]) {
    assert.deepEqual(await off.today(), { configured: false });
    assert.equal(await off.nextMeeting(), null);
  }
  const failing = createCalendarView({ calendar: () => ({ configured: () => true, eventsOn: async () => { throw new Error('The calendar at calendar.example.com did not answer.'); } }), on: () => true });
  assert.equal(await failing.nextMeeting(), null);
  const hanging = createCalendarView({ calendar: () => ({ configured: () => true, eventsOn: () => new Promise(() => {}) }), on: () => true, wait: 20 });
  assert.equal(await hanging.nextMeeting(), null, 'a calendar that does not answer does not hold up the start dialog');
  assert.match((await failing.today()).error, /did not answer/);
});

test('Today shows the meetings in local time, and the start dialog the next one', () => {
  const html = meetingsCard({ configured: true, events: day, unexpanded: ['Monthly planning'] }, Date.parse('2026-03-30T10:00:00Z'));
  assert.match(html, /Standup.*09:00–09:15/);
  assert.match(html, /Customer call.*15:00–16:00/);
  assert.match(html, /Release day.*All day/);
  assert.match(html, /1 of 2 left/);
  assert.match(html, /not placed by HQ.*Monthly planning/);
  assert.match(meetingsCard({ configured: false }), /Settings → Services → Calendar/);
  assert.match(meetingsCard({ configured: true, events: [], unexpanded: [] }), /No meetings today/);
  assert.match(meetingNote({ title: 'Customer call', start: '2026-03-30T13:00:00.000Z', minutes: 29 }), /Next meeting in 29 min.*Customer call at 15:00/s);
  assert.equal(meetingNote(undefined), '');
});

test('The agenda places now, the free time and overlapping meetings', () => {
  const at = t => `2026-03-30T${t}:00Z`;
  const ev = (title, start, end) => ({ title, start: at(start), end: at(end), allDay: false });
  const events = [ev('Standup', '07:00', '07:15'), ev('Review', '09:00', '10:00'), ev('Debrief', '09:30', '10:30'), ev('Planning', '12:00', '12:45')];
  const text = now => meetingsCard({ configured: true, events }, Date.parse(at(now))).replace(/<[^>]*>/g, '|').replace(/[|\s]+/g, ' ');
  assert.match(text('08:00'), /Standup.*Now 10:00 1 h free Review 11:00–12:00 in 1 h Debrief 11:30–12:30 1 h 1 h 30 min free Planning/);
  assert.match(text('09:40'), /Review 11:00–12:00 20 min left Debrief 11:30–12:30 50 min left 1 h 30 min free Planning 14:00–14:45 in 2 h 20 min/);
  assert.doesNotMatch(text('09:40'), /Now/);
  assert.match(text('13:00'), /0 of 4 left.*Planning 14:00–14:45 45 min Now 15:00 No more meetings today/);
  assert.equal(meetingsCard({ configured: true, events }, Date.parse(at('08:00'))).match(/class="meet-group"/g).length, 3);
});
