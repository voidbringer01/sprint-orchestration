// The Kanban board keeps done tickets for a while, then moves their rows into a monthly archive next to it.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDone } from '../checks.mjs';
import { archiveRows } from '../edit.mjs';
import { lineTimes } from '../git.mjs';
import { keysIn } from '../keys.mjs';
import { boardConfig, isKanban, keyNum, projectKey, sprintDir } from '../project.mjs';

const DONE_KINDS = ['hq.ticket.status', 'ticket.status'];

export function createBoard({ hq, events, httpError }) {
  /** Done tickets with no move to done, board row change or plan change in the last keepDoneDays: hidden from the board, ready to archive. */
  async function staleDone(sprint, now = new Date()) {
    const days = boardConfig().keepDoneDays;
    if (!isKanban() || !days) return [];
    const cutoff = new Date(now.getTime() - days * 864e5).toISOString();
    const done = sprint.tickets.filter(isDone);
    if (!done.length) return [];
    let logged;
    try { logged = await events.read({ since: cutoff, kinds: DONE_KINDS, limit: 5000 }); } catch { return []; }
    const recent = new Set(logged.filter(e => /→\s*done$/i.test(e.text ?? '')).map(e => e.key));
    const rowChanged = await rowChangedSince(`${sprintDir(sprint.n)}/README.md`, cutoff);
    const planChanged = t => t.md != null && mtime(t.planPath) >= cutoff;
    return done.filter(t => !recent.has(t.key) && !rowChanged(t.key) && !planChanged(t)).map(t => ({ key: t.key, title: t.title }));
  }

  const mtime = rel => statSync(join(hq, rel), { throwIfNoEntry: false })?.mtime.toISOString() ?? '';

  async function rowChangedSince(readme, cutoff) {
    const rows = await lineTimes(hq, readme).catch(() => null);
    if (!rows) {
      const changed = mtime(readme) >= cutoff;
      return () => changed;
    }
    const since = Date.parse(cutoff);
    const keys = new Set(rows.filter(r => r.at >= since && r.text.trim().startsWith('|')).map(r => keysIn(r.text)[0]));
    return key => keys.has(keyNum(key));
  }

  const archiveFile = (n, day) => `${sprintDir(n)}/done-${day.slice(0, 7)}.md`;

  /** Moves the rows of `keys`, all of them hidden done tickets, from the board README into this month's archive. */
  async function tidy(n, sprint, keys, day) {
    const stale = new Set((await staleDone(sprint)).map(t => t.key));
    if (!Array.isArray(keys) || !keys.length || !keys.every(k => stale.has(k))) throw httpError(409, 'The board changed meanwhile — reload.');
    const file = archiveFile(n, day);
    const path = join(hq, file);
    const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
    const out = archiveRows(sprint.readme, before ?? '', keys, `${projectKey()} done in ${day.slice(0, 7)}`);
    writeFileSync(path, out.archive);
    try {
      writeFileSync(join(hq, sprintDir(n), 'README.md'), out.readme);
    } catch (e) {
      if (before == null) rmSync(path, { force: true });
      else writeFileSync(path, before);
      throw e;
    }
    return { keys, file };
  }

  return { staleDone, archiveFile, tidy };
}
