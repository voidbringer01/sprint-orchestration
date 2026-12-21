export const SOON_MINUTES = 30;

/** Today's meetings for the Today page, and the next one for the start dialog; `calendar` is the port's getter. */
export function createCalendarView({ calendar, on }) {
  const ready = () => on() && !!calendar()?.configured();
  const day = now => now.toLocaleDateString('sv-SE');

  async function today(now = new Date()) {
    if (!ready()) return { configured: false };
    try {
      return { configured: true, day: day(now), ...await calendar().eventsOn(day(now)) };
    } catch (e) {
      return { configured: true, day: day(now), events: [], unexpanded: [], error: e.message };
    }
  }

  /** The first timed event that starts within 30 minutes, or null; advice only, so a failure is null too. */
  async function nextMeeting(now = new Date()) {
    if (!ready()) return null;
    const { events = [] } = await calendar().eventsOn(day(now)).catch(() => ({}));
    const next = events.find(e => !e.allDay && Date.parse(e.start) > now.getTime() && Date.parse(e.start) - now.getTime() <= SOON_MINUTES * 60_000);
    return next ? { title: next.title, start: next.start, minutes: Math.max(1, Math.round((Date.parse(next.start) - now.getTime()) / 60_000)) } : null;
  }

  return { today, nextMeeting };
}
