// The findings inbox: one <dir>/<id>.json per problem, with every report of it. A finding never changes a ticket: only
// promote(), which the user confirms in a dialog, creates local work from it.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checked, fromReview, merged, sameTitle } from '../findings.mjs';

export function createFindings({ dir, on, runsOf, redact, changed, httpError, now = () => new Date() }) {
  const file = id => join(dir, `${id}.json`);
  const need = () => { if (!on()) throw httpError(409, 'The findings inbox is turned off in Settings.'); };

  function all() {
    let names = [];
    try { names = readdirSync(dir).filter(f => f.endsWith('.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.flatMap(f => {
      try { return [JSON.parse(readFileSync(join(dir, f), 'utf8'))]; } catch (e) { console.warn(`[findings] ${f}: ${e.message}`); return []; }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  function save(f) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file(f.id)}.tmp`, `${JSON.stringify(f, null, 2)}\n`);
    renameSync(`${file(f.id)}.tmp`, file(f.id));
    changed('findings', 0);
    return f;
  }
  function find(id, state) {
    need();
    const f = all().find(x => x.id === id);
    if (!f) throw httpError(404, 'This finding is no longer there.');
    if (state && f.state !== state) throw httpError(409, `This finding is ${f.state}. Refresh the page.`);
    return f;
  }

  /** Saves a report. A title that is already there, in any state, gets the report as one more origin and keeps its state. */
  function report(fields, { by, id = null, key = null }) {
    need();
    const [title, source, steps] = ['title', 'source', 'steps'].map(k => redact(checked(k, fields[k])));
    const at = now().toISOString();
    const fresh = { id: randomUUID(), state: 'open', createdAt: at, titles: [title], origins: [{ at, by, id, key, source, steps }] };
    const known = all().find(f => sameTitle(f, title));
    return { finding: save(known ? merged(known, fresh) : fresh), repeat: !!known };
  }

  /** Saves the picked findings of a review run. */
  function fromRun(key, id, picked) {
    need();
    const run = runsOf(key).find(r => r.id === id), listed = run?.review?.findings ?? [];
    const chosen = listed.filter((_f, i) => Array.isArray(picked) && picked.includes(i));
    if (!chosen.length) throw httpError(409, 'Those findings are gone: open the review again.');
    return chosen.map(f => report(fromReview(run, f), { by: 'run', id, key }));
  }

  const dismiss = (id, reason) => save({ ...find(id, 'open'), state: 'dismissed', reason: redact(checked('reason', reason)), decidedAt: now().toISOString() });

  function reopen(id) {
    const { reason, decidedAt, ...f } = find(id, 'dismissed');
    return save({ ...f, state: 'open' });
  }

  function merge(id, into) {
    if (id === into) throw httpError(400, 'Choose another finding.');
    const from = find(id, 'open'), target = save(merged(find(into), from));
    unlinkSync(file(id));
    return target;
  }

  /** `create(link)` makes the local work and calls link(key) with its key, which closes the finding. */
  function promote(id, sprint, create) {
    const f = find(id, 'open');
    return create(key => save({ ...f, state: 'promoted', draft: { key, sprint }, decidedAt: now().toISOString() }));
  }

  return { on, list: all, openCount: () => (on() ? all().filter(f => f.state === 'open').length : null), report, fromRun, dismiss, reopen, merge, promote };
}
