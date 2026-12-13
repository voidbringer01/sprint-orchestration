import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRESET_IDS, PRESET_VARS, parsePreset } from '../prompts.mjs';

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const MAX = 8000;

/** Task presets: the built-in texts in builtinDir, replaced or added to by <id>.md files in the workspace's dir. */
export function createPresets({ dir, builtinDir, httpError }) {
  const read = file => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  const own = () => (existsSync(dir) ? readdirSync(dir) : []).map(f => /^(.+)\.md$/.exec(f)?.[1]).filter(id => id && ID.test(id));
  const entry = id => {
    const mine = read(join(dir, `${id}.md`));
    const builtin = PRESET_IDS.includes(id);
    const text = mine ?? read(join(builtinDir, `${id}.md`)) ?? '';
    const p = parsePreset(text);
    return { id, label: p.label || id, when: p.when, body: p.body, text, edited: builtin && mine != null, builtin };
  };
  const checkId = id => {
    if (!ID.test(String(id ?? ''))) throw httpError(400, 'A preset id is 1 to 40 lower-case letters, digits or dashes, starting with a letter.');
    return id;
  };

  function list() {
    return [...PRESET_IDS, ...own().filter(id => !PRESET_IDS.includes(id)).sort()].map(entry);
  }

  function save(id, text) {
    checkId(id);
    const clean = String(text ?? '').replace(/\r\n/g, '\n').trimEnd();
    if (!parsePreset(clean).body) throw httpError(400, 'The prompt is empty.');
    if (clean.length > MAX) throw httpError(400, `A preset has at most ${MAX} characters; this one has ${clean.length}.`);
    const known = PRESET_VARS.map(([name]) => name);
    const unknown = [...new Set([...clean.matchAll(/\{\{([^{}]*)\}\}/g)].map(m => m[1]))].filter(n => !known.includes(n));
    if (unknown.length) throw httpError(400, `Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.map(n => `{{${n}}}`).join(', ')}. Known: ${known.join(', ')}.`);
    const file = join(dir, `${id}.md`);
    // A copy of the built-in text would hide its later changes, so saving it unchanged is a reset.
    if (PRESET_IDS.includes(id) && clean === (read(join(builtinDir, `${id}.md`)) ?? '').replace(/\r\n/g, '\n').trimEnd()) rmSync(file, { force: true });
    else {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${clean}\n`);
    }
    return list();
  }

  function reset(id) {
    checkId(id);
    rmSync(join(dir, `${id}.md`), { force: true });
    return { builtin: PRESET_IDS.includes(id), presets: list() };
  }

  return { dir, list, save, reset };
}
