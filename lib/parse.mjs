// Pure markdown parsers for the HQ files. The plan template (templates/ticket-plan.md) is the contract.
import { createHash } from 'node:crypto';

const clean = s => (s ?? '').replace(/`/g, '').trim();

/** All markdown tables in `md` as arrays of row objects keyed by header text. */
export function tables(md) {
  const out = [];
  let block = [];
  for (const line of (md + '\n').split(/\r?\n/)) {
    if (line.trim().startsWith('|')) { block.push(line); continue; }
    if (block.length >= 2) out.push(toRows(block));
    block = [];
  }
  return out;
}

function toRows(block) {
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const head = cells(block[0]);
  return block.slice(2).map(l => Object.fromEntries(cells(l).map((c, i) => [head[i] ?? `col${i}`, c])));
}

/** `## Heading` → body, keyed by lowercased heading. */
export function sections(md) {
  const out = {};
  let key = '_top';
  for (const line of md.split(/\r?\n/)) {
    const m = /^## (.+)/.exec(line);
    if (m) { key = m[1].trim().toLowerCase(); out[key] = ''; continue; }
    out[key] = (out[key] ?? '') + line + '\n';
  }
  return out;
}

const section = (secs, name) => Object.entries(secs).find(([k]) => k.startsWith(name))?.[1] ?? '';
const col = (row, re) => Object.entries(row).find(([k]) => re.test(k))?.[1];
const baseWord = s => /\b(develop-1\.0|develop|master|main)\b/.exec(s ?? '')?.[1] ?? null;

/** Text without its formatting: Markdown marks, list numbers, ticks and spacing. */
export const plainText = text => text.replace(/^[ \t]*(?:#+|[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]*)?/gm, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

/** Goal and Acceptance criteria as a short hash, for which scope an answer was given. Markdown marks, list numbers, ticks, spacing and recorded exclusion checks do not count. */
function scopeOf(secs) {
  const text = plainText(`${section(secs, 'goal')}\n${section(secs, 'acceptance criteria')}`.replace(/<!--[\s\S]*?-->/g, ' ').replace(new RegExp(EXCLUSION_CHECK, 'gm'), ''));
  return createHash('sha256').update(text).digest('hex').slice(0, 8);
}

export const planScope = md => scopeOf(sections(md));

/** With `clarify`, the plan has its `scope` and an answer given for another scope is an open question again. */
export function parsePlan(md, { clarify = false } = {}) {
  const secs = sections(md);
  const scope = clarify ? scopeOf(secs) : undefined;
  const title = /^# ([A-Z][A-Z0-9_]*-L?\d+):?\s*(.*)$/m.exec(md);
  const fields = {};
  for (const m of secs._top.matchAll(/^- \*\*(.+?):\*\*\s*(.*)$/gm)) fields[m[1]] = m[2].trim();

  const repoTable = tables(section(secs, 'repositories'))[0] ?? [];
  const repos = repoTable.map(r => {
    const name = clean(col(r, /^repo/i)).replace(/\s*\(.*\)\s*$/, '');
    const path = clean(col(r, /^path/i));
    const repo = {
      name,
      path: /^[a-z]:\\|^\//i.test(path) ? path : null, // "—" or empty = repo listed as "no change"
      base: baseWord(col(r, /base/i)),
      note: col(r, /what changes/i) ?? Object.values(r).at(-1),
    };
    const files = clean(col(r, /^planned files$/i));
    if (files) repo.plannedFiles = files;
    return repo;
  }).filter(r => r.name);

  return {
    key: title?.[1] ?? null,
    title: title?.[2] ?? '',
    fields,
    status: clean(fields.Status),
    branch: clean(fields.Branch).split(/\s/)[0] || null,
    link: /https?:\/\/\S+/.exec(fields.Ticket ?? fields.Jira ?? fields.Tracker ?? '')?.[0] ?? null,
    repos,
    hasRepoTable: repoTable.length > 0,
    hasQuestionsSection: Object.keys(secs).some(k => k.startsWith('open questions')),
    questions: parseQuestions(section(secs, 'open questions'), scope),
    ...(scope && { scope }),
  };
}

/** "Who to ask: X." | "@First Last" | a short trailing "— Name" (no sentence punctuation). */
function whoOf(text) {
  const m = /who to ask:\s*(.+?)(?:\.\s|\.?\s*$)/i.exec(text)
    ?? /@(\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?)/u.exec(text)
    ?? / [—–] ([^—–.?!:`*]{2,40})$/.exec(text.trim());
  return m?.[1].trim() ?? null;
}

/** The last `ANSWERED (scope <hash>, <date>): …` of a question when it was given for another scope: { asked, answer, date }, else null. */
export function staleAnswer(text, scope) {
  const answers = [...text.matchAll(/\s*\bANSWERED \(scope ([0-9a-f]{8}), ([\d-]+)\):\s*/g)], last = answers.at(-1);
  if (!scope || !last || last[1] === scope) return null;
  return { asked: text.slice(0, answers[0].index), answer: text.slice(last.index + last[0].length), date: last[2] };
}

function withScope(q, scope) {
  const review = staleAnswer(q.text, scope);
  if (!review) return { ...q, scope };
  const asked = review.asked.replace(/[^.?!]$/, '$&.');
  return { text: `${asked} (Answered on ${review.date}: "${review.answer}". The scope changed since: confirm it before use.)`.trim(), open: true, who: whoOf(review.asked), scope, review };
}

export function parseQuestions(body, scope) {
  const qs = [];
  for (const line of body.split(/\r?\n/)) {
    const m = /^- \[( |x|X)\]\s*(.*)$/.exec(line);
    if (m) qs.push({ checked: m[1] !== ' ', text: m[2] });
    else if (qs.length && /^\s+\S/.test(line)) qs.at(-1).text += ' ' + line.trim();
  }
  return qs.map(q => ({
    text: q.text,
    open: !q.checked && !/\bANSWERED:/i.test(q.text),
    who: whoOf(q.text),
  })).map(q => (scope ? withScope(q, scope) : q));
}

const CRITERION = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const EXCLUSION = /^(\s*)(?:[-*+]|\d+[.)])\s+Must exclude:\s*(.+)$/i;
const EXCLUSION_CHECK = /^\s+[-*+]\s+(VIOLATED|CLEAR) \((?:(.+), )?(\d{4}-\d{2}-\d{2})\):\s*(.+)$/;

const NAMED_NUMBER = /https?:\/\/\S+|\b\d{4}-\d{2}-\d{2}\b|\b[a-z][\w.-]*\d[\w.-]*|#\d+|\b\d+(?:\.\d+){2,}|\b(?:http|status|code|error|version|tls|step|section|phase|port|sprint)\s+\d[\d.]*|\b(?:returns?|an?)\s+[45]\d\d\b/gi;
/** An amount a wrong result can meet as well: "86 rows", "one row per order". Dates, keys, versions, HTTP statuses and the like only name something. */
const hasAmount = text => /\d|\b(?:exactly one|one \S+ (?:per|for each|for every))\b/i.test(text.replace(NAMED_NUMBER, ' '));

function criteriaIn(ls, heading, paragraphs) {
  const out = [];
  let criterion = null, exclusion = null, text = null; // text: what a wrapped line continues
  for (let i = ls.findIndex(l => heading.test(l)) + 1; i > 0 && i < ls.length && !ls[i].startsWith('## '); i++) {
    const line = ls[i].replace(/\*\*/g, ''), pad = /^\s*/.exec(line)[0];
    if (!line.trim()) { text = null; continue; }
    if (/^[#|]/.test(line)) { criterion = exclusion = text = null; continue; }
    const must = EXCLUSION.exec(line), check = EXCLUSION_CHECK.exec(line), item = CRITERION.exec(line);
    if (must) {
      if (!criterion) out.push(criterion = { text: '', pad: '', exclusions: [] });
      criterion.exclusions.push(exclusion = text = { text: must[2].trim(), pad, check: null });
    } else if (check && exclusion && pad.length > exclusion.pad.length) {
      exclusion.check = text = { result: check[1].toLowerCase(), source: check[2] ?? null, date: check[3], text: check[4].trim() };
    } else if (item || (paragraphs && !pad && !text)) {
      out.push(criterion = text = { text: line.slice(item?.[0].length).trim(), pad: ' '.repeat(Math.max(2, /^\S+\s/.exec(item?.[0])?.[0].length ?? 0)), exclusions: [] });
      exclusion = null;
    } else if (text && !CRITERION.test(line.trim())) text.text += ' ' + line.trim();
    else {
      text = null;
      if (!pad) criterion = null;
      if (pad.length <= (exclusion?.pad.length ?? 0)) exclusion = null;
    }
    if (criterion) criterion.end = i;
    if (exclusion) exclusion.end = i;
  }
  return out;
}

/**
 * The acceptance criteria of a plan with what each must exclude: the list or paragraphs under "## Acceptance criteria", else the
 * list in "## Goal". An exclusion is a "- Must exclude: …" line under its criterion; its last "- VIOLATED (who, date): …" or
 * "- CLEAR (who, date): …" line is its check, null when nobody checked it. A criterion without text holds exclusions that have none above them.
 * `numeric`: it has an amount, so the page asks for one wrong result that still meets it, until the criterion has an exclusion.
 */
export function parseCriteria(md) {
  const ls = md.replace(/^[ \t]*(?:<!--[^]*?-->|```[^]*?^[ \t]*```)/gm, m => m.replace(/[^\n]/g, ' ')).split(/\r?\n/);
  const own = criteriaIn(ls, /^## acceptance criteria/i, true);
  return (own.length ? own : criteriaIn(ls, /^## goal/i, false)).map(c => ({ ...c, numeric: hasAmount(c.text) }));
}

/**
 * Group questions by who to ask. "Ada Lovelace (reporter)", "Ada / PO" and "Ada" land together.
 * shortcut: only the first person named in "who" counts; split multi-person questions if that matters.
 */
export function groupByPerson(questions) {
  const groups = new Map();
  for (const q of questions) {
    const first = (q.who ?? '').replace(/\(.*?\)/g, '').split(/\s*(?:\/|,|\bor\b|\band\b)\s*/)[0].trim();
    const id = first.split(/\s+/)[0]?.toLowerCase() || '~unassigned';
    const g = groups.get(id) ?? { person: first || 'Unassigned', questions: [] };
    if (first.length > g.person.length && id !== '~unassigned') g.person = first;
    g.questions.push(q);
    groups.set(id, g);
  }
  const last = id => (id === '~unassigned' ? 1 : 0);
  return [...groups.entries()].sort(([a], [b]) => last(a) - last(b) || a.localeCompare(b)).map(([, g]) => g);
}

export function parseSprintReadme(md) {
  const head = /^# (.+)$/m.exec(md)?.[1] ?? '';
  const board = tables(md).find(t => t[0] && 'Ticket' in t[0]) ?? [];
  return {
    title: head,
    tickets: board.map(r => ({
      key: /[A-Z][A-Z0-9_]*-L?\d+/.exec(r.Ticket)?.[0],
      title: r.Title ?? '',
      typeSp: col(r, /type|sp/i) ?? '',
      reposText: r.Repos ?? '',
      status: r.Status ?? '',
      planFile: /\(([^)]+\.md)\)/.exec(r.Plan ?? '')?.[1] ?? null,
    })).filter(t => t.key),
  };
}

/** "# <repo folder>: <title>", the line that starts a repo's part of <KEY>-pr.md. */
function partHead(line, folders) {
  const m = /^# ([^:]+):\s*(.+)$/.exec(line);
  const folder = m && folders.find(f => f.toLowerCase() === clean(m[1]).toLowerCase());
  return folder ? { folder, title: m[2].trim() } : null;
}

/**
 * <KEY>-pr.md as the `pr` preset writes it: "# <repo folder>: <title>" starts a repo's part, up to the next such line.
 * Other "# " lines are text. A file without any such line is one text for every repo, its first heading the title.
 */
export function parsePrText(md, folders) {
  const out = {};
  let body = null;
  const lines = md.split(/\r?\n/);
  for (const line of lines) {
    const head = partHead(line, folders);
    if (head) out[head.folder] = { title: head.title, body: body = [] };
    else body?.push(line);
  }
  if (body) return Object.fromEntries(Object.entries(out).map(([f, p]) => [f, { title: p.title, description: p.body.join('\n').trim() }]));
  const first = lines.findIndex(l => l.trim()), title = /^# (.+)$/.exec(lines[first] ?? '')?.[1].trim() ?? null;
  const description = lines.slice(title ? first + 1 : 0).join('\n').trim();
  return Object.fromEntries(folders.map(f => [f, { title, description }]));
}

/** <KEY>-pr.md with one repo's part replaced or added. One text for every repo becomes a part per repo; `fallback` is the title of a part that had none. */
export function setPrText(md, folders, folder, text, fallback) {
  const write = (f, { title, description }) =>
    `# ${f}: ${title}\n\n${description.split(/\r?\n/).map(l => (partHead(l, folders) ? `#${l}` : l)).join('\n').trim()}`.trim();
  const lines = md.split(/\r?\n/), heads = lines.flatMap((l, at) => (h => (h ? [{ ...h, at }] : []))(partHead(l, folders)));
  let parts;
  if (heads.length) {
    parts = [lines.slice(0, heads[0].at).join('\n').trim(),
      ...heads.map((h, i) => (h.folder === folder ? write(folder, text) : lines.slice(h.at, heads[i + 1]?.at).join('\n').trim()))];
    if (!heads.some(h => h.folder === folder)) parts.push(write(folder, text));
  } else {
    const shared = md.trim() ? parsePrText(md, folders) : {};
    parts = folders.filter(f => f === folder || shared[f]).map(f => write(f, f === folder ? text : { ...shared[f], title: shared[f].title ?? fallback }));
  }
  return (parts.filter(Boolean).join('\n\n') + '\n').replaceAll('\n', md.includes('\r\n') ? '\r\n' : '\n');
}

export const SEVERITIES = ['blocker', 'major', 'minor'];
/** The JSON object in an answer; null when there is none. */
export function jsonIn(text) {
  try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return null; }
}
/** The place an agent names: a path from the root of the repo, and a line or null. */
export const placeOf = ({ file, line }) => ({ file: String(file ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, ''), line: Number.isInteger(line) ? line : null });
/** What a review run answered: { summary, findings }, worst finding first; null when the answer is not the JSON it was asked for. */
export function parseFindings(text) {
  const r = jsonIn(text);
  if (!Array.isArray(r?.findings) || !r.findings.every(f => f && typeof f === 'object' && f.issue)) return null;
  const str = v => String(v ?? '').trim();
  const findings = r.findings.map(f => ({ ...placeOf(f), severity: SEVERITIES.includes(f.severity) ? f.severity : 'minor',
    category: str(f.category), issue: str(f.issue), suggested_fix: str(f.suggested_fix) }));
  return { summary: str(r.summary), findings: findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)) };
}

export function parseReposMd(md) {
  const repos = [];
  for (const t of tables(md)) {
    for (const r of t) {
      const path = /`([^`]+)`/.exec(col(r, /^path/i) ?? '')?.[1];
      if (!path) continue;
      const raw = clean(col(r, /^repo/i));
      const notes = Object.values(r).join(' ');
      repos.push({
        name: raw.replace(/\s*\(.*?\)/g, '').replace(/,.*$/, '').trim(),
        label: raw,
        requiredChecks: (col(r, /^required checks$/i) ?? '').toLowerCase().split(/[,\s]+/).filter(Boolean),
        tasks: Object.fromEntries(['test', 'lint', 'build'].map(id => {
          if (Object.keys(r).some(k => /^col\d+$/.test(k))) return [id, 'invalid table row'];
          const cell = col(r, new RegExp('^' + id + '$', 'i')) ?? '';
          return [id, cell.replace(/^`([^`]*)`$/, '$1').trim()];
        })),
        path,
        base: baseWord(col(r, /^base/i)) ?? /base `?(develop-1\.0|develop|master|main)/.exec(notes)?.[1] ?? null,
      });
    }
  }
  return repos;
}
