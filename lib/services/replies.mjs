// Replies to requesters: one <dir>/<KEY>.json per ticket, the shape is described in lib/reply.mjs. Nothing leaves the workspace.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { saveDraft } from '../reply.mjs';

export function createReplies({ dir, on, httpError }) {
  const file = key => join(dir, `${key}.json`);
  const path = key => `replies/${key}.json`;
  function load(key) {
    let raw;
    try { raw = readFileSync(file(key), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try { return JSON.parse(raw); } catch { throw httpError(409, `Check the JSON in ${path(key)}.`); }
  }

  /** The ticket's drafts for its page: undefined when the feature is off. */
  function view(key) {
    if (!on()) return undefined;
    try { return { drafts: load(key)?.drafts ?? [], path: path(key) }; } catch (e) { return { error: e.message, path: path(key) }; }
  }

  function save(key, input, today, released, release) {
    if (!on()) throw httpError(409, 'Replies to requesters are turned off in Settings.');
    if (!released) throw httpError(409, 'Draft the reply once the release is confirmed: the Done and Release info steps of the workflow are done.');
    const r = saveDraft(load(key), key, input, release, today);
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file(key)}.tmp`, `${JSON.stringify(r, null, 2)}\n`);
    renameSync(`${file(key)}.tmp`, file(key));
    return { path: path(key), drafts: r.drafts };
  }

  return { view, save };
}
