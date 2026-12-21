// Calendar port: read-only, the events of one local day. eventsOn('YYYY-MM-DD', { fresh }) → { events, unexpanded }:
// events [{ title, start, end, allDay }] sorted, start and end ISO instants, for allDay dates with an exclusive end;
// unexpanded: titles of repeating events whose rule the adapter cannot place on a day (never guessed). Cancelled events are left out.
// test/contracts/calendar.contract.mjs checks an adapter against the shapes. Add a vendor to CALENDARS.
import { createIcs } from './ics.mjs';

export const CALENDAR_PORT = ['name', 'stats', 'configured', 'check', 'clearCache', 'eventsOn'];

export const CALENDARS = { ics: { label: 'ICS subscription link', create: createIcs } };

/** The adapter for `type`, or null for an unknown type. */
export function createCalendar({ type = 'ics', ...config } = {}) {
  return CALENDARS[type]?.create(config) ?? null;
}
