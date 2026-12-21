import { FLOW_KINDS, NO_WAITS, WAIT_FOR, WAIT_KINDS, flowReport, openWait, phasesOf, ticketFlows, ticketWaits, waitLabel, workTime } from '../flow.mjs';
import { BOARD_EVENT_DAYS } from './ticket.mjs';

const SPRINTS_SHOWN = 6;

export function createFlow({ events, sprints, loadSprint, waitsOn = () => false, httpError }) {
  async function report(n, now = new Date()) {
    const since = new Date(now.getTime() - BOARD_EVENT_DAYS * 864e5).toISOString();
    const on = waitsOn();
    const logged = await events.read({ since, kinds: on ? [...FLOW_KINDS, ...WAIT_KINDS] : FLOW_KINDS, limit: 20000 }).catch(() => []);
    const shown = sprints().slice(0, SPRINTS_SHOWN).map(m => ({ n: m, ...loadSprint(m) }));
    const current = shown.find(s => s.n === n) ?? { n, ...loadSprint(n) };
    return { n, ...flowReport({ sprints: shown, current, flows: ticketFlows(logged), waits: on ? ticketWaits(logged) : undefined, now: now.toISOString() }) };
  }

  const logOf = key => events.read({ key, kinds: [...FLOW_KINDS, ...WAIT_KINDS], limit: 5000 });

  async function waits(key, now = new Date()) {
    const logged = await logOf(key);
    const w = ticketWaits(logged).get(key) ?? NO_WAITS, f = ticketFlows(logged).get(key), to = now.toISOString();
    return {
      marked: w.marked.map(x => ({ ...x, reason: waitLabel(x), days: workTime(x.from, x.to ?? to) })),
      phases: f ? phasesOf(f, to, w) : null,
    };
  }

  // A date is local midnight of that day; today means now, so a wait marked today does not start before it was marked.
  function dayOf(value, now) {
    if (!value) return now.toISOString();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw httpError(400, 'The date must look like 2026-12-14.');
    const at = new Date(`${value}T00:00`);
    if (value === now.toLocaleDateString('sv-SE')) return now.toISOString();
    if (Number.isNaN(at.getTime()) || at > now) throw httpError(400, 'The date cannot be in the future.');
    return at.toISOString();
  }

  async function marked(key) {
    if (!waitsOn()) throw httpError(409, 'Waiting reasons are turned off in Settings.');
    return (ticketWaits(await events.read({ key, kinds: WAIT_KINDS, limit: 5000 })).get(key) ?? NO_WAITS).marked;
  }

  async function startWait(key, b, now = new Date()) {
    const list = await marked(key), open = openWait(list);
    if (!WAIT_FOR.includes(b.for)) throw httpError(400, `Waiting for must be one of: ${WAIT_FOR.join(', ')}.`);
    const note = String(b.note ?? '').replace(/\s+/g, ' ').trim();
    if (note.length > 200) throw httpError(400, 'The note is too long (200 characters max).');
    if (open) throw httpError(409, `Already waiting for ${waitLabel(open)}: end that wait first.`);
    const since = dayOf(b.since, now);
    if (since < (list.at(-1)?.to ?? '')) throw httpError(400, 'A wait cannot start before the last one ended.');
    return { for: b.for, note, since };
  }

  async function endWait(key, b, now = new Date()) {
    const open = openWait(await marked(key));
    if (!open) throw httpError(409, 'No wait is open for this ticket.');
    const until = dayOf(b.until, now);
    if (until < open.from) throw httpError(400, 'A wait cannot end before it started.');
    return { reason: waitLabel(open), until };
  }

  return { report, waits, startWait, endWait };
}
