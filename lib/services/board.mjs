// The Kanban board keeps done tickets for a while, then moves their rows into a monthly archive next to it.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDone } from '../checks.mjs';
import { archiveRows } from '../edit.mjs';
import { boardConfig, isKanban, projectKey, sprintDir } from '../project.mjs';

const DONE_KINDS = ['hq.ticket.status', 'ticket.status'];

export function createBoard({ hq, events, httpError }) {
  /** Done tickets with neither a move to done nor a plan change in the last keepDoneDays: hidden from the board, ready to archive. */
  async function staleDone(sprint, now = new Date()) {
    const days = boardConfig().keepDoneDays;
    if (!isKanban() || !days) return [];
    const cutoff = new Date(now.getTime() - days * 864e5).toISOString();
    const done = sprint.tickets.filter(isDone);
    if (!done.length) return [];
    const recent = new Set((await events.read({ since: cutoff, kinds: DONE_KINDS, limit: 5000 }).catch(() => []))
      .filter(e => /→\s*done$/i.test(e.text ?? '')).map(e => e.key));
    const planChanged = t => t.md != null && (statSync(join(hq, t.planPath), { throwIfNoEntry: false })?.mtime.toISOString() ?? '') >= cutoff;
    return done.filter(t => !recent.has(t.key) && !planChanged(t)).map(t => ({ key: t.key, title: t.title }));
  }

  const archiveFile = (n, day) => `${sprintDir(n)}/done-${day.slice(0, 7)}.md`;

  /** Moves the rows of `keys`, all of them hidden done tickets, from the board README into this month's archive. */
  async function tidy(n, sprint, keys, day) {
    const stale = new Set((await staleDone(sprint)).map(t => t.key));
    if (!Array.isArray(keys) || !keys.length || !keys.every(k => stale.has(k))) throw httpError(409, 'The board changed meanwhile — reload.');
    const file = archiveFile(n, day);
    const path = join(hq, file);
    const out = archiveRows(sprint.readme, existsSync(path) ? readFileSync(path, 'utf8') : '', keys, `${projectKey()} done in ${day.slice(0, 7)}`);
    writeFileSync(path, out.archive);
    writeFileSync(join(hq, sprintDir(n), 'README.md'), out.readme);
    return { keys, file };
  }

  return { staleDone, archiveFile, tidy };
}
