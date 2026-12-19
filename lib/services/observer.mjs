// Looks at the newest sprint's sessions, ticket branches (PRs, CI), the tracker and the fetch job, records what changed
// since the last look in the event log, and keeps that look in <dir>/state.json so a restart compares against it.
// The first look ever is a baseline: it records nothing.
import { agentShort } from '../../public/shell/features.js';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { diff } from '../observe.mjs';
import { isDone } from '../checks.mjs';
import { keyNum } from '../project.mjs';
import { clip } from './sessions.mjs';

export function createObserver({ events, dir, sprints, loadSprint, sessionsByKey, ticketRepos, withRemotes, ciState, trackerDrift, fetchJob, after = () => {} }) {
  const file = join(dir, 'state.json');
  let last = null, loaded = false, remoteAt = 0, queue = Promise.resolve(), pending = null;

  const sessionsOf = (open, byKey) => Object.fromEntries(open.flatMap(t => (byKey.get(keyNum(t.key)) ?? []).map(s => [s.id, {
    who: agentShort(s.agent), key: t.key, title: clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 80), state: s.state, pendingTool: s.pendingTool ?? null,
    build: s.lastBuild ? { at: s.lastBuild.at, ok: s.lastBuild.ok } : null,
  }])));

  /** Ticket branches with their CI state and first PR; what a failed request leaves open keeps its last look. */
  async function branchesOf(open, before, fresh) {
    const out = {};
    for (const t of open) {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, false, { fresh });
      repos.forEach((r, i) => {
        if (!r.state.branch) return;
        const name = `${r.name} ${r.state.branch}`, rm = remotes[i], old = before?.[name];
        if (!rm?.status) { if (old) out[name] = old; return; }
        const p = rm.status.prs?.[0], ci = ciState(rm), hostDown = !!rm.status.error;
        const ciDown = !!rm.jenkins?.last?.error || (!!(hostDown || rm.status.buildsError) && !ciState({ jenkins: rm.jenkins }));
        out[name] = { key: t.key, repo: r.name, ci: ciDown ? old?.ci : ci,
          ciUrl: ciDown ? old?.ciUrl : rm.jenkins?.last?.url ?? rm.status.builds?.[0]?.url ?? null,
          pr: hostDown ? old?.pr : p ? { id: p.id, url: p.url, state: p.state, comments: p.comments, changes: p.changesRequested.length, approvals: p.approvals.length } : null };
      });
    }
    return out;
  }

  async function look(remote, fresh) {
    const ns = sprints(), n = ns[0] ?? null;
    const sprint = n ? loadSprint(n) : null;
    const open = sprint?.tickets.filter(t => !isDone(t)) ?? [];
    const same = last?.n === n;
    let branches = same ? last.branches : null, tracker = same ? last.tracker : null, trackerName = last?.trackerName ?? null;
    let trackerCategory = same ? last.trackerCategory ?? null : null;
    if (remote && sprint) {
      branches = await branchesOf(open, branches, fresh);
      const d = await trackerDrift(sprint, { fresh });
      trackerName = d.name;
      if (d.drift) {
        // Keep the last observation during a failed lookup, so recovery can still report a real transition.
        const snapshot = (field, previous) => {
          const next = Object.fromEntries(d.drift.status.map(s => [s.key, s[field]]));
          for (const { key } of d.drift.unavailable ?? []) if (previous && Object.hasOwn(previous, key)) next[key] = previous[key];
          return next;
        };
        tracker = snapshot('tracker', tracker);
        trackerCategory = snapshot('category', trackerCategory);
      } else if (!d.configured) tracker = trackerCategory = null;
    }
    const j = fetchJob();
    return { n, sprints: ns, trackerName, sessions: sprint ? sessionsOf(open, sessionsByKey(sprint)) : {}, branches, tracker, trackerCategory,
      fetch: j?.finishedAt ? { finishedAt: j.finishedAt, total: j.total, failed: j.failed.map(f => f.repo), auto: !!j.auto } : last?.fetch ?? null };
  }

  async function once({ remote, fresh }) {
    if (!loaded) {
      last = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
      loaded = true;
    }
    const now = await look(remote, fresh);
    for (const ev of diff(last, now)) await events.append(ev);
    last = now;
    if (remote) remoteAt = Date.now();
    await mkdir(dir, { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(now));
    await rename(`${file}.tmp`, file);
    after();
  }

  /** One look at a time; calls while one waits join it (a remote or fresh one makes it so). Never throws. */
  function run({ remote = false, fresh = false } = {}) {
    if (pending) { pending.remote ||= remote; pending.fresh ||= fresh; return pending.done; }
    const p = pending = { remote, fresh };
    p.done = queue = queue.then(() => { pending = null; return once(p); }).catch(e => console.warn(`[observer] ${e.message}`));
    return p.done;
  }

  return { run, remoteAt: () => remoteAt };
}
