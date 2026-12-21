export const DECISIONS_DIR = 'docs/decisions';
export const LEARNED_HEADING = '## Learned';
export const LIMITS = { decision: 300, why: 2000, alternatives: 2000 };

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const ENTRY = /^## (\d{4}-\d{2}-\d{2}) · (Learned: )?(.+)$/;

export function decisionEntry({ date, decision, why, alternatives, learned = false, id, owner, revisit, replaces }) {
  const head = `## ${date} · ${learned ? 'Learned: ' : ''}${oneLine(decision)}`;
  if (learned) return head;
  const metadata = Object.entries({ Id: id, Owner: owner, Revisit: revisit, Replaces: replaces })
    .filter(([, value]) => value).map(([key, value]) => '- **' + key + ':** ' + oneLine(value));
  return [head, '', ...metadata, `- **Why:** ${oneLine(why) || '—'}`, `- **Alternatives:** ${oneLine(alternatives) || '—'}`].join('\n');
}

export function addDecision(md, key, entry) {
  const base = md.trim() ? md.trimEnd() : `# ${key} decisions\n\nWritten from Sprint HQ. Newest last.`;
  return `${base}\n\n${decisionEntry(entry)}\n`;
}

export function parseDecisions(md) {
  const out = [];
  for (const line of String(md ?? '').split(/\r?\n/)) {
    const m = ENTRY.exec(line);
    if (m) { out.push({ date: m[1], learned: !!m[2], decision: m[3].trim(), why: '', alternatives: '' }); continue; }
    const last = out.at(-1), f = /^- \*\*(Why|Alternatives|Id|Owner|Revisit|Replaces):\*\* (.*)$/.exec(line);
    if (last && f) last[f[1].toLowerCase()] = f[2] === '—' ? '' : f[2];
  }
  return out;
}

const bullet = text => `- ${oneLine(text)}`;

export function newLearned(claudeMd, texts) {
  const have = new Set(String(claudeMd ?? '').split(/\r?\n/).map(l => l.trim()));
  const seen = new Set();
  return texts.filter(t => { const b = bullet(t); if (have.has(b) || seen.has(b)) return false; seen.add(b); return true; });
}

export function addLearned(claudeMd, texts) {
  const md = String(claudeMd ?? '');
  const lines = newLearned(md, texts).map(bullet);
  if (!lines.length) return md;
  const at = md.split(/\r?\n/).findIndex(l => l.trim() === LEARNED_HEADING);
  if (at < 0) return `${md.trimEnd()}\n\n${LEARNED_HEADING}\n\n${lines.join('\n')}\n`;
  const all = md.split(/\r?\n/);
  let end = all.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  if (end < 0) end = all.length;
  while (end > at + 1 && !all[end - 1].trim()) end--;
  all.splice(end, 0, ...lines);
  return all.join('\n');
}
