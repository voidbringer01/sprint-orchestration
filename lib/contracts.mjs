import { git } from './git.mjs';

async function properties(path, revision, file) {
  try {
    const schema = JSON.parse(await git(path, ['show', revision + ':' + file], { maxBuffer: 512 * 1024 }));
    if (!schema?.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) return null;
    return Object.keys(schema.properties);
  } catch { return null; }
}

export async function contractChanges(scan, head) {
  if (!head || !scan.baseRef) return [];
  const base = (await git(scan.path, ['merge-base', scan.baseRef, head])).trim();
  const changed = await git(scan.path, ['diff', '--no-renames', '--name-only', '-z', base, head, '--', '*.schema.json']);
  const files = changed.split('\0').filter(Boolean);
  const results = [];
  for (const file of files.slice(0, 20)) {
    const [before, after] = await Promise.all([properties(scan.path, base, file), properties(scan.path, head, file)]);
    const removed = before && after ? before.filter(field => !after.includes(field)) : null;
    results.push({ base, head, file, before, after, removed });
  }
  return results;
}
