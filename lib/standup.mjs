// Standup report: pure markdown from data the server gathers (git, plans, sessions).

const DAY = d => d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + d.toLocaleDateString('sv-SE');

/** Start of the previous working day, local time (Monday → Friday). */
export function lastWorkday(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d;
}

/** "ANSWERED (2026-11-30): …" or "ANSWERED (Ada, 2026-11-30): …" on or after `sinceDay` (YYYY-MM-DD). */
export const answeredSince = (q, sinceDay) => {
  const d = /ANSWERED \([^)]*?(\d{4}-\d{2}-\d{2})\)/.exec(q.text)?.[1];
  return !q.open && !!d && d >= sinceDay;
};

/** "Q1 — ANSWERED (…): the answer" → "Q1 → the answer" (plans often replace the question with its answer). */
const answerLine = s => {
  const [, before = '', answer = ''] = /^([\s\S]*?)\s*[—–-]*\s*ANSWERED \([^)]*\):?\s*([\s\S]*)$/.exec(String(s ?? '').replace(/\*\*|`/g, '')) ?? [];
  const line = before && answer ? `${before} → ${answer}` : before || answer;
  return line.length > 160 ? line.slice(0, 160).trimEnd() + '…' : line;
};

/** Event log kinds a standup reports, as the log words them (PR outcomes, tracker status, CI going red). */
export const STANDUP_KINDS = ['pr.approved', 'pr.changes', 'pr.merged', 'pr.declined', 'ticket.status', 'ci.failed'];

/**
 * tickets: [{ key, title, status, statusBefore (null = no plan then), commits: [{ repo, subjects: [] }],
 *   answered: [text], sessions: [{ title, state }], build: { ok, at, command } | null, openQuestions, logged: [text] (oldest first) }]
 * people: [{ person, open, keys: [] }] — open questions by who to ask
 */
export function standupMarkdown({ sprint, since, now = new Date(), tickets, people }) {
  const out = [`# Standup — ${sprint} · ${DAY(now)}`, '', `## Since ${DAY(since)}`];
  const quiet = [];
  for (const t of tickets) {
    const lines = [];
    for (const c of t.commits) {
      const shown = c.subjects.slice(0, 5).map(s => `"${s}"`).join(', ');
      lines.push(`  - ${c.repo}: ${c.subjects.length} commit${c.subjects.length > 1 ? 's' : ''} — ${shown}${c.subjects.length > 5 ? `, +${c.subjects.length - 5} more` : ''}`);
    }
    for (const a of t.answered) lines.push(`  - Answered: ${answerLine(a)}`);
    for (const l of new Set(t.logged ?? [])) lines.push(`  - ${l}`);
    if (t.sessions.length) {
      const waiting = t.sessions.filter(s => s.state === 'waiting' || s.state === 'approval').length;
      lines.push(`  - ${t.sessions.length} ${t.sessions.some(s => s.agent && s.agent !== 'claude') ? 'agent' : 'Claude'} session${t.sessions.length > 1 ? 's' : ''}${waiting ? ` (${waiting} waiting for me)` : ''}`);
    }
    if (t.build && t.build.at >= since.toISOString()) lines.push(`  - Last build ${t.build.ok ? 'passed' : '**failed**'}`);
    const moved = t.statusBefore !== t.status;
    if (!lines.length && !moved) { quiet.push(t.key); continue; }
    const status = moved ? (t.statusBefore ? `${t.statusBefore} → **${t.status}**` : `new plan, **${t.status}**`) : t.status;
    out.push(`- **${t.key}** ${t.title} — ${status}`, ...lines);
  }
  if (out.at(-1).startsWith('## ')) out.push('- Nothing moved.');
  if (quiet.length) out.push(`- No movement: ${quiet.join(', ')}`);

  const active = tickets.filter(t => /^(in progress|PR)\b/i.test(t.status ?? ''));
  out.push('', '## Today', ...(active.length ? active.map(t => `- **${t.key}** ${t.title} — ${t.status}`) : ['- Nothing in progress yet.']));

  const blockers = [
    ...tickets.filter(t => /^blocked\b/i.test(t.status ?? '')).map(t => `- **${t.key}** is blocked`),
    ...tickets.filter(t => t.build && !t.build.ok).map(t => `- **${t.key}**: last build failed`),
    ...people.filter(p => p.open).map(p => `- Waiting on **${p.person}**: ${p.open} open question${p.open > 1 ? 's' : ''} (${p.keys.join(', ')})`),
  ];
  out.push('', '## Blockers / waiting on others', ...(blockers.length ? blockers : ['- None.']));
  return out.join('\n') + '\n';
}
