// Ticket keys in text: branch names, paths, titles, prompts, typed input. Pure; the project key comes from project.mjs.
// Numbers are returned without the project prefix ('123'), the way the sprint maps are keyed.
import { projectKey, fullKey, keyNum } from './project.mjs';

/** Ticket numbers mentioned in `text`, first mention first, each once ('DEMO-12 … demo-7' → ['12', '7']). */
export const keysIn = text => [...new Set(Array.from(String(text ?? '').matchAll(new RegExp(`${projectKey()}-(L?\\d+)`, 'gi')), m => m[1].toUpperCase()))];

/** The ticket number `text` starts with ('DEMO-12: fix it' → '12'), else null. */
export const leadingKey = text => new RegExp(`^\\s*${projectKey()}-(L?\\d+)\\b`, 'i').exec(String(text ?? ''))?.[1].toUpperCase() ?? null;

/** Matches text that mentions this ticket (number or full key); DEMO-12 does not match DEMO-123. */
export const keyRegex = key => new RegExp(`${projectKey()}-${keyNum(key)}(?!\\d)`, 'i');

/** "PROJ-12, 13 proj-14" → ['PROJ-12', 'PROJ-13', 'PROJ-14'] (bare numbers belong to the project). */
export const parseKeys = text => [...new Set(String(text ?? '').split(/[\s,;]+/).map(s => s.trim().toUpperCase())
  .filter(s => /^\d+$/.test(s) || new RegExp(`^${projectKey()}-\\d+$`).test(s)).map(fullKey))];
