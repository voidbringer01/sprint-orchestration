import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitGrep, normPath } from '../git.mjs';
import { keyNum } from '../project.mjs';
import { listSessions } from '../sessions.mjs';
import { sprintSince } from './sessions.mjs';

const LIMIT = 8;
let latest = 0; // one user: a newer search makes the older one stop starting git processes
function snippet(text, needle) {
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return '';
  const start = Math.max(0, at - 35), end = at + needle.length + 55;
  return (start ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}

async function codeHits(repos, query, deadline, live, hits) {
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
        if (match) hits.push({ kind: 'Code', label: snippet(match[3], query.toLowerCase()), hint: `${name}/${match[1]}:${match[2]}`,
          link: `#/sprint/repos/${encodeURIComponent(name)}` });
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

export async function search(query, sprint, notes, claudeOn, budgetMs = 1200) {
  const needle = query.toLowerCase(), deadline = Date.now() + budgetMs, id = ++latest;
  const live = () => id === latest && Date.now() < deadline;
  const tickets = [], plans = [], entries = [], sessions = [], code = [], repos = new Map();
  for (const t of sprint?.tickets ?? []) {
    const link = `#/sprint/t/${keyNum(t.key)}/plan`;
    const label = `${t.key} · ${t.title}`;
    if (tickets.length < LIMIT && [label, t.typeSp, t.status, t.reposText].join(' ').toLowerCase().includes(needle))
      tickets.push({ kind: 'Ticket', label, hint: t.status, link });
    for (const [tab, text] of [['plan', t.md], ['tests', t.testPlan], ['release', t.release]]) {
      if (!text || plans.length >= LIMIT) continue;
      const hit = snippet(text, needle);
      if (hit) plans.push({ kind: 'Plan', label: hit, hint: `${t.key} · ${tab}`, link: `#/sprint/t/${keyNum(t.key)}/${tab}` });
    }
    for (const r of t.plan?.repos ?? []) if (r.path) repos.set(normPath(r.path), r);
  }
  const noteHits = async () => {
    for (const i of await notes()) {
      const hit = snippet(i.text, needle);
      if (hit) entries.push({ kind: 'Note', label: hit, hint: i.list, link: i.href });
      if (entries.length >= LIMIT) break;
    }
  };
  const sessionHits = async () => {
    if (!sprint || !claudeOn) return;
    for (const s of listSessions(sprintSince(sprint), { includeText: true, deadline })) {
      const hit = snippet(s.text, needle);
      if (hit) sessions.push({ kind: 'Session', label: hit, hint: s.title || s.id, link: `#/sprint/sessions/${encodeURIComponent(s.id)}` });
      if (sessions.length >= LIMIT || Date.now() >= deadline) break;
    }
  };
  const pending = Promise.allSettled([noteHits(), codeHits(repos, query, deadline, live, code), sessionHits()]);
  let timer;
  await Promise.race([pending, new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, deadline - Date.now())); })]);
  clearTimeout(timer);
  return { results: [...tickets, ...plans, ...entries, ...sessions, ...code] };
}
