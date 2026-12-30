// A repo guide: one page about a repo that an agent wrote from the code, ref/repos/<folder>.md, and when it may be out of date (docs/plan-repo-guides.md). Pure.

export const GUIDES_DIR = 'ref/repos';
export const guideFile = folder => `${GUIDES_DIR}/${folder}.md`;
export const GUIDE_HEADINGS = ['Purpose', 'Main parts', 'How they connect', 'Contributing'];

const REWRITTEN = 0.5, OFTEN = 2, OFTEN_DAYS = 90, KEPT = 5, NAMED = 5;
const TESTS = /^(tests?|__tests__|specs?|e2e|fixtures)$/i;

/** Text from an agent inside an HTML comment: one line that cannot end the comment. */
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').replace(/-{2,}/g, '–').trim().slice(0, 300);

/** The file → its text, the commit and day it was written from, and its last replacements, newest first. Only the lines above the text count as HQ's own. */
export function parseGuide(md) {
  const lines = md.split(/\r?\n/), replaced = [];
  let at = 0, commit = null, date = null;
  for (; at < lines.length; at++) {
    const written = /^<!-- guide: ([0-9a-f]{7,64}) (\d{4}-\d{2}-\d{2}) -->$/.exec(lines[at]);
    const was = /^<!-- replaced: (\d{4}-\d{2}-\d{2}) · (.*) -->$/.exec(lines[at]);
    if (written) [, commit, date] = written;
    else if (was) replaced.push({ date: was[1], wrong: was[2] });
    else if (lines[at].trim() && !(at === 0 && lines[at].startsWith('# '))) break;
  }
  return { commit, date, replaced, text: lines.slice(at).join('\n').trim() };
}

export const renderGuide = ({ name, commit, date, replaced, text }) => [`# ${name}`, `<!-- guide: ${commit} ${date} -->`,
  ...replaced.slice(0, KEPT).map(r => `<!-- replaced: ${r.date} · ${oneLine(r.wrong)} -->`), '', text.trim(), ''].join('\n');

/** An agent's answer: { right: true }, { text, wrong }, or null when it is not a guide. */
export function parseAnswer(answer) {
  const at = answer.search(/^## Purpose\s*$/m);
  if (at < 0) return /^\W*STILL RIGHT\W*$/m.test(answer) ? { right: true } : null;
  const text = answer.slice(at).trim(), unfenced = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
  if (!GUIDE_HEADINGS.every(h => new RegExp(`^## ${h}\\s*$`, 'm').test(unfenced))) return null;
  return { text, wrong: oneLine(/^What was wrong:(.*)$/m.exec(answer.slice(0, at))?.[1]) };
}

/** What stands in backticks and could be a path of the repo. */
const mentioned = text => [...new Set([...text.matchAll(/`([^`\n]+)`/g)].flatMap(([, span]) => {
  const path = span.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  return path !== '.' && /^[^\s/:*?"<>|][^\s:*?"<>|]*$/.test(path) ? [path] : [];
}))];

const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
function foldersOf(files) {
  const folders = new Set();
  for (const f of files) for (let p = parentOf(f); p && !folders.has(p); p = parentOf(p)) folders.add(p);
  return folders;
}

/** Paths the text names that are not in the repo. */
export function unknownPaths(text, files) {
  const known = new Set([...files, ...foldersOf(files)]);
  return mentioned(text).filter(p => p.includes('/') && !known.has(p));
}

const list = paths => (paths.length > NAMED ? [...paths.slice(0, NAMED), `${paths.length - NAMED} more`] : paths).join(', ');

/**
 * Why a guide may be out of date, [] when nothing shows it. before and now: the files at the commit it was written from (null: not in the repo) and on the base
 * branch; changed: the files that differ. The texts carry no counts that move with every commit, because Today keeps a dismissed item by them.
 */
export function outdated(text, { before, now, changed }) {
  if (!before) return ['HQ cannot find the commit it was written from'];
  const oldFolders = foldersOf(before), folders = foldersOf(now), old = new Set(before), current = new Set(now);
  const named = mentioned(text).filter(p => old.has(p) || oldFolders.has(p));
  const gone = named.filter(p => !current.has(p) && !folders.has(p));
  const beside = new Set(named.filter(p => oldFolders.has(p)).map(parentOf));
  const added = [...folders].filter(p => !oldFolders.has(p) && beside.has(parentOf(p)) && !TESTS.test(p.split('/').at(-1)) && !p.split('/').at(-1).startsWith('.'));
  const covered = p => !named.length || named.some(n => p === n || p.startsWith(`${n}/`));
  const files = new Set([...before, ...now].filter(covered)), moved = changed.filter(p => files.has(p));
  return [gone.length && `gone: ${list(gone)}`, added.length && `new: ${list(added)}`,
    moved.length > files.size * REWRITTEN && 'more than half of the files it covers changed'].filter(Boolean);
}

/** Its replacements of the last 90 days when there are at least two: a guide that has to be replaced this often says too much. */
export function keepsChanging(replaced, today) {
  const since = Date.parse(today) - OFTEN_DAYS * 864e5, recent = replaced.filter(r => Date.parse(r.date) >= since);
  return recent.length >= OFTEN ? recent : [];
}
