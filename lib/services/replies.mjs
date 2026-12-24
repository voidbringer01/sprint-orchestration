// Replies to requesters: one <dir>/<KEY>.json per ticket, the shape is described in lib/reply.mjs. Nothing leaves the workspace.
import { join } from 'node:path';
import { readJson, writeJson } from '../json-file.mjs';
import { saveDraft } from '../reply.mjs';

export function createReplies({ dir, on, httpError }) {
  const file = key => join(dir, `${key}.json`);
  const path = key => `replies/${key}.json`;
  const load = key => readJson(file(key));

  /** The ticket's drafts for its page: undefined when the feature is off. */
  function view(key) {
    if (!on()) return undefined;
    try { return { drafts: load(key)?.drafts ?? [], path: path(key) }; } catch (e) { return { error: e.message, path: path(key) }; }
  }

  function save(key, input, today, released, release) {
    if (!on()) throw httpError(409, 'Replies to requesters are turned off in Settings.');
    if (!released) throw httpError(409, 'Draft the reply once the release is confirmed and the ticket is done.');
    const r = saveDraft(load(key), key, input, release, today);
    writeJson(file(key), r);
    return { path: path(key), drafts: r.drafts };
  }

  return { view, save };
}
