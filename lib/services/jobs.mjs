// The Jobs drawer: what a machine is doing now or finished today. A session that waits for the user is not a job; Today lists it.
import { basename } from 'node:path';
import { agentShort } from '../../public/shell/features.js';
import { keyNum } from '../project.mjs';
import { isPrKey } from '../run-rules.mjs';

const TALK = { standup: '#/sprint/standup', 'sprint-review': '#/sprint/review' };
const pageOf = r => (r.kind === 'guide' ? `#/sprint/repos/${encodeURIComponent(r.repo)}`
  : r.kind === 'investigate' ? `#/sprint/findings/${encodeURIComponent(r.key.replace(/^error-/, ''))}` : isPrKey(r.key) ? `#/sprint/prs/${encodeURIComponent(r.repo)}/${r.pr}/changes` : TALK[r.key]);
const firstLine = text => String(text ?? '').split('\n')[0].slice(0, 200);
const ticketTab = (key, tab) => `#/sprint/t/${keyNum(key)}/${tab}`;
const day = at => new Date(at).toLocaleDateString('sv-SE');

const sameWork = (a, b) => ['key', 'about', 'url', 'comment'].every(k => (a[k] ?? null) === (b[k] ?? null));

export function jobRows({ fetch, runs, sessions, tasks, builds, tickets }, now = Date.now()) {
  const onBoard = new Set(tickets.map(t => t.key));
  const rows = runs
    .filter(r => !r.finishedAt || r.ok || !runs.some(x => x.ok && x.startedAt > r.startedAt && sameWork(x, r)))
    .map(r => ({
      id: r.id, key: pageOf(r) ? null : r.key, type: 'Agent run', label: r.about, state: !r.finishedAt ? 'running' : r.ok ? 'done' : 'failed', at: r.finishedAt ?? r.startedAt,
      detail: [agentShort(r.agent ?? 'claude'), r.finishedAt && !r.ok && firstLine(r.error)].filter(Boolean).join(' · '),
      href: pageOf(r) ?? (onBoard.has(r.key) ? ticketTab(r.key, 'sessions') : '#/agents'),
      ...(!r.finishedAt && { run: { id: r.id, key: r.key, kind: r.kind, about: r.about } }),
    }));
  for (const s of sessions.filter(s => s.state === 'working')) {
    const key = s.keys.find(k => k.onBoard)?.key;
    rows.push({ id: s.id, key: key ?? null, type: 'Session', label: firstLine(s.title || s.firstPrompt || s.id), state: 'running', at: null,
      detail: [key ? null : basename(s.cwd ?? ''), agentShort(s.agent)].filter(Boolean).join(' · '), href: key ? ticketTab(key, 'sessions') : '#/agents/sessions' });
  }
  const reposTab = key => (onBoard.has(key) ? ticketTab(key, 'repos') : '#/sprint');
  for (const t of tasks.filter(t => !t.ended || day(t.ended) === day(now))) {
    rows.push({ id: t.id, key: t.key, type: 'Local task', label: `${t.task} · ${t.repo}`, state: !t.ended ? 'running' : t.state === 'passed' ? 'done' : 'failed',
      at: new Date(t.ended ?? t.started).toISOString(), href: reposTab(t.key),
      detail: [t.state === 'running' ? null : t.state, t.code ? `exit ${t.code}` : null, firstLine(t.failure)].filter(Boolean).join(' · '),
      ...(t.state === 'running' && { task: { id: t.id, key: t.key, repo: t.repo, task: t.task } }) });
  }
  for (const b of builds) {
    const state = !b.build || b.build.state === 'RUNNING' ? 'running' : b.failed ? 'failed' : 'done', at = b.endedAt ?? b.build?.at ?? null;
    if (state !== 'running' && day(at) !== day(now)) continue;
    rows.push({ id: b.id, key: b.key ?? null, type: 'CI', label: [b.repo, b.kind, b.build ? `#${b.build.number}` : null].filter(Boolean).join(' '), state, at, href: reposTab(b.key),
      detail: [b.branch, !b.build ? 'queued' : state === 'failed' ? b.build.state.toLowerCase() : null].filter(Boolean).join(' · ') });
  }
  if (fetch?.startedAt && now - fetch.startedAt < 3600_000) {
    const state = !fetch.finishedAt ? 'running' : fetch.failed.length ? 'failed' : 'done';
    rows.push({ id: 'fetch', key: null, type: 'Git', label: 'Fetch all repos', state, at: new Date(fetch.finishedAt ?? fetch.startedAt).toISOString(),
      detail: state === 'failed' ? `Failed: ${fetch.failed.map(f => f.repo).join(', ')}` : `${fetch.done} of ${fetch.total} repos`, href: '#/sprint/sync' });
  }
  return rows;
}
