// The Jobs drawer: what a machine is doing now or finished today. A session that waits for the user is not a job; Today lists it.
import { basename } from 'node:path';
import { agentShort } from '../../public/shell/features.js';
import { keyNum } from '../project.mjs';

const TALK = { standup: '#/sprint/standup', 'sprint-review': '#/sprint/review' };
const firstLine = text => String(text ?? '').split('\n')[0].slice(0, 200);
const sessionsTab = key => `#/sprint/t/${keyNum(key)}/sessions`;

const sameWork = (a, b) => ['key', 'about', 'url', 'comment'].every(k => (a[k] ?? null) === (b[k] ?? null));

export function jobRows({ fetch, runs, sessions, tickets }, now = Date.now()) {
  const onBoard = new Set(tickets.map(t => t.key));
  const rows = runs
    .filter(r => !r.finishedAt || r.ok || !runs.some(x => x.ok && x.startedAt > r.startedAt && sameWork(x, r)))
    .map(r => ({
      id: r.id, type: 'Agent run', label: r.about, state: !r.finishedAt ? 'running' : r.ok ? 'done' : 'failed', at: r.finishedAt ?? r.startedAt,
      detail: [TALK[r.key] ? null : r.key, agentShort(r.agent ?? 'claude'), r.finishedAt && !r.ok && firstLine(r.error)].filter(Boolean).join(' · '),
      href: TALK[r.key] ?? (onBoard.has(r.key) ? sessionsTab(r.key) : '#/agents'),
      ...(!r.finishedAt && { run: { id: r.id, key: r.key, kind: r.kind, about: r.about } }),
    }));
  for (const s of sessions.filter(s => s.state === 'working')) {
    const key = s.keys.find(k => k.onBoard)?.key;
    rows.push({ id: s.id, type: 'Session', label: firstLine(s.title || s.firstPrompt || s.id), state: 'running', at: null,
      detail: [key ?? (basename(s.cwd ?? '') || null), agentShort(s.agent)].filter(Boolean).join(' · '), href: key ? sessionsTab(key) : '#/agents/sessions' });
  }
  if (fetch?.startedAt && now - fetch.startedAt < 3600_000) {
    const state = !fetch.finishedAt ? 'running' : fetch.failed.length ? 'failed' : 'done';
    rows.push({ id: 'fetch', type: 'Git', label: 'Fetch all repos', state, at: new Date(fetch.finishedAt ?? fetch.startedAt).toISOString(),
      detail: state === 'failed' ? `Failed: ${fetch.failed.map(f => f.repo).join(', ')}` : `${fetch.done} of ${fetch.total} repos`, href: '#/sprint/sync' });
  }
  return rows;
}
