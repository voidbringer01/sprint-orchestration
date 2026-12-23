// One file of a change as rows of code: folded unchanged lines, removed next to added lines, changed words and syntax
// colours. Pure; `lines` come from lib/patch.mjs. A colour or a mark never changes the text of a line.
import { esc } from '../../../ui/kit.js';

const NEAR = 3;
const isChange = l => l.kind === 'add' || l.kind === 'del';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The runs of changed lines: { from, to, del: [index], add: [index] }; a "no newline at end of file" note stays in its run. */
export function runs(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isChange(lines[i])) continue;
    const run = { from: i, to: i, del: [], add: [] };
    for (; i < lines.length && (isChange(lines[i]) || lines[i].kind === 'note'); i++) {
      run.to = i;
      run[lines[i].kind]?.push(i);
    }
    out.push(run);
  }
  return out;
}

// Half of a character pair counts as a word, so a mark never ends inside one.
const WORD = /[\p{L}\p{N}\p{M}\p{Cs}_$]/u;
/** The changed part of two lines as [from, to] in each; null when they have too little in common to compare. */
export function changedPart(before, after) {
  const max = Math.min(before.length, after.length);
  let head = 0, tail = 0;
  while (head < max && before[head] === after[head]) head++;
  while (tail < max - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  if ((before.slice(0, head) + before.slice(before.length - tail)).trim().length <= max * .3) return null;
  const word = c => c !== undefined && WORD.test(c);
  while (head && word(before[head - 1]) && (word(before[head]) || word(after[head]))) head--;
  while (tail && word(before.at(-tail)) && (word(before.at(-1 - tail)) || word(after.at(-1 - tail)))) tail--;
  return [[head, before.length - tail], [head, after.length - tail]];
}

/** Changed words per line index, only where as many lines were removed as added: then they belong together in order. */
export function changedWords(lines) {
  const marks = new Map();
  for (const { del, add } of runs(lines)) {
    if (del.length !== add.length) continue;
    del.forEach((d, k) => {
      const pair = changedPart(lines[d].text, lines[add[k]].text);
      if (pair) marks.set(d, pair[0]).set(add[k], pair[1]);
    });
  }
  return marks;
}

/**
 * What to draw, in order: { at: [i] } one line, { at: [old, new] } side by side (null = no line there), { fold: [from, to] }
 * unchanged lines that are closed, { text } a line across. `whole`: all unchanged lines are here, else the change comes in hunks.
 * keep = indexes that must stay visible, such as a line with a note or one the reader opened.
 */
export function rows(lines, { whole = false, split = false, keep = new Set() } = {}) {
  const near = new Set(), out = [], changed = new Map(runs(lines).map(r => [r.from, r]));
  if (whole) lines.forEach((l, i) => { if (isChange(l) || keep.has(i)) for (let k = i - NEAR; k <= i + NEAR; k++) near.add(k); });
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], run = changed.get(i);
    if (split && run) {
      for (let k = 0; k < Math.max(run.del.length, run.add.length); k++) out.push({ at: [run.del[k] ?? null, run.add[k] ?? null] });
      for (let k = run.from; k <= run.to; k++) if (lines[k].kind === 'note') out.push({ text: lines[k].text });
      i = run.to;
    } else if (l.kind === 'hunk') {
      const text = l.text.replace(/^@@.*?@@ ?/, ''), next = lines[i + 1];
      if (!whole && (text || (next?.old ?? next?.new) !== 1)) out.push({ text: text || '…' });
    }
    else if (l.kind === 'note') out.push({ text: l.text });
    else if (whole && !near.has(i)) {
      let to = i;
      while (lines[to + 1]?.kind === 'ctx' && !near.has(to + 1)) to++;
      if (to > i) out.push({ fold: [i, to] });
      else out.push({ at: split ? [i, i] : [i] });
      i = to;
    } else out.push({ at: split ? [i, i] : [i] });
  }
  return out;
}

const WORDS = `abstract and as assert async await begin bool boolean break byte case catch char class const continue def default defer del delete do double
  elif else elsif end enum except export extends extern false final finally float fn for foreach from func function global go goto if implements import in
  instanceof int interface internal is lambda let long match mod module mut namespace new nil none not null object of or override package pass private
  protected pub public raise readonly record return sealed self short static string struct super switch synchronized template then this throw throws trait
  true try type typeof undefined union unless unsafe until use using val var virtual void volatile when where while with yield`.split(/\s+/);
const SQL = `add all alter and as asc begin between by case column commit constraint create cross default delete desc distinct drop else end exists false
  foreign from group having in index inner insert into is join key left like limit not null on or order outer primary references returning right rollback
  select set table then true union unique update using values view when where with`.split(/\s+/);
const STRINGS = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'` + '|`(?:[^`\\\\]|\\\\.)*`';
const syntax = (comments, words = WORDS, flags = '') => new RegExp(String.raw`(${comments})|(${STRINGS})|(?<![\w$@.-])(${words.join('|')})(?![\w$-])`, `g${flags}`);
const SYNTAX = [
  [/\.(md|markdown|rst|txt|csv|tsv|log|patch|diff|lock)$/i, null],
  [/\.(html?|xml|xsd|xslt?|svg|vue|svelte|pom|csproj|props|targets)$/i, syntax('<!--.*?(?:-->|$)', ['(?!)'])],
  [/\.(sql|ddl)$/i, syntax(String.raw`--.*|/\*.*?(?:\*/|$)`, SQL, 'i')],
  [/\.(lua|hs|elm)$/i, syntax('--.*')],
  [/\.(py|rb|sh|bash|zsh|ps1|psm1|ya?ml|toml|properties|env|conf|cfg|ini|tf|r|pl|ex|exs|nix|cmake)$|(^|\/)(Dockerfile|Makefile|\.env|\.gitignore|\.dockerignore|CODEOWNERS)[^/]*$/i,
    syntax(String.raw`(?<=^|\s)[#;].*`)],
  [/./, syntax(String.raw`//.*|/\*.*?(?:\*/|$)|^\s*\*(?=[\s/]|$).*`)],
];
const LONG = 2000;

/** The text cut into [text, colour]; colour: c comment, s string, k keyword or ''. The parts joined are always the text. */
export function tokens(text, path) {
  const rule = SYNTAX.find(([name]) => name.test(path))[1];
  if (!rule || text.length > LONG) return [[text, '']];
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(rule)) {
    parts.push([text.slice(at, m.index), ''], [m[0], m[1] !== undefined ? 'c' : m[2] !== undefined ? 's' : 'k']);
    at = m.index + m[0].length;
  }
  return [...parts, [text.slice(at), '']].filter(([t]) => t);
}

/** One line as HTML: colours, and the changed words in <mark>. */
export function codeHtml(text, path, mark = [0, 0]) {
  let pos = 0;
  return tokens(text, path).map(([part, colour]) => {
    const [from, to] = mark.map(n => Math.min(Math.max(n - pos, 0), part.length));
    pos += part.length;
    const html = esc(part.slice(0, from)) + (to > from ? `<mark>${esc(part.slice(from, to))}</mark>` : '') + esc(part.slice(to));
    return colour ? `<span class="tk-${colour}">${html}</span>` : html;
  }).join('');
}

const SIGN = { add: '+', del: '−', ctx: ' ' };
/** The file as HTML. under = Map of index → HTML to put below that line; notes: line numbers are buttons that add one. */
export function fileHtml({ path, lines, whole, split, open = new Set(), under = new Map(), notes = false }) {
  const words = changedWords(lines);
  const number = (i, numbers) => {
    const cells = numbers.map(n => `<i>${n ?? ''}</i>`).join('');
    return notes ? `<button type="button" class="rv-n" tabindex="-1" data-line="${i}" title="Add a note" aria-label="Add a note on line ${lines[i].new ?? lines[i].old}">${cells}</button>` : `<span class="rv-n">${cells}</span>`;
  };
  const line = (i, numbers) => `<div class="rv-l is-${lines[i].kind}" data-at="${i}">${number(i, numbers)}<span class="rv-s">${SIGN[lines[i].kind]}</span><code>${codeHtml(lines[i].text, path, words.get(i))}</code></div>`;
  const half = (i, side) => (i == null ? '<div class="rv-l is-none"></div>' : line(i, [lines[i][side]]));
  return rows(lines, { whole, split, keep: new Set([...open, ...under.keys()]) }).map(({ at, fold, text }) => {
    if (fold) return `<button type="button" class="rv-fold" data-fold="${fold.join('-')}">Show ${plural(fold[1] - fold[0] + 1, 'unchanged line')}</button>`;
    if (text !== undefined) return `<div class="rv-across">${esc(text)}</div>`;
    const below = [...new Set(at)].map(i => under.get(i) ?? '').join('');
    return (at.length === 1 ? line(at[0], [lines[at[0]].old, lines[at[0]].new]) : `<div class="rv-two">${half(at[0], 'old')}${half(at[1], 'new')}</div>`) + below;
  }).join('');
}
