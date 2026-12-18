// Pure markdown parsers for the HQ files. The plan template (templates/ticket-plan.md) is the contract.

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

export function parsePlan(md) {
  const secs = sections(md);
  const title = /^# ([A-Z][A-Z0-9_]*-L?\d+):?\s*(.*)$/m.exec(md);
  const fields = {};
  for (const m of secs._top.matchAll(/^- \*\*(.+?):\*\*\s*(.*)$/gm)) fields[m[1]] = m[2].trim();

  const repoTable = tables(section(secs, 'repositories'))[0] ?? [];
  const repos = repoTable.map(r => {
    const name = clean(col(r, /^repo/i)).replace(/\s*\(.*\)\s*$/, '');
    const path = clean(col(r, /^path/i));
    return {
      name,
      path: /^[a-z]:\\|^\//i.test(path) ? path : null, // "—" or empty = repo listed as "no change"
      base: baseWord(col(r, /base/i)),
      note: col(r, /what changes/i) ?? Object.values(r).at(-1),
    };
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
    questions: parseQuestions(section(secs, 'open questions')),
  };
}

/** "Who to ask: X." | "@First Last" | a short trailing "— Name" (no sentence punctuation). */
function whoOf(text) {
  const m = /who to ask:\s*(.+?)(?:\.\s|\.?\s*$)/i.exec(text)
    ?? /@(\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?)/u.exec(text)
    ?? / [—–] ([^—–.?!:`*]{2,40})$/.exec(text.trim());
  return m?.[1].trim() ?? null;
}

export function parseQuestions(body) {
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
  }));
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

/**
 * <KEY>-pr.md as the `pr` preset writes it: "# <repo folder>: <title>" starts a repo's part, up to the next such line.
 * Other "# " lines are text. A file without any such line is one text for every repo, its first heading the title.
 */
export function parsePrText(md, folders) {
  const out = {};
  let body = null;
  const lines = md.split(/\r?\n/);
  for (const line of lines) {
    const m = /^# ([^:]+):\s*(.+)$/.exec(line);
    const folder = m && folders.find(f => f.toLowerCase() === clean(m[1]).toLowerCase());
    if (folder) out[folder] = { title: m[2].trim(), body: body = [] };
    else body?.push(line);
  }
  if (body) return Object.fromEntries(Object.entries(out).map(([f, p]) => [f, { title: p.title, description: p.body.join('\n').trim() }]));
  const first = lines.findIndex(l => l.trim()), title = /^# (.+)$/.exec(lines[first] ?? '')?.[1].trim() ?? null;
  const description = lines.slice(title ? first + 1 : 0).join('\n').trim();
  return Object.fromEntries(folders.map(f => [f, { title, description }]));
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
