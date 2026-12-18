import { FLOW_KINDS, flowReport, ticketFlows } from '../flow.mjs';
import { BOARD_EVENT_DAYS } from './ticket.mjs';

const SPRINTS_SHOWN = 6;

export function createFlow({ events, sprints, loadSprint }) {
  async function report(n, now = new Date()) {
    const since = new Date(now.getTime() - BOARD_EVENT_DAYS * 864e5).toISOString();
    const flows = ticketFlows(await events.read({ since, kinds: FLOW_KINDS, limit: 20000 }).catch(() => []));
    const shown = sprints().slice(0, SPRINTS_SHOWN).map(m => ({ n: m, ...loadSprint(m) }));
    const current = shown.find(s => s.n === n) ?? { n, ...loadSprint(n) };
    return { n, ...flowReport({ sprints: shown, current, flows, now: now.toISOString() }) };
  }

  return { report };
}
