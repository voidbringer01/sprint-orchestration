// Adapters kept outside the app: workspace/adapters/<kind>/<id>.mjs, default export { label, create }. For vendors that
// cannot be published with the app; they implement the same port as the built-in ones and get the same config.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Adds each adapter file under dir/<kind>/ to registries[kind]; a built-in id is never replaced. → { loaded, failed } */
export async function loadAdapters(dir, registries) {
  const loaded = [], failed = [];
  for (const [kind, registry] of Object.entries(registries)) {
    let files = [];
    try { files = readdirSync(join(dir, kind)).filter(f => f.endsWith('.mjs')); } catch { continue; }
    for (const file of files) {
      const id = file.slice(0, -4), path = join(dir, kind, file);
      try {
        if (registry[id]) throw new Error(`"${id}" is built in`);
        const { label, create } = (await import(pathToFileURL(path).href)).default ?? {};
        if (typeof label !== 'string' || typeof create !== 'function') throw new Error('needs export default { label, create }');
        registry[id] = { label, create };
        loaded.push({ kind, id, label });
      } catch (e) {
        failed.push({ kind, id, error: e.message });
      }
    }
  }
  return { loaded, failed };
}
