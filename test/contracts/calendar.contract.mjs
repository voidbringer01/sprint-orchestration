// Conformance kit for the calendar port (lib/calendar/index.mjs). An adapter's test calls it with its fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_PORT } from '../../lib/calendar/index.mjs';

const readable = e => typeof e.title === 'string' && typeof e.allDay === 'boolean' && (e.allDay
  ? /^\d{4}-\d{2}-\d{2}$/.test(e.start) && /^\d{4}-\d{2}-\d{2}$/.test(e.end) && e.end > e.start
  : !Number.isNaN(Date.parse(e.start)) && Date.parse(e.end) >= Date.parse(e.start));

/**
 * create(auth) builds the adapter against the fake server (no auth = no link). On `day` the fake has an event `title`
 * and a cancelled event `cancelled`.
 */
export function calendarContract(name, { create, auth, day, title, cancelled }) {
  test(`${name}: calendar port without a link: not configured, no calls`, async () => {
    const c = create();
    for (const m of CALENDAR_PORT) assert.ok(m in c, `missing ${m}`);
    assert.equal(typeof c.name, 'string');
    assert.equal(c.configured(), false);
    assert.equal((await c.check()).ok, false);
    await assert.rejects(c.eventsOn(day), e => e.status === 409, 'not set up is a 409 the page explains');
    assert.equal(c.stats.requests, 0);
  });

  test(`${name}: calendar port with a link: the shapes Today and the start dialog rely on`, async () => {
    const c = create(auth);
    assert.equal(c.configured(), true);
    const got = await c.eventsOn(day);
    assert.ok(Array.isArray(got.unexpanded) && got.unexpanded.every(t => typeof t === 'string'));
    assert.ok(got.events.length && got.events.every(readable), JSON.stringify(got.events));
    assert.ok(got.events.some(e => e.title === title));
    assert.ok(!got.events.some(e => e.title === cancelled), 'cancelled events are left out');
    const order = got.events.map(e => [!e.allDay, e.start]);
    assert.deepEqual(order, [...order].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])), 'all-day first, then by start');
    const asked = c.stats.requests;
    await c.eventsOn(day);
    assert.equal(c.stats.requests, asked, 'asked again at once: from the cache');
    assert.deepEqual(await c.eventsOn(day, { fresh: true }), got);
    assert.ok(c.stats.requests > asked, 'fresh: asks the service');
    await assert.rejects(c.eventsOn('today'), e => e.status === 400);
    assert.equal(typeof (await c.check()).ok, 'boolean');
    c.clearCache();
  });
}
