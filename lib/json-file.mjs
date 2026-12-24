import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

/** The parsed file, or `missing` when there is none. A damaged file throws: taken for an empty one, the next save would replace it. */
export function readJson(file, missing = null) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return missing; throw e; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw damaged(file); }
}

export const damaged = file => Object.assign(new Error(`Check the JSON in ${basename(dirname(file))}/${basename(file)}: fix or delete the file.`), { status: 409 });

/** Replaces the file in one step, so a crash leaves the old one or the new one. */
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}
