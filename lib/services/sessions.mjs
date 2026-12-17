// Claude sessions as the sprint pages show them: every session since the sprint started, and the ones linked to each
// ticket. Reads the transcripts through lib/sessions.mjs; claudeOn() is the feature switch.
import { hookState, listSessions, liveState, sessionKeys, sessionState, sumUsage, usageTotal } from '../sessions.mjs';
import { normPath } from '../git.mjs';
import { keyRegex } from '../keys.mjs';
import { fullKey, keyNum } from '../project.mjs';
import { isDone } from '../checks.mjs';

export const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s);

/** key → sessions linked to it, newest activity first. */
export const sprintSince = sprint => (sprint.start ? Date.parse(sprint.start) : Date.now() - 14 * 864e5) - 864e5;
/** First day whose Claude usage counts for the sprint (YYYY-MM-DD). */
export const sprintDay = sprint => sprint.start ?? new Date(sprintSince(sprint) + 864e5).toLocaleDateString('sv-SE');

export const needsYou = s => s.state === 'waiting' || s.state === 'approval';

/** The tool a session waits on: the one its permission prompt names (a subagent's, or one of parallel calls), else the transcript's last open call. */
const pendingTool = s => (liveState(s) === 'approval' && /permission to use ([\w-]+)/i.exec(hookState(s.id)?.message ?? '')?.[1]) || s.pendingTool;

/** Newest build result among a ticket's sessions. */
export const lastBuild = ss => ss.map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;

/** A ticket's Claude usage: its sessions' tokens and ≈ $, plus what its finished headless runs cost; level against the budget. */
export function ticketUsage(sessions, runs = [], budgetUsd = 0) {
  const t = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0, usd: 0 };
  for (const s of sessions) for (const k of Object.keys(t)) t[k] += s.tokens?.[k] ?? 0;
  const runsUsd = runs.reduce((a, r) => a + (r.costUsd ?? 0), 0);
  const usd = t.usd + runsUsd;
  const level = budgetUsd > 0 ? (usd > budgetUsd ? 'over' : usd >= 0.8 * budgetUsd ? 'near' : null) : null;
  return { ...t, usd, runsUsd, budgetUsd, level };
}

export function createSessionViews({ hq, claudeOn, launches = () => [] }) {
  function rows(since) {
    const includeClaude = claudeOn();
    const transcripts = includeClaude ? listSessions(since) : [];
    const byId = new Map(transcripts.map(s => [s.id, { transcript: s, keys: sessionKeys(s, hq) }]));
    for (const launch of launches(since)) {
      if (launch.agent === 'claude' && !includeClaude) continue;
      const row = byId.get(launch.id) ?? { launch, keys: new Map() };
      row.keys.set(keyNum(launch.key), launch.why);
      byId.set(launch.id, row);
    }
    return [...byId.values()];
  }
  /** Every session active since the sprint started (linked or not), for the Sessions page. Needs-you first. */
  function allSessions(sprint) {
    const onBoard = new Map(sprint.tickets.map(t => [keyNum(t.key), t]));
    const rank = { approval: 0, waiting: 0, working: 1, idle: 2 };
    return rows(sprintSince(sprint)).map(({ transcript: s, keys: links, launch }) => {
      const keys = [...links].map(([k, why]) => ({ key: fullKey(k), why, onBoard: onBoard.has(k), done: onBoard.has(k) && isDone(onBoard.get(k)) }));
      if (launch) return { ...launch, keys };
      const state = sessionState(s);
      const usage = sumUsage([s.usage], sprintDay(sprint));
      return { agent: 'claude', usage, tokens: usageTotal(usage),
        id: s.id, title: s.title, firstPrompt: clip(s.firstPrompt, 300), lastPrompt: clip(s.lastPrompt, 300), lastText: clip(s.lastText, 800),
        cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint, startedAt: s.startedAt, lastAt: s.lastAt,
        state, live: !!liveState(s), pendingTool: pendingTool(s), lastBuild: s.lastBuild, keys,
      };
    }).sort((a, b) => ((rank[a.state] ?? 2) - (rank[b.state] ?? 2)) || (rank[a.state] === 0 ? a.lastAt.localeCompare(b.lastAt) : b.lastAt.localeCompare(a.lastAt)));
  }

  function sessionsByKey(sprint) {
    const since = sprintSince(sprint);
    const byKey = new Map();
    for (const { transcript: s, keys, launch } of rows(since)) {
      for (const [key, why] of keys) {
        const list = byKey.get(key) ?? [];
        if (launch) {
          list.push(launch);
          byKey.set(key, list);
          continue;
        }
        const state = sessionState(s);
        list.push({
          agent: 'claude', id: s.id, why, title: s.title, cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint,
          startedAt: s.startedAt, lastAt: s.lastAt, state, live: !!liveState(s), active: state === 'working', pendingTool: pendingTool(s), lastBuild: s.lastBuild,
          firstPrompt: clip(s.firstPrompt, 400), lastPrompt: clip(s.lastPrompt, 400), lastText: clip(s.lastText, 1200),
          tokens: usageTotal(sumUsage([s.usage], sprintDay(sprint))),
          files: s.files.filter(f => keyRegex(key).test(f) || !normPath(f).startsWith(normPath(hq))).slice(0, 40),
        });
        byKey.set(key, list);
      }
    }
    for (const list of byKey.values()) list.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    return byKey;
  }

  return { allSessions, sessionsByKey };
}
