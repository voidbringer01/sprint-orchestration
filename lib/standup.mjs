// Standup: what to say per ticket, and the full report as markdown, from data the server gathers (git, plans, sessions).
import { isDone, statusWord } from './checks.mjs';

const DAY = d => d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + d.toLocaleDateString('sv-SE');

/** Start of the previous working day, local time (Monday → Friday). */
export function lastWorkday(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d;
}

/** "ANSWERED (2026-11-30): …" or "ANSWERED (Ada, 2026-11-30): …" on or after `sinceDay` (YYYY-MM-DD). */
export const answeredSince = (q, sinceDay) => {
  const d = [...q.text.matchAll(/ANSWERED \([^)]*?(\d{4}-\d{2}-\d{2})\)/g)].at(-1)?.[1];
  return !q.open && !!d && d >= sinceDay;
};

/** "Q1 — ANSWERED (…): the answer" → "Q1 → the answer" (plans often replace the question with its answer). */
const answerLine = s => {
  const [, before = '', answer = ''] = /^([\s\S]*?)\s*[—–-]*\s*(?:ANSWERED \([^)]*\)[\s\S]*)?ANSWERED \([^)]*\):?\s*([\s\S]*)$/.exec(String(s ?? '').replace(/\*\*|`/g, '')) ?? [];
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
      lines.push(`  - ${t.sessions.length} agent session${t.sessions.length > 1 ? 's' : ''}${waiting ? ` (${waiting} waiting for me)` : ''}`);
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

/** What the lines to say also need: whether a failed CI or an open review was settled since. */
export const TALK_KINDS = [...STANDUP_KINDS, 'ci.passed', 'pr.opened'];

const MOVED = { planned: 'I planned this.', 'in progress': 'I started on this.', pr: 'This is in review now.', blocked: 'This got blocked.', done: 'This is done.' };
const FIELDS = ['status', 'next', 'waiting'];
export const listed = xs => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] ?? '');

function sinceWords(since, now) {
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - since) / 864e5);
  if (days <= 0) return ['Today', 'today'];
  if (days === 1) return ['Yesterday', 'since yesterday'];
  const day = since.toLocaleDateString('en-GB', days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' });
  return [`Since ${day}`, `since ${day}`];
}

/** "DEMO-1 Collect the profile" → "collect the profile"; a name like CustomerFactory keeps its capital. */
const spoken = (subject, key) => subject.replace(new RegExp(`^\\W*${key}\\W*`, 'i'), '').replace(/^[A-Z](?=[a-z]+\b)/, c => c.toLowerCase());

function ticketTalk(t, people, since, sinceText) {
  const from = since.toISOString(), word = statusWord(t.status), moved = t.statusBefore !== t.status;
  const pr = new Map(), ci = new Map();
  for (const e of t.events ?? []) if (e.repo) { if (e.kind.startsWith('ci.')) ci.set(e.repo, e); else pr.set(e.url ?? e.repo, e); }
  const latest = [...pr.values(), ...ci.values()];
  const repos = kind => [...new Set(latest.flatMap(e => (e.kind === kind ? [e.repo] : [])))];
  const news = kind => [...new Set(latest.flatMap(e => (e.kind === kind && e.at >= from ? [e.repo] : [])))];
  const changes = repos('pr.changes'), red = repos('ci.failed'), approved = repos('pr.approved'), badBuild = t.build && !t.build.ok;
  const subjects = t.commits.flatMap(c => c.subjects.map(s => spoken(s, t.key)));

  const say = [
    moved && (MOVED[word] ?? `This is ${t.status} now.`),
    !moved && (subjects.length || t.sessions.length) && 'I kept working on this.',
    subjects.length && `Commits: ${subjects.slice(0, 3).join('; ')}${subjects.length > 3 ? `; and ${subjects.length - 3} more` : ''}.`,
    ...t.answered.slice(0, 2).map(a => `I got an answer: ${answerLine(a)}`),
    news('pr.merged').length && `Merged: ${listed(news('pr.merged'))}.`,
    news('pr.approved').length && `The review is approved for ${listed(news('pr.approved'))}.`,
    news('pr.declined').length && `The PR was declined for ${listed(news('pr.declined'))}.`,
    news('pr.changes').length && `The review asks for changes in ${listed(news('pr.changes'))}.`,
    news('ci.failed').length && `CI failed on ${listed(news('ci.failed'))}.`,
  ].filter(Boolean);
  const active = ['in progress', 'pr', 'blocked'].includes(word);
  if (!say.length && !active) return null;

  const fixes = isDone(t) ? [] : [
    changes.length && `I'll work through the review comments on ${listed(changes)}.`,
    red.length && `I'll fix CI on ${listed(red)}.`,
    badBuild && "I'll fix my local build, the last one failed.",
  ].filter(Boolean);
  const asked = isDone(t) ? [] : people.filter(p => p.open && p.keys.includes(t.key)).map(p => p.person);
  return {
    key: t.key, title: t.title, urgent: fixes.length > 0 || word === 'blocked',
    status: say.join(' ') || `Nothing new ${sinceText}.`,
    next: fixes.join(' ') || (word === 'pr' && approved.length ? `I can merge ${listed(approved)}.` : word === 'in progress' ? "I'll continue with this today." : ''),
    waiting: [
      word === 'blocked' && !moved && 'This is blocked.',
      asked.length && `I need answers from ${listed(asked)}.`,
      word === 'pr' && !latest.some(e => ['pr.changes', 'pr.approved', 'pr.merged'].includes(e.kind)) && 'I need a review.',
    ].filter(Boolean).join(' '),
  };
}

/** The standup ticket by ticket, in sentences: { opening, tickets: [{ key, title, urgent, status, next, waiting }], closing }.
 * Input as standupMarkdown, plus tickets[].events: the TALK_KINDS events, oldest first. */
export function standupTalk({ since, now = new Date(), tickets, people }) {
  const [opening, sinceText] = sinceWords(since, now);
  const told = tickets.map(t => ticketTalk(t, people, since, sinceText)).filter(Boolean).sort((a, b) => b.urgent - a.urgent);
  const news = told.filter(t => !t.status.startsWith('Nothing new')).length;
  const silent = tickets.filter(t => !isDone(t) && !told.some(x => x.key === t.key)).map(t => t.key);
  const others = people.filter(p => p.open).map(p => [p.person, p.keys.filter(k => silent.includes(k))]).filter(([, keys]) => keys.length);
  const free = !others.length && !told.some(t => t.waiting || t.urgent);
  return {
    opening: news ? `${opening} I worked on ${news} ticket${news > 1 ? 's' : ''}.` : `I have nothing new ${sinceText}.`,
    tickets: told,
    closing: [...others.map(([person, keys]) => `I also need answers from ${person} on ${listed(keys)}.`), free && 'Nothing is blocking me.', "That's it from me."].filter(Boolean).join(' '),
  };
}

/** What identifies the facts behind a ticket's lines: an agent's wording counts only while they are the same. */
export const talkFacts = talk => Object.fromEntries(talk.tickets.map(t => [t.key, [...FIELDS.map(f => t[f]), ...(t.goal ? [t.goal] : [])].join('\n')]));

/** What an agent answered to standupPrompt: { KEY: { status, next, waiting } }; null when it is not the JSON it was asked for. */
export function parseTalk(text) {
  let r;
  try { r = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return null; }
  const rows = Array.isArray(r?.tickets) ? r.tickets.filter(t => typeof t?.key === 'string' && typeof t.status === 'string' && t.status.trim()) : [];
  if (!rows.length) return null;
  return Object.fromEntries(rows.map(t => [t.key, Object.fromEntries(FIELDS.map(f => [f, typeof t[f] === 'string' ? t[f].trim().slice(0, 600) : '']))]));
}

/** The talk in an agent's words. It only rewords: a line HQ has no facts for stays empty, and a ticket that changed since keeps HQ's lines. */
export function reworded(talk, { talk: words, facts }) {
  const now = talkFacts(talk), usable = t => words[t.key] && facts?.[t.key] === now[t.key];
  return { ...talk, changed: talk.tickets.filter(t => !usable(t)).map(t => t.key),
    tickets: talk.tickets.map(t => (usable(t) ? { ...t, ...Object.fromEntries(FIELDS.map(f => [f, t[f] && (words[t.key][f] || t[f])])) } : t)) };
}
