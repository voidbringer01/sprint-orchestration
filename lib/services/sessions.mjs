// Agent sessions as the sprint pages show them: every session since the sprint started, and the ones linked to each
// ticket. Reads the transcripts through lib/sessions.mjs; agentOn(id) is the feature switch of an agent.
import { hookState, listSessions, liveState, sessionKeys, sessionState, sumUsage, usageTotal } from '../sessions.mjs';
import { promptHash } from '../agents/index.mjs';
import { agentIds } from '../../public/shell/features.js';
import { normPath } from '../git.mjs';
import { keyRegex } from '../keys.mjs';
import { fullKey, keyNum } from '../project.mjs';
import { isDone } from '../checks.mjs';

export const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s);

/** key → sessions linked to it, newest activity first. */
export const sprintSince = sprint => (sprint.start ? Date.parse(sprint.start) : Date.now() - 14 * 864e5) - 864e5;
/** First day whose usage counts for the sprint (YYYY-MM-DD). */
export const sprintDay = sprint => sprint.start ?? new Date(sprintSince(sprint) + 864e5).toLocaleDateString('sv-SE');

export const needsYou = s => s.state === 'waiting' || s.state === 'approval';

/** The tool a session waits on: the one its permission prompt names (a subagent's, or one of parallel calls), else the transcript's last open call. */
const pendingTool = s => (liveState(s) === 'approval' && /permission to use ([\w-]+)/i.exec(hookState(s.id)?.message ?? '')?.[1]) || s.pendingTool;

/** Newest build result among a ticket's sessions. */
export const lastBuild = ss => ss.map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;

/** A ticket's agent usage: its sessions' tokens and ≈ $, plus what its finished headless runs cost; level against the budget. */
export function ticketUsage(sessions, runs = [], budgetUsd = 0) {
  const t = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0, usd: 0 };
  for (const s of sessions) for (const k of Object.keys(t)) t[k] += s.tokens?.[k] ?? 0;
  const runsUsd = runs.reduce((a, r) => a + (r.costUsd ?? 0), 0);
  const usd = t.usd + runsUsd;
  const level = budgetUsd > 0 ? (usd > budgetUsd ? 'over' : usd >= 0.8 * budgetUsd ? 'near' : null) : null;
  return { ...t, usd, runsUsd, budgetUsd, level };
}

const rowId = (agent, id) => (agent === 'claude' ? id : `${agent}:${id}`);

/** What HQ knows from starting a session, with what its transcript adds. Claude Code's transcript alone has everything. */
function merged(row, launch) {
  if (!launch || row.agent === 'claude') return row;
  const { state } = launch;
  const better = (state === 'open' && row.state !== 'idle') || (state === 'working' && row.state === 'approval');
  return { ...row, id: launch.id, title: launch.title, startedAt: launch.startedAt, active: launch.active, live: launch.live,
    state: better ? row.state : state, lastAt: [row.lastAt, launch.lastAt].sort().at(-1) };
}

const SCAN_MS = 1000;

export function createSessionViews({ hq, agentOn, launches = () => [] }) {
  let kept = null;
  /** Transcripts and their ticket keys. Listing every transcript folder blocks the server and a page asks once per ticket, so one scan serves them all. */
  function scan(since) {
    const agents = agentIds.filter(agentOn), on = agents.join();
    // A sprint without a start date counts back from now: its `since` moves between two calls.
    if (kept?.on === on && Math.abs(kept.since - since) < SCAN_MS && performance.now() - kept.at < SCAN_MS) return kept.list;
    const list = listSessions(since, { agents }).map(s => ({ transcript: s, keys: sessionKeys(s, hq) }));
    kept = { since, on, list, at: performance.now() };
    return list;
  }
  function rows(since) {
    const byId = new Map(scan(since).map(({ transcript: s, keys }) => [rowId(s.agent, s.id), { transcript: s, keys: new Map(keys) }]));
    // Newest first, so that of two launches with one prompt each finds its own transcript.
    for (const launch of launches(since).sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
      if (launch.agent === 'claude' && !agentOn('claude')) continue;
      const row = transcriptOf(launch, byId) ?? { keys: new Map() };
      row.launch = launch;
      row.keys.set(keyNum(launch.key), launch.why);
      byId.set(row.transcript ? rowId(launch.agent, row.transcript.id) : launch.id, row);
    }
    return [...byId.values()];
  }
  function transcriptOf({ agent, native, cwd, startedAt, promptHash: hash }, byId) {
    if (native) return byId.get(rowId(agent, native));
    if (!hash) return null;
    const same = [...byId.values()].filter(({ transcript: s, launch }) => s && !launch && s.agent === agent && s.startedAt >= startedAt
      && normPath(s.cwd ?? '') === normPath(cwd) && promptHash(s.firstPrompt ?? '') === hash);
    return same.length === 1 ? same[0] : null;
  }
  /** Every session active since the sprint started (linked or not), for the Sessions page. Needs-you first. */
  function allSessions(sprint) {
    const onBoard = new Map(sprint.tickets.map(t => [keyNum(t.key), t]));
    const rank = { approval: 0, waiting: 0, working: 1, idle: 2 };
    return rows(sprintSince(sprint)).map(({ transcript: s, keys: links, launch }) => {
      const keys = [...links].map(([k, why]) => ({ key: fullKey(k), why, onBoard: onBoard.has(k), done: onBoard.has(k) && isDone(onBoard.get(k)) }));
      if (!s) return { ...launch, keys };
      const state = sessionState(s);
      const usage = sumUsage([s.usage], sprintDay(sprint));
      return merged({ agent: s.agent, usage, tokens: usageTotal(usage),
        id: rowId(s.agent, s.id), native: s.id, nativeConfirmed: true, title: s.title, firstPrompt: clip(s.firstPrompt, 300), lastPrompt: clip(s.lastPrompt, 300), lastText: clip(s.lastText, 800),
        cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint, startedAt: s.startedAt, lastAt: s.lastAt,
        state, live: !!liveState(s), pendingTool: pendingTool(s), lastBuild: s.lastBuild, keys,
      }, launch);
    }).sort((a, b) => ((rank[a.state] ?? 2) - (rank[b.state] ?? 2)) || (rank[a.state] === 0 ? a.lastAt.localeCompare(b.lastAt) : b.lastAt.localeCompare(a.lastAt)));
  }

  function sessionsByKey(sprint) {
    const since = sprintSince(sprint);
    const byKey = new Map();
    for (const { transcript: s, keys, launch } of rows(since)) {
      for (const [key, why] of keys) {
        const list = byKey.get(key) ?? [];
        if (!s) {
          list.push(launch);
          byKey.set(key, list);
          continue;
        }
        const state = sessionState(s);
        list.push(merged({
          agent: s.agent, id: rowId(s.agent, s.id), native: s.id, nativeConfirmed: true, why, title: s.title, cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint,
          startedAt: s.startedAt, lastAt: s.lastAt, state, live: !!liveState(s), active: state === 'working', pendingTool: pendingTool(s), lastBuild: s.lastBuild,
          firstPrompt: clip(s.firstPrompt, 400), lastPrompt: clip(s.lastPrompt, 400), lastText: clip(s.lastText, 1200),
          tokens: usageTotal(sumUsage([s.usage], sprintDay(sprint))), models: s.models,
          files: s.files.filter(f => keyRegex(key).test(f) || !normPath(f).startsWith(normPath(hq))).slice(0, 40),
        }, launch));
        byKey.set(key, list);
      }
    }
    for (const list of byKey.values()) list.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    return byKey;
  }

  return { allSessions, sessionsByKey, forget: () => { kept = null; } };
}
