// Reviewer capacity: the pull requests expected per CODEOWNERS team and working day, against the review slots typed in by hand (pure).
import { isDone, statusWord } from './checks.mjs';
import { bufferOf, deadlines, neededByOf, workdaysBefore } from './unblock.mjs';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HORIZON = 20;

/** "@acme/data" is a team; "@linus" and "privacy@example.com" are people, and never get slots. */
export const isTeam = owner => /^@[^\s/@]+\/\S+$/.test(owner);

/** "@acme/data: Mon 1, Fri 2; @acme/web: Tue 3" → { '@acme/data': { Mon: 1, Fri: 2 }, … }. Throws on anything else. */
export function parseSlots(text) {
  const slots = {};
  for (const part of String(text ?? '').split(';').map(s => s.trim()).filter(Boolean)) {
    const m = /^(\S+)\s*:\s*(.+)$/.exec(part);
    if (!m || !isTeam(m[1])) throw new Error(`Review slots: "${part}" is not a team with its days, like "@acme/data: Mon 1, Fri 2".`);
    const days = {};
    for (const d of m[2].split(',').map(s => s.trim())) {
      const dm = /^(mon|tue|wed|thu|fri)[a-z]*\s+(\d{1,2})$/i.exec(d);
      if (!dm) throw new Error(`Review slots: "${d}" is not a working day and a number, like "Fri 2".`);
      days[dm[1][0].toUpperCase() + dm[1].slice(1, 3).toLowerCase()] = Number(dm[2]);
    }
    slots[m[1].toLowerCase()] = days;
  }
  return slots;
}

/** "- **Review team:** @acme/data, @acme/web" → ['@acme/data', '@acme/web']. */
export const reviewTeamsOf = plan => String(Object.entries(plan?.fields ?? {}).find(([k]) => /^review teams?$/i.test(k.trim()))?.[1] ?? '')
  .split(/[\s,]+/).filter(isTeam).map(t => t.toLowerCase());

const weekday = date => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const nextDay = date => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const weekend = date => ['Sat', 'Sun'].includes(weekday(date));
const workday = date => (weekend(date) ? workdaysBefore(date, 1) : date);

/**
 * Each open ticket's expected pull request day and review teams, and per team and working day from `today`: the pull requests that
 * arrive, the slots typed in for that weekday (none entered: 0, a code owner is not a reviewer with time) and the reviews still
 * waiting after it, carried to the next day. Teams: the CODEOWNERS teams of the files the ticket's branch changes (`owners`: key →
 * owners), else its "- **Review team:**" line. Day: today when it is in review; else its "Needed by", or `release`, minus its
 * "Buffer", or earlier when a ticket it blocks needs it sooner (deadlines()); a day already past counts today and is `late`.
 */
export function reviewCapacity(tickets, { owners = {}, slots = {}, release = null, today }) {
  let start = today;
  while (weekend(start)) start = nextDay(start);
  const last = new Map(deadlines(tickets, { release, today }).rows.filter(r => r.last).map(r => [r.key, r.last.latest]));
  const planned = [], unknown = [];
  for (const t of tickets.filter(x => !isDone(x))) {
    const title = t.plan?.title || t.title;
    const coded = [...new Set((owners[t.key] ?? []).filter(isTeam).map(o => o.toLowerCase()))];
    const teams = coded.length ? coded : reviewTeamsOf(t.plan);
    const own = neededByOf(t.plan) ?? release;
    let day = statusWord(t.plan?.status ?? t.status) === 'pr' ? today : own && workday(workdaysBefore(own, bufferOf(t.plan)));
    if (day && last.has(t.key) && last.get(t.key) < day) day = workday(last.get(t.key));
    if (!teams.length || !day) { unknown.push({ key: t.key, title, missing: teams.length ? 'date' : 'team' }); continue; }
    planned.push({ key: t.key, title, teams, from: coded.length ? 'CODEOWNERS' : 'plan', day: day < start ? start : day, late: day < today });
  }
  const days = [];
  const end = planned.map(p => p.day).sort().at(-1) ?? '';
  for (let d = start; days.length < HORIZON && d <= end; d = nextDay(d)) if (!weekend(d)) days.push(d);
  const teams = [...new Set(planned.flatMap(p => p.teams))].sort().map(team => {
    let waiting = 0;
    const cells = days.map(date => {
      const arrive = planned.flatMap(p => (p.day === date && p.teams.includes(team) ? [p.key] : [])), free = slots[team]?.[weekday(date)] ?? 0;
      waiting = Math.max(0, waiting + arrive.length - free);
      return { date, weekday: weekday(date), arrive, slots: free, waiting };
    });
    const later = planned.flatMap(p => (p.teams.includes(team) && !days.includes(p.day) ? [p.key] : []));
    return { team, entered: team in slots, cells, peak: Math.max(0, ...cells.map(c => c.waiting)), later };
  });
  return { today, days, teams, tickets: planned, unknown };
}

/** For the start dialog: the ticket's teams that have more pull requests than slots on its day, or why it has no row. Null when it fits. */
export function capacityNote(cap, key) {
  const t = cap.tickets.find(x => x.key === key);
  if (!t) return cap.unknown.find(u => u.key === key) ?? null;
  const short = cap.teams.filter(r => t.teams.includes(r.team)).flatMap(r => {
    const c = r.cells.find(x => x.date === t.day);
    return c?.waiting ? [{ team: r.team, entered: r.entered, arrive: c.arrive, slots: c.slots, waiting: c.waiting }] : [];
  });
  return short.length ? { key, day: t.day, weekday: weekday(t.day), short } : null;
}
