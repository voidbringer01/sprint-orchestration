// A calendar published as an ICS subscription link (RFC 5545), read-only. The link is a secret: messages name its host only.
// Repeating events: DAILY and WEEKLY rules (INTERVAL, UNTIL, COUNT, plain BYDAY), EXDATE and moved or cancelled single
// occurrences (RECURRENCE-ID). Any other rule is reported as unexpanded, never guessed.
const MAX_BYTES = 5 * 1024 * 1024, TIMEOUT = 15_000, TTL = 10 * 60_000, RETRY = 60_000, DAY = 864e5;
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const RULE_PARTS = new Set(['FREQ', 'INTERVAL', 'UNTIL', 'COUNT', 'BYDAY', 'WKST']);

const error = (status, message) => Object.assign(new Error(message), { status });

export function icsLink(url) {
  try {
    const u = new URL(String(url ?? '').trim().replace(/^webcal:/i, 'https:'));
    return u.protocol === 'https:' ? u : null;
  } catch { return null; }
}

/** Unfolds and splits an ICS text into nested components: { name, props: [{ name, params, value }], children }. */
export function parseIcs(text) {
  const root = { name: 'ROOT', props: [], children: [] }, stack = [root];
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:])*)*):(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].toUpperCase(), top = stack.at(-1);
    if (name === 'BEGIN') {
      const c = { name: m[3].trim().toUpperCase(), props: [], children: [] };
      top.children.push(c);
      stack.push(c);
    } else if (name === 'END') {
      if (stack.length > 1) stack.pop();
    } else {
      const params = Object.fromEntries([...m[2].matchAll(/;([\w-]+)=((?:"[^"]*"|[^";:])*)/g)].map(p => [p[1].toUpperCase(), p[2].replace(/"/g, '')]));
      top.props.push({ name, params, value: m[3] });
    }
  }
  return root;
}

const prop = (c, name) => c.props.find(p => p.name === name);
const unescape = v => v.replace(/\\([nN])|\\(.)/g, (_, n, ch) => (n ? ' ' : ch)).trim();
const weekday = day => ((day % 7) + 11) % 7;
const isoDay = day => new Date(day * DAY).toISOString().slice(0, 10);

function when(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value?.trim() ?? '');
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(x => Number(x ?? 0));
  return { day: Date.UTC(y, mo - 1, d) / DAY, ms: ((h * 60 + mi) * 60 + s) * 1000, date: !m[4], utc: !!m[7] };
}

function duration(value) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value?.trim() ?? '');
  if (!m) return null;
  const [w, d, h, mi, s] = m.slice(2).map(x => Number(x ?? 0));
  return (m[1] === '-' ? -1 : 1) * ((((w * 7 + d) * 24 + h) * 60 + mi) * 60 + s) * 1000;
}

const formats = new Map();
function intlOffset(zone) {
  if (!formats.has(zone)) {
    try {
      formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    } catch { return null; }
  }
  const f = formats.get(zone);
  return t => {
    const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  };
}

const offset = v => {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(v?.trim() ?? '');
  return m ? (m[1] === '-' ? -1 : 1) * ((Number(m[2]) * 60 + Number(m[3])) * 60 + Number(m[4] ?? 0)) * 1000 : null;
};

const ruleOf = v => (v ? Object.fromEntries(v.split(';').map(p => p.split('=')).map(([k, x]) => [k.toUpperCase(), x ?? ''])) : null);

function nthWeekday(year, month, byday) {
  const m = /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(byday ?? '');
  if (!m || !(month >= 1 && month <= 12)) return null;
  const n = Number(m[1] ?? 1), wd = DAYS.indexOf(m[2]);
  if (n > 0) {
    const first = Date.UTC(year, month - 1, 1) / DAY;
    return first + ((wd - weekday(first) + 7) % 7) + (n - 1) * 7;
  }
  const last = Date.UTC(year, month, 0) / DAY;
  return last - ((weekday(last) - wd + 7) % 7) + (n + 1) * 7;
}

/** The offset of a VTIMEZONE (as Outlook writes them, with Windows zone names) at an instant: its yearly STANDARD and DAYLIGHT onsets. */
function vtimezoneOffset(c) {
  const parts = c.children.filter(p => p.name === 'STANDARD' || p.name === 'DAYLIGHT').map(p => ({
    from: offset(prop(p, 'TZOFFSETFROM')?.value), to: offset(prop(p, 'TZOFFSETTO')?.value),
    start: when(prop(p, 'DTSTART')?.value), rule: ruleOf(prop(p, 'RRULE')?.value) }));
  if (!parts.length || parts.some(p => p.from === null || p.to === null || !p.start)) return null;
  return t => {
    let best = null;
    const year = new Date(t).getUTCFullYear();
    for (const p of parts) {
      for (const day of p.rule ? [year - 1, year].map(y => nthWeekday(y, Number(p.rule.BYMONTH), p.rule.BYDAY)) : [p.start.day]) {
        const at = day === null || day < p.start.day ? null : day * DAY + p.start.ms - p.from;
        if (at !== null && at <= t && (!best || at > best.at)) best = { at, to: p.to };
      }
    }
    return best ? best.to : parts[0].from;
  };
}

function toUtc(w, offsetOf) {
  const wall = w.day * DAY + w.ms;
  return w.utc ? wall : wall - offsetOf(wall - offsetOf(wall));
}

function plainRule(r) {
  if (!['DAILY', 'WEEKLY'].includes(r.FREQ) || Object.keys(r).some(k => !RULE_PARTS.has(k))) return null;
  const days = r.BYDAY ? r.BYDAY.split(',').map(d => DAYS.indexOf(d)) : null;
  const interval = Number(r.INTERVAL || 1), count = r.COUNT ? Number(r.COUNT) : null, until = r.UNTIL ? when(r.UNTIL) : null;
  if (days?.includes(-1) || !Number.isInteger(interval) || interval < 1 || (count !== null && !(count >= 1)) || (r.UNTIL && !until)) return null;
  if (r.FREQ === 'WEEKLY' && interval > 1 && r.WKST && r.WKST !== 'MO') return null;
  return { freq: r.FREQ, interval, days, count, until };
}

const monday = day => day - ((weekday(day) + 6) % 7);
function hits(r, first, day) {
  if (day === first) return true;
  if (day < first) return false;
  if (r.freq === 'DAILY') return (day - first) % r.interval === 0 && (!r.days || r.days.includes(weekday(day)));
  return ((monday(day) - monday(first)) / 7) % r.interval === 0 && (r.days ?? [weekday(first)]).includes(weekday(day));
}

/** The events of one local day ('YYYY-MM-DD' in timeZone) of a parsed calendar, in the shape of the calendar port. */
export function dayEvents(root, date, timeZone) {
  const cal = root.children.find(c => c.name === 'VCALENDAR') ?? root;
  const local = intlOffset(timeZone);
  const zones = new Map(cal.children.filter(c => c.name === 'VTIMEZONE').map(c => [prop(c, 'TZID')?.value.trim(), vtimezoneOffset(c)]).filter(([id, f]) => id && f));
  const zoneOf = p => (p?.params.TZID && (intlOffset(p.params.TZID) ?? zones.get(p.params.TZID))) || local;
  const instant = (p, w = when(p?.value)) => (!w ? null : w.date ? w.day * DAY : toUtc(w, zoneOf(p)));
  const target = when(date.replaceAll('-', '')), from = toUtc(target, local), to = toUtc({ ...target, day: target.day + 1 }, local);
  const vevents = cal.children.filter(c => c.name === 'VEVENT');
  const uidOf = c => prop(c, 'UID')?.value.trim() ?? '';
  const moved = new Set(vevents.filter(c => prop(c, 'RECURRENCE-ID')).map(c => uidOf(c) + ' ' + instant(prop(c, 'RECURRENCE-ID'))));
  const events = [], unexpanded = new Set();

  for (const c of vevents) {
    const dtstart = prop(c, 'DTSTART'), start = when(dtstart?.value);
    if (!start || prop(c, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED') continue;
    const title = unescape(prop(c, 'SUMMARY')?.value ?? '') || '(no title)';
    const dtend = prop(c, 'DTEND'), dur = duration(prop(c, 'DURATION')?.value);
    const days = start.date ? Math.max(1, dtend ? (when(dtend.value)?.day ?? start.day + 1) - start.day : dur ? Math.ceil(dur / DAY) : 1) : 0;
    const first = instant(dtstart, start);
    const length = start.date ? 0 : Math.max(0, dtend ? (instant(dtend) ?? first) - first : dur ?? 0);
    const add = (day, s) => {
      if (start.date ? day <= target.day && target.day < day + days : s < to && (s + length > from || (s >= from && length === 0)))
        events.push(start.date ? { title, start: isoDay(day), end: isoDay(day + days), allDay: true }
          : { title, start: new Date(s).toISOString(), end: new Date(s + length).toISOString(), allDay: false });
    };
    const rrule = prop(c, 'RRULE');
    if (!rrule || prop(c, 'RECURRENCE-ID')) { add(start.day, first); continue; }
    const r = plainRule(ruleOf(rrule.value));
    if (!r) {
      const until = when(ruleOf(rrule.value).UNTIL);
      if (start.day <= target.day + 1 && (!until || until.day >= target.day - 1)) unexpanded.add(title);
      continue;
    }
    const skip = new Set(c.props.filter(p => p.name === 'EXDATE').flatMap(p => p.value.split(',').map(v => instant(p, when(v)))));
    const span = start.date ? days : Math.ceil(length / DAY);
    for (let day = target.day - span - 1; day <= target.day + 1; day++) {
      if (!hits(r, start.day, day)) continue;
      const s = start.date ? day * DAY : toUtc({ ...start, day }, zoneOf(dtstart));
      if (r.until && (r.until.date ? day > r.until.day : s > toUtc(r.until, zoneOf(dtstart)))) continue;
      if (r.count) {
        let n = 0;
        for (let x = start.day; x <= day && n <= r.count; x++) if (hits(r, start.day, x)) n++;
        if (n > r.count) continue;
      }
      if (!skip.has(s) && !moved.has(uidOf(c) + ' ' + s)) add(day, s);
    }
  }
  events.sort((a, b) => b.allDay - a.allDay || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  return { events, unexpanded: [...unexpanded] };
}

export function createIcs({ url, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, request = (...a) => fetch(...a) } = {}) {
  const link = icsLink(url), stats = { requests: 0 };
  let cached = null;

  async function download() {
    stats.requests++;
    const failed = what => error(502, `The calendar at ${link.host} ${what}.`);
    let res;
    try {
      res = await request(link.href, { headers: { accept: 'text/calendar' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
    } catch { throw failed('did not answer'); }
    if ([401, 403, 404, 410].includes(res.status)) throw error(409, `The calendar at ${link.host} refused the link (HTTP ${res.status}). Copy it again from your calendar.`);
    if (!res.ok) throw failed(`answered HTTP ${res.status}`);
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of res.body ?? []) {
        size += chunk.length;
        if (size > MAX_BYTES) throw failed('sent more than 5 MB');
        chunks.push(chunk);
      }
    } catch (e) { throw e.status ? e : failed('did not answer'); }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!/^BEGIN:VCALENDAR/im.test(text)) throw failed('did not send an ICS calendar');
    return parseIcs(text);
  }

  function calendar(fresh) {
    if (!link) return Promise.reject(error(409, 'Add the ICS link of your calendar in Settings → Services → Calendar.'));
    if (fresh || !cached || Date.now() - cached.at > TTL) {
      const entry = { at: Date.now(), promise: download() };
      cached = entry;
      // A failed download is asked again after a minute, not on every look at the page.
      entry.promise.catch(() => { entry.at = Date.now() - TTL + RETRY; });
    }
    return cached.promise;
  }

  async function eventsOn(day, { fresh = false } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) throw error(400, 'A day is YYYY-MM-DD.');
    return dayEvents(await calendar(fresh), day, timeZone);
  }

  return {
    name: 'ICS calendar',
    stats,
    configured: () => !!link,
    clearCache() { cached = null; },
    eventsOn,
    async check() {
      try {
        const { events } = await eventsOn(new Date().toLocaleDateString('sv-SE', { timeZone }), { fresh: true });
        return { ok: true, text: `Read the calendar at ${link.host}: ${events.length} event${events.length === 1 ? '' : 's'} today.` };
      } catch (e) { return { ok: false, text: e.message }; }
    },
  };
}
