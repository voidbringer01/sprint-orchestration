// Success measures: one <dir>/<KEY>.json per ticket, the shape is described in lib/measure.mjs. Nothing leaves the workspace.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { answerCheckin, compareMeasure, defineMeasure, observe, scheduleCheckin } from '../measure.mjs';

export function createMeasures({ dir, on, httpError }) {
  const file = key => join(dir, `${key}.json`);
  const path = key => `measures/${key}.json`;
  function load(key) {
    let raw;
    try { raw = readFileSync(file(key), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try { return JSON.parse(raw); } catch { throw httpError(409, `Check the JSON in ${path(key)}.`); }
  }
  function save(m) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file(m.key)}.tmp`, `${JSON.stringify(m, null, 2)}\n`);
    renameSync(`${file(m.key)}.tmp`, file(m.key));
    return { path: path(m.key), measure: compareMeasure(m) };
  }
  const need = () => { if (!on()) throw httpError(409, 'Success measures are turned off in Settings.'); };

  /** The ticket's measure for its page: undefined when the feature is off, null when the ticket has none. */
  function view(key) {
    if (!on()) return undefined;
    try {
      const m = load(key);
      return m && { ...compareMeasure(m), path: path(key) };
    } catch (e) { return { error: e.message, path: path(key) }; }
  }

  /** Check-ins not answered yet whose follow-up date has come; a file that does not read is left out. */
  function due(today) {
    if (!on()) return [];
    let names;
    try { names = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
    return names.flatMap(f => {
      const key = f.slice(0, -5);
      try {
        const c = load(key)?.checkin;
        return c && !c.answer && c.due <= today ? [{ key, statement: c.statement, question: c.question, owner: c.owner, due: c.due }] : [];
      } catch { return []; }
    });
  }

  return {
    view,
    due,
    define(key, fields, today) { need(); return save(defineMeasure(load(key), key, fields, today)); },
    observe(key, kind, input, today) {
      need();
      if (!['baseline', 'followup'].includes(kind)) throw httpError(400, 'Record a baseline or a follow-up.');
      return save(observe(load(key), kind, input, today));
    },
    schedule(key, input, today, released) {
      need();
      if (!released) throw httpError(409, 'Schedule the check-in once the release is confirmed: the Done and Release info steps of the workflow are done.');
      return save(scheduleCheckin(load(key), input, today));
    },
    answer(key, input, today) { need(); return save(answerCheckin(load(key), input, today)); },
  };
}
