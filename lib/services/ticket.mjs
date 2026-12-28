// The ticket views: the board, one ticket with its repos, checks, cleanup plan and timeline. Plans come parsed from the
// sprint loader; repo state, remote state and sessions from their services; ports as getters.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkTicket, isDone } from '../checks.mjs';
import { fileOverlaps } from '../file-overlaps.mjs';
import { insideRoot } from '../repos.mjs';
import { cleanupPlan, linesOf, logEntries, normPath, pushes } from '../git.mjs';
import { isKanban, keyNum, sprintDir } from '../project.mjs';
import { factsOf } from '../workflow.mjs';
import { RISK_KINDS, STATUS_KINDS, agingLimit, cycleTimes, delivered, flowTimes, risksOf } from '../risk.mjs';
import { deliveredMarkdown, goalOf } from '../review.mjs';
import { ticketResult } from '../results.mjs';
import { agentShort } from '../../public/shell/features.js';
import { clip, lastBuild, needsYou, sprintDay, ticketUsage } from './sessions.mjs';

/** A logged event as a Timeline row, for what nothing else keeps: sessions that waited, headless runs, every local build, tracker status, HQ's own writes. */
export function timelineRow(ev) {
  const base = { at: ev.at, text: ev.text };
  if (ev.repo) base.repo = ev.repo;
  if (ev.url) base.url = ev.url;
  if (/^(session|(claude|agent)\.run)\./.test(ev.kind)) return { ...base, kind: 'session', id: ev.ref };
  if (ev.kind.startsWith('local.build.')) return { ...base, kind: 'build', state: ev.kind.endsWith('passed') ? 'SUCCESS' : 'FAILURE', id: ev.ref };
  if (ev.kind === 'ticket.status' || ev.kind === 'workflow.step') return { ...base, kind: 'status' };
  if (/^(hq|pipeline|release)\./.test(ev.kind)) return { ...base, kind: 'hq' };
  return null;
}

export const BOARD_EVENT_DAYS = 365;

const BUILD_WORD = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
  SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };

/** A repo for the page: without the origin URL, which carries the user name. */
export const publicRepo = ({ scan, state: { origin, ...state }, ...r }) => ({ ...r, state });

const DELIVERED_DAYS = 14;

export function createTicketViews({ writesOn = () => false, hq, root, worktreeRoot, sprints, codeHost, ci, ticketRepos, withRemotes, ciState, sessionsByKey, scanAt, events, runsOf = () => [], ticketBudget = () => 0, workflow = null, pipelineView = () => null }) {
  /** Plan checks + a nudge for plan paths outside the repo root. */
  const checksFor = (t, repos) => [...checkTicket(t, repos), ...(t.plan?.repos ?? [])
    .filter(r => r.planPath && !insideRoot(r.planPath, root()))
    .map(r => ({ level: 'info', code: 'outside-root', repo: r.name,
      text: `Plan lists \`${r.planPath}\` — repos live in \`${root()}\`${r.path !== r.planPath ? ` (using \`${r.path}\`)` : ''}; update the Repositories table.` }))];

  /** A ticket's agent usage this sprint: its sessions and its headless runs from the sprint's first day, as sessions count it. */
  const usageOf = (t, sprint, ss = sessionsByKey(sprint).get(keyNum(t.key)) ?? []) =>
    ticketUsage(ss, runsOf(t.key).filter(r => new Date(r.startedAt).toLocaleDateString('sv-SE') >= sprintDay(sprint)), ticketBudget(t.key));

  /** Per ticket what agent work produced, from sessions, background runs, CI builds and PR activity; computed on each ask, nothing stored. */
  async function results(sprint) {
    const host = codeHost(), build = ci(), byKey = sessionsByKey(sprint), day = sprintDay(sprint);
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t);
      const remotes = build.configured() || host.configured() ? await withRemotes(repos, true) : [];
      const branches = repos.map((r, i) => ({ r, rm: remotes[i] })).filter(x => x.rm);
      // shortcut: only the builds the CI adapter lists (Jenkins: the last 30), so an older first build is not seen; page further if branches get longer.
      const builds = build.configured() ? await Promise.all(branches.filter(x => x.rm.jenkins).map(async ({ rm }) =>
        (await build.jobBuilds(rm.jenkins.job).catch(() => [])).map(b => ({ at: b.at, state: b.state, failed: build.isFailed(b.state) })))) : null;
      const activity = host.configured() ? await Promise.all(branches.flatMap(({ r, rm }) =>
        (rm.status?.prs ?? []).map(p => host.prActivity(host.repoOf(r.state.origin), p.id).catch(() => [])))) : null;
      const runs = runsOf(t.key).filter(r => new Date(r.startedAt).toLocaleDateString('sv-SE') >= day);
      return { key: t.key, title: t.plan?.title || t.title, done: isDone(t), ...ticketResult({ sessions: byKey.get(keyNum(t.key)) ?? [], runs, builds, activity }) };
    }));
    return { since: day, ci: build.configured() ? build.name : null, codeHost: host.configured() ? host.name : null, tickets };
  }

  /** Cleanup plan per ticket repo that has a worktree (merged via git or a PR). */
  async function cleanupItems(t, sprint) {
    const repos = await ticketRepos(t);
    await withRemotes(repos, true); // a merged PR marks the stage merged
    const working = (sessionsByKey(sprint).get(keyNum(t.key)) ?? []).filter(s => s.active || s.state === 'working' || s.state === 'unknown').map(s => normPath(s.cwd ?? ''));
    return repos.map((r, idx) => {
      if (!r.state.worktree) return null;
      const wt = normPath(r.state.worktree);
      const plan = cleanupPlan(r.state, {
        root: existsSync(worktreeRoot()) ? realpathSync.native(worktreeRoot()) : worktreeRoot(), // git reports long paths, not 8.3 names
        mainPath: r.scan.worktreeList?.[0]?.path, exists: existsSync(r.state.worktree),
        busy: working.some(c => c === wt || c.startsWith(wt + '/')),
      });
      return { idx, repo: r.name, path: r.path, ...plan, commands: (plan.steps ?? []).map(s => `git -C "${r.path}" ${s.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`) };
    }).filter(Boolean);
  }

  /** Everything that happened on a ticket, newest first: plan edits, commits, pushes, PR events, CI runs, agent sessions, the event log. */
  async function timeline(t, sprint) {
    const logged = (await events.read({ key: t.key })).map(timelineRow).filter(Boolean);
    const repos = await ticketRepos(t);
    const remotes = await withRemotes(repos, true);
    const host = codeHost(), build = ci();
    const ev = [];
    const add = (at, kind, text, extra = {}) => { if (at) ev.push({ at: new Date(at).toISOString(), kind, text, ...extra }); };
    const hqLog = file => logEntries(hq, ['--follow', '--', file]).catch(() => []);
    for (const c of t.md ? await hqLog(t.planPath) : []) add(c.date, 'plan', c.subject, { ref: c.hash });
    for (const c of t.release ? await hqLog(t.releasePath) : []) add(c.date, 'plan', `Release info: ${c.subject}`, { ref: c.hash });
    await Promise.all(repos.map(async (r, i) => {
      const st = r.state, rm = remotes[i], repo = r.name, ref = host.repoOf(st.origin);
      const [commits, pushed, builds] = await Promise.all([
        st.ref ? logEntries(r.path, [st.ref, ...(st.baseRef ? ['--not', st.baseRef] : [])]).catch(() => []) : [],
        st.hasRemote ? pushes(r.path, st.branch) : [],
        rm?.jenkins ? build.jobBuilds(rm.jenkins.job) : [],
      ]);
      for (const c of commits) add(c.date, 'commit', c.subject, { repo, ref: c.hash });
      for (const p of pushed) add(p.date, 'push', `Pushed ${st.branch}`, { repo, ref: p.hash });
      for (const b of builds) add(b.at, 'jenkins', `${build.name}${b.name ? ` · ${b.name}` : ''} #${b.number} ${BUILD_WORD[b.state] ?? b.state}`, { repo, url: b.url, state: b.state });
      for (const b of (rm?.status?.builds ?? []).filter(x => x.on === 'merge'))
        add(b.at, 'jenkins', `${build.name} ${String(b.name || 'build').split('/').pop()} after merge ${BUILD_WORD[b.state] ?? b.state}`, { repo, url: b.url, state: b.state });
      for (const p of rm?.status?.prs ?? []) {
        add(p.created, 'pr', `PR #${p.id} opened: ${p.title}`, { repo, url: p.url });
        for (const a of ref ? await host.prActivity(ref, p.id).catch(() => []) : []) {
          if (a.what === 'updated' && p.created && Math.abs(Date.parse(a.at) - Date.parse(p.created)) < 60_000) continue; // the opening itself
          add(a.at, a.what === 'merged' || a.what === 'declined' ? 'pr' : 'review', `PR #${p.id} ${a.what}${a.who ? ` by ${a.who}` : ''}`, { repo, url: p.url, detail: a.text });
        }
      }
    }));
    for (const s of sessionsByKey(sprint).get(keyNum(t.key)) ?? []) {
      const name = clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 120);
      add(s.startedAt, 'session', `${agentShort(s.agent)} session started: ${name}`, { id: s.id, tokens: s.tokens.total });
      if (Date.parse(s.lastAt) - Date.parse(s.startedAt) > 5 * 60_000) add(s.lastAt, 'session', `${agentShort(s.agent)} session last active (${s.state}): ${name}`, { id: s.id, detail: clip(s.lastText, 300) });
      if (s.lastBuild?.at && !logged.some(e => e.kind === 'build' && e.id === s.id)) add(s.lastBuild.at, 'build', `Local build ${s.lastBuild.ok ? 'passed' : 'failed'} in ${name}`, { state: s.lastBuild.ok ? 'SUCCESS' : 'FAILURE' });
    }
    return [...ev, ...logged].sort((a, b) => b.at.localeCompare(a.at));
  }

  /** The sprint board: per ticket its repos (stage, PRs, CI), plan checks and sessions. */
  async function boardView(n, sprint) {
    const sessions = sessionsByKey(sprint);
    const now = new Date();
    const since = sprint.start ?? new Date(now.getTime() - BOARD_EVENT_DAYS * 864e5).toISOString();
    const logged = Map.groupBy(await events.read({ since, kinds: RISK_KINDS, limit: 2000 }).catch(() => []), e => e.key);
    const flow = isKanban() ? await flowOf(now) : null;
    const cycles = flow ? cycleTimes(flow) : [];
    const limit = agingLimit(cycles);
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t);
      const ss = sessions.get(keyNum(t.key)) ?? [];
      const remotes = await withRemotes(repos, false);
      const facts = factsOf(t, repos, remotes, ciState, lastBuild(ss));
      const w = workflow?.view({ ...facts, writesOn: writesOn(), clarify: !!t.plan?.scope });
      return {
        key: t.key, title: t.title, typeSp: t.typeSp, status: t.status, planStatus: t.plan?.status ?? null,
        workflow: w && { current: w.current, blocked: w.blocked, steps: w.steps.map(({ id, label, state }) => ({ id, label, state })) },
        hasPlan: !!t.plan, done: isDone(t), release: !!t.release,
        openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
        repos: repos.map((r, i) => ({ name: r.name, planned: r.planned, stage: r.state.stage, dirty: r.state.dirty ?? 0,
          prs: remotes[i]?.status?.prs?.map(p => p.state) ?? [], ci: ciState(remotes[i]),
          review: (p => p?.state === 'OPEN' ? { comments: p.comments, changes: p.changesRequested.length, conflicts: p.conflicts, approvals: p.approvals.length } : null)(remotes[i]?.status?.prs?.[0]) })),
        checks: checksFor(t, repos),
        sessions: { count: ss.length, active: ss.filter(s => s.active).length, waiting: isDone(t) ? 0 : ss.filter(needsYou).length,
          state: ss[0]?.state, lastAt: ss[0]?.lastAt ?? null, title: ss[0]?.title ?? null, build: lastBuild(ss) },
        usage: usageOf(t, sprint, ss),
        risks: risksOf(facts, { now, events: logged.get(t.key), sessionsLastAt: ss[0]?.lastAt, sprintEnd: sprint.end, aging: flow && { started: flow.get(t.key)?.started ?? null, limit } }),
      };
    }));
    const view = { n, sprints: sprints(), title: sprint.title, readme: sprint.readme, tickets, scannedAt: scanAt(), bitbucket: codeHost().configured(), codeHost: codeHost().name };
    view.fileOverlaps = fileOverlaps(sprint.tickets.filter(t => !isDone(t)));
    if (flow) view.cycle = { limit, samples: cycles.length };
    return view;
  }

  /** Status moves of the last year: when each ticket started and was done (the Kanban flow). */
  async function flowOf(now = new Date()) {
    return flowTimes(await events.read({ since: new Date(now.getTime() - BOARD_EVENT_DAYS * 864e5).toISOString(), kinds: STATUS_KINDS, limit: 5000 }).catch(() => []));
  }

  /** The Kanban review: tickets done in the last DELIVERED_DAYS, done by a logged status move or else by their last plan change. */
  async function deliveredView(sprint, now = new Date()) {
    const since = new Date(now.getTime() - DELIVERED_DAYS * 864e5);
    const planChanged = t => (t.md != null && statSync(join(hq, t.planPath), { throwIfNoEntry: false })?.mtime.toISOString()) || null;
    const tickets = delivered(sprint.tickets, await flowOf(now), since.toISOString(), planChanged)
      .map(({ t, days }) => ({ key: t.key, title: t.plan?.title || t.title, goal: goalOf(t), days }));
    return { days: DELIVERED_DAYS, markdown: deliveredMarkdown({ board: sprint.title, since: since.toLocaleDateString('sv-SE'), tickets, now }) };
  }

  /** What the workflow steps of a ticket decide on. */
  async function workflowFacts(t, sprint) {
    const repos = await ticketRepos(t);
    return factsOf(t, repos, await withRemotes(repos, true), ciState, lastBuild(sessionsByKey(sprint).get(keyNum(t.key)) ?? []));
  }

  /** What the pipeline decides on, from what a ticket's page already has. */
  function pipelineFactsOf(repos, remotes, sessions, flow) {
    return {
      steps: flow.steps, busy: sessions.some(s => ['working', 'approval', 'opening'].includes(s.state)),
      repos: repos.map((r, index) => {
        const last = remotes[index]?.jenkins?.last;
        return { index, name: r.name, folder: r.state.worktree, branch: r.state.branch, commit: r.state.localSha, worked: ['commits', 'pushed'].includes(r.state.stage), dirty: !!r.state.dirty,
          hasPr: ['OPEN', 'MERGED'].includes(remotes[index]?.status?.prs?.[0]?.state), failed: last?.url && ci().isFailed(last.state) ? last.url : null };
      }),
    };
  }
  async function pipelineFacts(t, sprint) {
    const repos = await ticketRepos(t), remotes = await withRemotes(repos, true), sessions = sessionsByKey(sprint).get(keyNum(t.key)) ?? [];
    return pipelineFactsOf(repos, remotes, sessions, workflow.view(factsOf(t, repos, remotes, ciState, lastBuild(sessions))));
  }

  /** One ticket: plan, repos with their remote state and CI jobs, checks, sessions and where it stands in the workflow. */
  async function ticketView(n, sprint, t) {
    const repos = await ticketRepos(t);
    const [remotes, lines] = await Promise.all([withRemotes(repos, true), Promise.all(repos.map(r => linesOf(r.scan, r.state)))]);
    const sessions = sessionsByKey(sprint).get(keyNum(t.key)) ?? [];
    const flow = workflow?.view({ ...factsOf(t, repos, remotes, ciState, lastBuild(sessions)), writesOn: writesOn(), clarify: !!t.plan?.scope }) ?? null;
    return {
      n, dir: sprintDir(n), key: t.key, title: t.plan?.title || t.title, readmeStatus: t.status, issueUrl: t.issueUrl, plan: t.plan, criteria: t.criteria, md: t.md, planPath: t.planPath,
      result: t.result, resultPath: t.resultPath, done: isDone(t), release: t.release, releasePath: t.releasePath, testPlan: t.testPlan, testPlanPath: t.testPlanPath,
      repos: repos.map((r, i) => ({ ...publicRepo(r), lines: lines[i], remote: remotes[i], jobs: ci().repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, ''), r.state.origin) })), bitbucket: codeHost().configured(), codeHost: codeHost().name, jenkins: ci().configured(), checks: checksFor(t, repos), sessions, usage: usageOf(t, sprint, sessions), scannedAt: scanAt(),
      workflow: flow, pipeline: flow && pipelineView(t.key, pipelineFactsOf(repos, remotes, sessions, flow)),
      insights: !!codeHost().insights,
    };
  }

  return { checksFor, cleanupItems, timeline, boardView, delivered: deliveredView, ticketView, usageOf, results, workflowFacts, pipelineFacts };
}
