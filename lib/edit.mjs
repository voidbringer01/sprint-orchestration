// Pure text edits on HQ markdown files. Each returns the new text, or throws an Error with `.status`
// (409 when the file no longer matches what the user saw, 400 when the edit can't be applied).
import { keysIn } from './keys.mjs';
import { parseCriteria, staleAnswer } from './parse.mjs';
import { keyNum } from './project.mjs';

export const STATUSES = ['planned', 'in progress', 'PR', 'done', 'blocked'];

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const eolOf = text => (text.includes('\r\n') ? '\r\n' : '\n');
const lines = text => text.split(/\r?\n/);
/** README cells live in a markdown table: no pipes, no newlines. */
export const cellSafe = s => String(s ?? '').replace(/\|/g, '/').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const statusWord = s => String(s ?? '').split(/\s+[—–-]\s+/)[0].trim();

/** `- **Status:** <old>` → `<status>`. `expect` = the status the user saw. */
export function setPlanStatus(md, status, expect) {
  const ls = lines(md);
  const i = ls.findIndex(l => l.startsWith('- **Status:**'));
  if (i < 0) return null;
  const current = ls[i].replace(/^- \*\*Status:\*\*\s*/, '');
  const same = s => String(s).replace(/`/g, '').trim(); // parsePlan drops backticks from the status it shows
  if (expect != null && same(current) !== same(expect)) throw fail(409, `Plan status changed to "${current}" meanwhile — reload.`);
  ls[i] = `- **Status:** ${status}`;
  return ls.join(eolOf(md));
}

const ticketTableAt = ls => ls.findIndex((l, i) => /^\s*\|.*\bTicket\b.*\|/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(ls[i + 1] ?? ''));
const tableEnd = (ls, headerAt) => { let i = headerAt + 2; while (i < ls.length && ls[i].trim().startsWith('|')) i++; return i; };
const splitRow = l => l.trim().replace(/^\||\|$/g, '').split('|');
const rowIs = (l, key) => keysIn(splitRow(l)[0])[0] === keyNum(key);

/** Add planned tickets without changing existing rows or the notes below the board. */
export function appendTickets(md, issues) {
  const ls = lines(md);
  const head = ticketTableAt(ls);
  if (head < 0) throw fail(409, 'The board needs a Ticket table.');
  const columns = splitRow(ls[head]).map(c => c.trim());
  if (!['Ticket', 'Title', 'Status', 'Plan'].every(c => columns.includes(c))) throw fail(409, 'The board needs Ticket, Title, Status and Plan columns.');
  const rows = issues.map(({ key, title, typeSp = 'Issue', repos = '' }) => {
    const cells = { Ticket: key, Title: cellSafe(title), 'Type / SP': typeSp, Repos: cellSafe(repos), Status: 'planned', Plan: '[plan](' + key + '.md)' };
    return '| ' + columns.map(c => cells[c] ?? '').join(' | ') + ' |';
  });
  ls.splice(tableEnd(ls, head), 0, ...rows);
  return ls.join(eolOf(md));
}

/** Status cell of the ticket's row in the sprint README → `<status> — <note>`. */
export function setReadmeStatus(md, key, status, note) {
  const ls = lines(md);
  const headerAt = ticketTableAt(ls);
  if (headerAt < 0) throw fail(400, 'Sprint README has no ticket table.');
  const col = splitRow(ls[headerAt]).findIndex(c => c.trim() === 'Status');
  if (col < 0) throw fail(400, 'Sprint README table has no Status column.');
  for (let i = headerAt + 2; i < tableEnd(ls, headerAt); i++) {
    if (!rowIs(ls[i], key)) continue;
    const cells = splitRow(ls[i]);
    const text = cellSafe(note) ? `${status} — ${cellSafe(note)}` : status;
    cells[col] = ` ${text} `;
    ls[i] = `|${cells.join('|')}|`;
    return ls.join(eolOf(md));
  }
  throw fail(400, `${key} is not on the sprint README board.`);
}

export function archiveRows(readme, archive, keys, title) {
  const ls = lines(readme);
  const headerAt = ticketTableAt(ls);
  if (headerAt < 0) throw fail(400, 'Board README has no ticket table.');
  const end = tableEnd(ls, headerAt);
  const taken = ls.slice(headerAt + 2, end).filter(l => keys.some(k => rowIs(l, k)));
  if (!keys.every(k => taken.some(l => rowIs(l, k)))) throw fail(409, 'The board changed meanwhile — reload.');
  const kept = [...ls.slice(0, headerAt + 2), ...ls.slice(headerAt + 2, end).filter(l => !taken.includes(l)), ...ls.slice(end)];
  const as = archive ? lines(archive) : [];
  const at = ticketTableAt(as);
  const out = at < 0
    ? [...(archive.trim() ? [archive.replace(/\s+$/, ''), ''] : [`# ${title}`, '']), ls[headerAt], ls[headerAt + 1], ...taken, '']
    : [...as.slice(0, tableEnd(as, at)), ...taken, ...as.slice(tableEnd(as, at))];
  return { readme: kept.join(eolOf(readme)), archive: out.join(eolOf(archive || readme)) };
}

// shortcut: quotes, line breaks and % are flattened so a session prompt survives any agent launcher — the npm
// `claude.cmd` shim runs through cmd.exe, which would expand %VARS% (checked: %PATH% leaked into the prompt). Keep
// prompts to plain prose; a richer prompt belongs in the plan file the session reads.
export const flatPrompt = p => String(p ?? '').replace(/"/g, "'").replace(/%/g, ' percent').replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** The note after "status — " in a README status cell. */
export const readmeNote = cell => {
  const word = statusWord(cell);
  return String(cell ?? '').slice(word.length).replace(/^\s*[—–-]\s*/, '').trim();
};

/**
 * Mark the index-th question of "## Open questions" answered: `- [ ]` → `- [x]` and an indented
 * `ANSWERED (<date>): <answer>` line after the question's own lines. `expect` = the question's first line text.
 * With the plan's `scope` the line is `ANSWERED (scope <scope>, <date>): …`, and an answer given for another scope can be followed by a new one.
 */
export function answerQuestion(md, index, expect, answer, date, scope) {
  const text = String(answer ?? '').trim();
  if (!text) throw fail(400, 'Answer is empty.');
  const ls = lines(md);
  const start = ls.findIndex(l => /^## open questions/i.test(l));
  if (start < 0) throw fail(400, 'Plan has no "## Open questions" section.');
  const items = [];
  let i = start + 1;
  for (; i < ls.length && !ls[i].startsWith('## '); i++) {
    if (/^- \[( |x|X)\]/.test(ls[i])) items.push({ at: i, end: i });
    else if (items.length && /^\s+\S/.test(ls[i])) items.at(-1).end = i;
  }
  const q = items[index];
  if (!q) throw fail(409, 'That question no longer exists — reload.');
  const first = ls[q.at].replace(/^- \[( |x|X)\]\s*/, '');
  if (expect != null && !String(expect).startsWith(first.split(/\s*\bANSWERED \(scope /)[0].slice(0, 60))) throw fail(409, 'The questions changed meanwhile — reload.');
  if (!ls[q.at].startsWith('- [ ]') && !staleAnswer(ls.slice(q.at, q.end + 1).join('\n'), scope)) throw fail(409, 'Question is already answered.');
  ls[q.at] = ls[q.at].replace(/^- \[ \]/, '- [x]');
  const body = text.split(/\r?\n/).map((l, n) => (n ? `  ${l}` : `  ANSWERED (${scope ? `scope ${scope}, ` : ''}${date}): ${l}`));
  ls.splice(q.end + 1, 0, ...body);
  return ls.join(eolOf(md));
}

/** A new open question `- [ ] (Agent, <date>) <text>`, or without `date` `- [ ] <text>`, at the end of "## Open questions" (added at the end when missing). */
export function addQuestion(md, text, date = null) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) throw fail(400, 'Question is empty.');
  if (flat.length > 1000) throw fail(400, 'Question is longer than 1000 characters.');
  const ls = lines(md);
  const start = ls.findIndex(l => /^## open questions/i.test(l));
  const line = `- [ ] ${date ? `(Agent, ${date}) ` : ''}${flat}`;
  if (start < 0) {
    while (ls.length && !ls.at(-1).trim()) ls.pop();
    return [...ls, '', '## Open questions', line, ''].join(eolOf(md));
  }
  let end = start + 1;
  while (end < ls.length && !ls[end].startsWith('## ')) end++;
  const open = ls.slice(start + 1, end).filter(l => l.startsWith('- [ ]')).map(l => l.replace(/^- \[ \]\s*(\((?:Claude|Agent), [\d-]+\)\s*)?/, ''));
  if (open.includes(flat)) throw fail(409, 'That question is already open in the plan.');
  let last = end - 1;
  while (last > start && !ls[last].trim()) last--;
  ls.splice(last + 1, 0, line);
  return ls.join(eolOf(md));
}

const oneLine = (s, what) => {
  const flat = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) throw fail(400, `${what} is empty.`);
  if (flat.length > 500) throw fail(400, `${what} is longer than 500 characters.`);
  return flat;
};
const insertAfter = (md, at, line) => lines(md).toSpliced(at + 1, 0, line).join(eolOf(md));
const changed = () => fail(409, 'The acceptance criteria changed meanwhile — reload.');

function criterionAt(md, index, expect) {
  const c = parseCriteria(md)[index];
  if (!c || c.text !== expect) throw changed();
  return c;
}

/** A new "- Must exclude: <text>" line under the index-th criterion of parseCriteria. `expect` = the criterion the user saw. */
export function addExclusion(md, index, expect, text) {
  const c = criterionAt(md, index, expect), flat = oneLine(text, 'What must be excluded');
  if (c.exclusions.some(x => x.text.toLowerCase() === flat.toLowerCase())) throw fail(409, 'That criterion already excludes it.');
  return insertAfter(md, c.end, `${c.exclusions.at(-1)?.pad ?? c.pad}- Must exclude: ${flat}`);
}

/** What checking an exclusion found, as a line under it; earlier checks stay above it. `expect` = { criterion, exclusion } as the user saw them. */
export function checkExclusion(md, index, at, expect, { result, note, source, date }) {
  if (!['violated', 'clear'].includes(result)) throw fail(400, 'Say whether the result breaks the exclusion: violated or clear.');
  const x = criterionAt(md, index, expect.criterion).exclusions[at];
  if (!x || x.text !== expect.exclusion) throw changed();
  return insertAfter(md, x.end, `${x.pad}  - ${result.toUpperCase()} (${source}, ${date}): ${oneLine(note, 'What you checked')}`);
}

const MARKS = /[✅❌⏳➖]/gu;

/**
 * Cases whose expected result a person confirmed, as rows of their own table under `head` at the end of "## Test cases", not run yet; the
 * rows that are there stay as they are. `md` null: a new test plan with only these cases. `cases` = [{ name, expected }], `t` = { key, title, planFile }.
 */
export function addCases(md, t, head, cases, date) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 50) throw fail(400, 'Confirm 1 to 50 cases.');
  const rows = cases.map(c => ({ name: oneLine(cellSafe(c?.name), 'A case'), expected: oneLine(cellSafe(c?.expected).replace(MARKS, ''), 'An expected result') }));
  const text = md ?? `# ${t.key} test plan: ${t.title}\n\nPlan: [${t.planFile}](${t.planFile})\n\nResult legend: ✅ pass · ❌ fail · ⏳ not run yet · ➖ n/a\n\n## Test cases\n`;
  const ls = lines(text), there = new Set();
  for (let i = 0, mine = false; i < ls.length; i++) {
    if (/^#+ /.test(ls[i])) mine = ls[i].trim() === head;
    else if (mine && ls[i].trim().startsWith('|')) there.add(splitRow(ls[i])[1]?.trim());
  }
  const names = rows.map(r => r.name), twice = names.filter((n, i) => there.has(n) || names.indexOf(n) !== i);
  if (twice.length) throw fail(409, `Already in the test plan: ${twice.join('; ')}.`);
  let n = Math.max(0, ...ls.map(l => Number(/^\s*\|\s*B(\d+)\s*\|/.exec(l)?.[1] ?? 0)));
  const block = [head, `Expected results confirmed by hand, ${date}.`, '', '| # | Case | Level | Steps | Expected | Result |', '|---|---|---|---|---|---|',
    ...rows.map(r => `| B${++n} | ${r.name} |  |  | ${r.expected} | ⏳ |`)];
  const start = ls.findIndex(l => /^## test cases/i.test(l)), next = ls.findIndex((l, i) => i > start && l.startsWith('## '));
  let end = start < 0 || next < 0 ? ls.length : next;
  while (end && !ls[end - 1].trim()) end--;
  return ls.toSpliced(end, 0, '', ...(start < 0 ? ['## Test cases', ''] : []), ...block).join(eolOf(text));
}

export const addBoundaryCases = (md, t, criterion, cases, date) => addCases(md, t, '### Boundary cases: ' + criterion, cases, date);
export const addExamples = (md, t, cases, date) => addCases(md, t, '### Contract examples', cases, date);
