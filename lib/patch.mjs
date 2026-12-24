// Unified diffs: the files and lines of one, how closely each file needs reading, the review threads next to them, and how
// much of it a page shows. Pure.

const ESCAPES = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
/** git quotes names with special characters, non-ASCII ones as octal UTF-8 bytes: "a/gr\303\266\303\237e.md". */
function unquote(name) {
  if (!name.startsWith('"')) return name;
  const bytes = [];
  for (const [, octal, escaped, plain] of name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g))
    bytes.push(...(octal ? [parseInt(octal, 8)] : escaped ? [ESCAPES[escaped] ?? escaped.charCodeAt(0)] : Buffer.from(plain)));
  return Buffer.from(bytes).toString('utf8');
}
/** The path in a "--- a/x" or "+++ b/x" line; null for /dev/null. git ends a name with spaces in it with a tab. */
const sidePath = text => (name => (name === '/dev/null' ? null : name.slice(2)))(unquote(text.replace(/\t$/, '')));
/** "a/x b/x" → x. Both halves are the same, except for a rename or a copy, which has its own lines. */
const headerPath = text => unquote(text.slice((text.length + 1) / 2)).slice(2);

/**
 * [{ path, oldPath, status, binary, index, add, del, lines: [{ kind, text, old, new }] }]. status: added | removed | renamed |
 * copied | modified; kind: hunk | add | del | ctx | note; old and new are line numbers, null where the line is not in that file.
 * Lines in a hunk are counted, not guessed: a removed "-- comment" looks like a "--- file" line.
 */
export function parsePatch(text) {
  const files = [];
  let file, oldNo = 0, newNo = 0, oldLeft = 0, newLeft = 0;
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.replace(/\r$/, ''), rest = line.slice(1);
    if (oldLeft > 0 || newLeft > 0) {
      if (line[0] === '+') { file.lines.push({ kind: 'add', text: rest, old: null, new: newNo++ }); newLeft--; file.add++; }
      else if (line[0] === '-') { file.lines.push({ kind: 'del', text: rest, old: oldNo++, new: null }); oldLeft--; file.del++; }
      else if (line[0] === '\\') file.lines.push({ kind: 'note', text: rest.trim(), old: null, new: null });
      else { file.lines.push({ kind: 'ctx', text: rest, old: oldNo++, new: newNo++ }); oldLeft--; newLeft--; }
      continue;
    }
    if (line.startsWith('diff --git ')) {
      const path = headerPath(line.slice(11));
      files.push(file = { path, oldPath: path, status: 'modified', binary: false, add: 0, del: 0, lines: [] });
      continue;
    }
    if (!file) continue;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      [oldNo, newNo] = [Number(hunk[1]), Number(hunk[3])];
      [oldLeft, newLeft] = [Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
      file.lines.push({ kind: 'hunk', text: line, old: null, new: null });
    } else if (line.startsWith('\\')) file.lines.push({ kind: 'note', text: rest.trim(), old: null, new: null });
    else if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'removed';
    else if (line.startsWith('rename from ')) Object.assign(file, { status: 'renamed', oldPath: unquote(line.slice(12)) });
    else if (line.startsWith('copy from ')) Object.assign(file, { status: 'copied', oldPath: unquote(line.slice(10)) });
    else if (line.startsWith('index ')) file.index = line.slice(6);
    else if (/^(rename|copy) to /.test(line)) file.path = unquote(line.slice(line.indexOf(' to ') + 4));
    else if (line.startsWith('--- ')) file.oldPath = sidePath(line.slice(4)) ?? file.oldPath;
    else if (line.startsWith('+++ ')) file.path = sidePath(line.slice(4)) ?? file.path;
    else if (/^(Binary files |GIT binary patch)/.test(line)) file.binary = true;
  }
  return files;
}

const RAW_STATUS = { A: 'added', D: 'removed', R: 'renamed', C: 'copied' };
/** `git diff --raw -z` and `--numstat -z` of the same change → [{ path, oldPath, status, blob, add, del, binary }]; blob = the new content. */
export function parseRaw(raw, numstat) {
  const names = raw.split('\0'), counts = new Map(), stat = numstat.split('\0');
  for (let i = 0; i < stat.length - 1; i++) {
    const [add, del, ...name] = stat[i].split('\t');
    // A rename has an empty name here; its old and new name follow.
    counts.set(name.join('\t') || stat[i += 2], { add: Number(add) || 0, del: Number(del) || 0, binary: add === '-' });
  }
  const files = [];
  for (let i = 0; i < names.length - 1; i++) {
    const [, , , blob, state] = names[i].split(' '), oldPath = names[++i], path = /^[RC]/.test(state) ? names[++i] : oldPath;
    files.push({ path, oldPath, status: RAW_STATUS[state[0]] ?? 'modified', blob, ...(counts.get(path) ?? { add: 0, del: 0, binary: false }) });
  }
  return files;
}

/** Whether a file's changed lines are the same lines in the same order, only indented differently. */
export function indentOnly({ lines }) {
  const of = kind => lines.filter(l => l.kind === kind).map(l => l.text.trim());
  const [del, add] = [of('del'), of('add')];
  return del.length > 0 && del.length === add.length && del.every((text, i) => text === add[i]);
}

const GENERATED = /(^|\/)(generated|dist|vendor|node_modules)\/|\.generated\.|\.min\.|[-.]lock(\.(json|ya?ml))?$|(^|\/)go\.sum$/i;
const TESTS = /(^|\/)(__tests__|tests?|specs?)\/|[._-](test|spec)\.|(^|\/)test_[^/]*$/i, TEST_CLASS = /Tests?\.\w+$/;
const CONFIG = /\.(json|ya?ml|toml|ini|properties|xml)$|(^|\/)(Dockerfile|\.env)|\.config\./i;
const INDENT_COUNTS = /\.(py|ya?ml|pug|haml|slim|sass|styl|coffee|fsx?|nim|mk|md|rst)$|(^|\/)(GNU)?makefile$/i;
/** How closely a file needs reading: group 0 closely, 1 check, 2 skim; `skim` = why. By rule; `indent` = indentOnly() of its lines. */
export function groupOf({ path, status, add, del, binary, indent }) {
  if (GENERATED.test(path)) return { group: 2, skim: 'generated' };
  if (status === 'renamed' && !add && !del && !binary) return { group: 2, skim: 'renamed' };
  if (indent && !INDENT_COUNTS.test(path)) return { group: 2, skim: 'indent' };
  return { group: binary || TESTS.test(path) || TEST_CLASS.test(path) || CONFIG.test(path) ? 1 : 0, skim: null };
}

/**
 * The lines of a diff with all unchanged lines of the file between them, taken from `text`, the new content. null when the
 * two do not belong together.
 */
export function fillLines(lines, text) {
  const now = text.split('\n').map(l => l.replace(/\r$/, '')), out = [];
  if (now.at(-1) === '') now.pop();
  let before = 1, at = 1;
  const fill = to => { while (at < to) out.push({ kind: 'ctx', text: now[at - 1], old: before++, new: at++ }); };
  for (const l of lines) {
    if (l.kind === 'hunk') {
      const [, start, size, to, grown] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l.text).map(n => Number(n ?? 1));
      // A side without lines names the line before the place.
      if (to + (grown ? 0 : 1) > now.length + 1) return null;
      fill(to + (grown ? 0 : 1));
      if (before !== start + (size ? 0 : 1)) return null;
      continue;
    }
    if (l.new && now[at - 1] !== l.text) return null;
    if (l.old) before++;
    if (l.new) at++;
    out.push(l);
  }
  fill(now.length + 1);
  return out;
}

const NEARBY = 5;
/**
 * What a change did to the lines `line` to `end` of the version before it: { state: 'here' | 'near' | 'none', line, end } with
 * their numbers after it. lines = the file's lines from a diff without context (-U0); none = the file did not change.
 */
export function carryLines(lines, line, end) {
  let state = 'none', shift = 0, at = null;
  for (const l of lines) {
    const hunk = l.kind === 'hunk' && /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l.text);
    if (!hunk) continue;
    const [start, size, to, grown] = [hunk[1], hunk[2] ?? 1, hunk[3], hunk[4] ?? 1].map(Number);
    // Lines that were only added stand between two old ones.
    const first = size ? start : start + .5, last = size ? start + size - 1 : first, gap = Math.max(first - end, line - last);
    if (gap <= 0) { state = 'here'; at ??= [to, 0]; at[1] = Math.max(to + grown - 1, to, 1); }
    else if (gap <= NEARBY && state === 'none') state = 'near';
    if (last < line) shift += grown - size;
  }
  return { state, line: at ? Math.min(Math.max(at[0], 1), at[1]) : line + shift, end: at ? at[1] : end + shift };
}

/**
 * Review comments (code host port) as threads next to the code: files with `threads`, and the `general` ones, whose file
 * is not in the diff or which are on no file. A thread: { id, path, line, side, outdated, comments }; outdated = its line is one
 * of an older version, `id` is the comment to answer.
 */
export function placeThreads(files, comments) {
  const threads = new Map(), general = [];
  for (const c of comments) {
    if (!threads.has(c.thread)) threads.set(c.thread, { id: c.id, path: c.path, line: c.line, side: c.side, outdated: !!c.outdated, comments: [] });
    threads.get(c.thread).comments.push({ id: c.id, author: c.author, text: c.text, at: c.at });
  }
  const placed = files.map(f => ({ ...f, threads: [] }));
  for (const t of threads.values()) {
    const file = t.path && (placed.find(f => f.path === t.path) ?? placed.find(f => f.oldPath === t.path));
    (file ? file.threads : general).push(t);
  }
  return { files: placed, general };
}

/** A minified file is one line of a megabyte: a long line counts as several. */
const size = f => f.lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.text.length / 200)), 0);
/** Empties the files that are too long to show, or do not fit with the others; `hidden` = how many lines that were. Files with threads go first. */
export function fitLines(files, { perFile = 1000, total = 5000 } = {}) {
  let left = total;
  const shown = new Set([...files].sort((a, b) => (b.threads.length > 0) - (a.threads.length > 0))
    .filter(f => (n => n <= perFile && n <= left && (left -= n, true))(size(f))));
  return files.map(f => (shown.has(f) ? { ...f, hidden: 0 } : { ...f, lines: [], hidden: f.lines.length }));
}
