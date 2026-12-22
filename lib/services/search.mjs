import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitGrep, normPath } from '../git.mjs';
import { keyNum } from '../project.mjs';
import { sprintSince } from './sessions.mjs';

const LIMIT = 8;
const literal = query => new RegExp(query.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'iu');

function snippet(text, pattern) {
  const match = pattern.exec(text);
  if (!match) return '';
  const start = Math.max(0, match.index - 35), end = match.index + match[0].length + 55;
  return (start ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}

/** Markdown as it reads, for a snippet that can start or end inside a mark; names like customer_export stay whole. */
const plain = text => text
  .replace(/!?\[([^\][]*)\]\([^)]*(?:\)|$)/g, '$1')
  .replace(/\]\([^)]*(?:\)|$)/g, '')
  .replace(/(^|\s)[-*+] (?=\[[ xX]\] )/g, '$1').replace(/\[[ xX]\] /g, '')
  .replace(/\*\*|`+|\|/g, ' ')
  .replace(/(^|\s)(?:#{1,6}|:?-{3,}:?)(?=[\s…]|$)/g, '$1').replace(/^(…?\s*)[-*+>] /, '$1')
  .replace(/\s+([.,;:!?)])/g, '$1').replace(/\(\s+/g, '(')
  .replace(/\s+/g, ' ').trim();

const readable = (text, pattern) => { const hit = snippet(text, pattern); return plain(hit) || hit; };

async function codeHits(repos, query, pattern, deadline, live, hits) {
  const queue = [...repos.values()];
  async function worker() {
    while (queue.length && hits.length < LIMIT && live()) {
      const { path, name } = queue.shift();
      if (!existsSync(join(path, '.git'))) continue;
      // Output cut off by maxBuffer or the timeout still holds the first matches.
      const output = await gitGrep(path, ['grep', '--no-color', '-n', '-I', '-i', '-F', '--max-count=2', '-e', query, '--'],
        { timeout: Math.max(1, deadline - Date.now()), maxBuffer: 512 << 10 }).catch(e => e.stdout);
      for (const row of output.split('\n')) {
        if (hits.length >= LIMIT) break;
        const match = /^(.+?):(\d+):(.*)$/.exec(row);
        if (match) hits.push({ kind: 'Code', label: snippet(match[3], pattern) || match[3].trim().slice(0, 90), hint: `${name}/${match[1]}:${match[2]}`,
          link: `#/sprint/repos/${encodeURIComponent(name)}` });
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

/** sessionsSince(ms, { includeText, deadline }) → [{ id, title, lastAt, text() }]; notes() → [{ text, list, href }]. */
export function createSearch({ sessionsSince, notes }) {
  let latest = 0; // one user: a newer search makes the older one stop starting git processes

  async function search(query, sprint, budgetMs = 1200) {
    const pattern = literal(query), deadline = Date.now() + budgetMs, id = ++latest;
    const live = () => id === latest && Date.now() < deadline;
    const tickets = [], plans = [], entries = [], sessions = [], code = [], repos = new Map();
    for (const t of sprint?.tickets ?? []) {
      const link = `#/sprint/t/${keyNum(t.key)}/plan`;
      const label = `${t.key} · ${t.title}`;
      if (tickets.length < LIMIT && pattern.test([label, t.typeSp, t.status, t.reposText].join(' ')))
        tickets.push({ kind: 'Ticket', label, hint: t.status, link });
      for (const [tab, text] of [['plan', t.md], ['tests', t.testPlan], ['posttask', t.result], ['release', t.release]]) {
        if (!text || plans.length >= LIMIT) continue;
        const hit = readable(text, pattern);
        if (hit) plans.push({ kind: 'Plan', label: hit, hint: `${t.key} · ${tab}`, link: `#/sprint/t/${keyNum(t.key)}/${tab}` });
      }
      for (const r of t.plan?.repos ?? []) if (r.path) repos.set(normPath(r.path), r);
    }
    const noteHits = async () => {
      for (const i of await notes()) {
        const hit = readable(i.text, pattern);
        if (hit) entries.push({ kind: 'Note', label: hit, hint: i.list, link: i.href });
        if (entries.length >= LIMIT) break;
      }
    };
    const sessionHits = async () => {
      if (!sprint) return;
      const newestFirst = sessionsSince(sprintSince(sprint), { includeText: true, deadline }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      for (const s of newestFirst) {
        const hit = readable(s.text(), pattern);
        if (hit) sessions.push({ kind: 'Session', label: hit, hint: s.title || s.id, link: `#/agents/sessions/${encodeURIComponent(s.id)}` });
        if (sessions.length >= LIMIT || Date.now() >= deadline) break;
      }
    };
    const pending = Promise.allSettled([noteHits(), codeHits(repos, query, pattern, deadline, live, code), sessionHits()]);
    let timer;
    await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now())); })]);
    clearTimeout(timer);
    return { results: [...tickets, ...plans, ...entries, ...sessions, ...code] };
  }

  return { search };
}
