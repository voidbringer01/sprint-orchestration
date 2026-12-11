// Sprint HQ app — read-only. Run: node server.mjs  →  http://127.0.0.1:4777
import http from 'node:http';
import { readFileSync, readdirSync, existsSync, writeFileSync, watch, realpathSync, statSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { join, dirname, relative, basename, resolve, extname, sep } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parsePlan, parseSprintReadme, parseReposMd, groupByPerson, sections } from './lib/parse.mjs';
import { reviewMarkdown } from './lib/review.mjs';
import { scanRepo, repoState, repoDiff, ticketBranches, normPath, clearGitCache, dirtyCount, fileHistory, keyRegex,
  git, fetchAll, worktreePlan, planChanges, commitPlans, commitsSince, filesAt, cleanupPlan, logEntries, pushes } from './lib/git.mjs';
import { lastWorkday, answeredSince, standupMarkdown } from './lib/standup.mjs';
import { STATUSES, setPlanStatus, setReadmeStatus, answerQuestion, flatPrompt } from './lib/edit.mjs';
import { listSessions, warmSessions, sessionKeys, sessionState, sumUsage, usageTotal, ROOT as SESSIONS_ROOT } from './lib/sessions.mjs';
import { checkTicket } from './lib/checks.mjs';
import { knownRepos, resolveRepoPath, insideRoot } from './lib/repos.mjs';
import { bitbucketRepo, branchLinks, branchStatus, bitbucketConfigured, clearBitbucketCache, prComments, bitbucketStats, bitbucketMe, openPrs, prActivity, decidePr, PR_DECISIONS } from './lib/bitbucket.mjs';
import { loadSettings, saveSettings } from './lib/settings.mjs';
import { createSecrets, removeUserEnv } from './lib/secrets.mjs';
import { loadUserEnv } from './lib/userenv.mjs';
import { isOn } from './public/shell/features.js';
import { dispatch as dispatchWorkspace, todayFor } from './lib/ws/index.mjs';
import { configureTracker, tracker, trackerName, trackerConfigured, driftOf, TRACKERS } from './lib/tracker/index.mjs';
import { workspaceDir, projectKey, keyNum, fullKey, applyInstance, branchConfig } from './lib/project.mjs';
import { seedWorkspace } from './lib/setup.mjs';
import { branchJob, lastBuild as jenkinsLastBuild, jenkinsConfigured, clearJenkinsCache, isFailed, buildFailure, failureSummary, jenkinsStats, jenkinsUrl, jobBuilds, setRepoJobs, repoJobsOf, runJob } from './lib/jenkins.mjs';

const APP = dirname(fileURLToPath(import.meta.url));

// Values the bitbucket/jenkins modules read from the Windows user environment at import: the fallback until moved into secrets.bin.
const SERVICE_ENV = ['BITBUCKET_USER', 'BITBUCKET_TOKEN', 'JENKINS_URL', 'JENKINS_USER', 'JENKINS_TOKEN'];
loadUserEnv(SERVICE_ENV);
const ENV_FALLBACK = Object.fromEntries(SERVICE_ENV.map(n => [n, process.env[n] ?? '']));
const secrets = createSecrets({ env: { read: n => ENV_FALLBACK[n] || null, remove: removeUserEnv } });

const HQ = workspaceDir();
let ROOT = HQ, WORKTREE_ROOT = HQ;

/** Instance paths and project key, then the active profile's switches, fields and tokens where the service modules read them. */
async function applyServices(s = loadSettings()) {
  applyInstance(s.instance);
  ROOT = process.env.HQ_REPOS_ROOT ?? s.instance.reposRoot ?? join(HQ, '..');
  WORKTREE_ROOT = process.env.HQ_WORKTREES ?? s.instance.worktreesRoot ?? join(ROOT, '_worktrees');
  setRepoJobs(s.workspaces.jenkins?.repos);
  const stored = await secrets.load().catch(e => { console.warn(`[settings] token file: ${e.message}`); return {}; });
  const ws = s.workspaces, on = id => isOn(s, id);
  const values = {
    BITBUCKET_USER: on('bitbucket') ? ws.bitbucket?.user || ENV_FALLBACK.BITBUCKET_USER : '',
    BITBUCKET_TOKEN: on('bitbucket') ? stored.BITBUCKET_TOKEN || ENV_FALLBACK.BITBUCKET_TOKEN : '',
    JENKINS_URL: ws.jenkins?.url || ENV_FALLBACK.JENKINS_URL,
    JENKINS_USER: on('jenkins') ? ws.jenkins?.user || ENV_FALLBACK.JENKINS_USER : '',
    JENKINS_TOKEN: on('jenkins') ? stored.JENKINS_TOKEN || ENV_FALLBACK.JENKINS_TOKEN : '',
  };
  for (const [k, v] of Object.entries(values)) process.env[k] = v ?? '';
  const t = ws.tracker ?? {};
  configureTracker(on('tracker') ? { type: t.type ?? 'jira', url: t.url, user: t.user, board: t.board, token: stored.TRACKER_TOKEN } : {});
  clearBitbucketCache();
  clearJenkinsCache();
}
const servicesReady = applyServices();
const PORT = Number(process.env.PORT ?? 4777);
const CACHE_MS = 90_000; // open pages repaint every 2 min, so each repaint sees a fresh scan; Rescan forces one

const read = p => readFileSync(p, 'utf8');
const sprints = () => (existsSync(HQ) ? readdirSync(HQ) : []).map(d => /^sprint-(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number).sort((a, b) => b - a);
const num = keyNum;

const sprintCache = new Map(); // n -> parsed sprint; emptied by the plans watcher and before every write
function loadSprint(n) {
  if (!watchStats.plans?.active) return readSprint(n);
  if (!sprintCache.has(n)) sprintCache.set(n, readSprint(n));
  return sprintCache.get(n);
}

function readSprint(n) {
  const dir = join(HQ, `sprint-${n}`);
  const readme = existsSync(join(dir, 'README.md')) ? read(join(dir, 'README.md')) : '';
  const board = parseSprintReadme(readme);
  const tickets = board.tickets.map(t => {
    const file = join(dir, t.planFile ?? `${t.key}.md`);
    const md = existsSync(file) ? read(file) : null;
    const plan = md ? parsePlan(md) : null;
    // Plan paths outside the root (e.g. from before the root moved) point at the same repo under the root.
    if (plan) plan.repos = plan.repos.map(r => ({ ...r, planPath: r.path, path: resolveRepoPath(r.path, ROOT) }));
    const releaseFile = join(dir, `${t.key}-release.md`), testFile = join(dir, `${t.key}-test-plan.md`);
    return { ...t, md, planPath: relative(HQ, file).replace(/\\/g, '/'), plan,
      releasePath: relative(HQ, releaseFile).replace(/\\/g, '/'), release: existsSync(releaseFile) ? read(releaseFile) : null,
      testPlanPath: relative(HQ, testFile).replace(/\\/g, '/'), testPlan: existsSync(testFile) ? read(testFile) : null };
  });
  const start = /\d{4}-\d{2}-\d{2}/.exec(board.title)?.[0];
  return { n, readme, title: board.title, tickets, start };
}

// --- repo scans, cached ---------------------------------------------------
/** REPOS.md rows resolved into ROOT, plus repos found in ROOT that REPOS.md does not list. */
const repoList = () => knownRepos(parseReposMd(existsSync(join(HQ, 'REPOS.md')) ? read(join(HQ, 'REPOS.md')) : ''), ROOT, HQ);

/** Plan checks + a nudge for plan paths outside the repo root. */
const checksFor = (t, repos) => [...checkTicket(t, repos), ...(t.plan?.repos ?? [])
  .filter(r => r.planPath && !insideRoot(r.planPath, ROOT))
  .map(r => ({ level: 'info', code: 'outside-root', repo: r.name,
    text: `Plan lists \`${r.planPath}\` — repos live in \`${ROOT}\`${r.path !== r.planPath ? ` (using \`${r.path}\`)` : ''}; update the Repositories table.` }))];
let scanCache = { at: 0, map: null, dirty: new Map() };

let rescanning = null;
/** Stale scans keep answering while fresh ones run; open pages repaint when they land ('git' event). */
function rescanInBackground() {
  const prev = scanCache, next = { at: Date.now(), map: new Map(), dirty: new Map() };
  clearGitCache(); // before the states below are worked out, so they see the new first-parent history
  for (const [k, { repo }] of prev.map) next.map.set(k, { repo, scan: scanRepo(repo.path, repo.base) });
  // Work out the ticket states the old scan had before swapping, so the repaint after it doesn't start dozens of git processes.
  const warm = async (k, { scan }) => {
    const [fresh, old] = await Promise.all([scan, prev.map.get(k).scan]);
    await Promise.all([...(old.states?.keys() ?? [])].map(id => {
      const [key, branch] = id.split('|');
      return repoState(fresh, key, branch || undefined).catch(() => null);
    }));
  };
  rescanning = Promise.all([...next.map].map(([k, e]) => warm(k, e)))
    .then(() => { if (scanCache === prev) { scanCache = next; changed('git', 0); } })
    .finally(() => { rescanning = null; });
}

async function scans(extraRepos = []) {
  if (!scanCache.map) {
    clearGitCache();
    scanCache = { at: Date.now(), map: new Map(), dirty: new Map() };
  } else if (Date.now() - scanCache.at > CACHE_MS && !rescanning) rescanInBackground();
  const known = repoList();
  for (const r of [...known, ...extraRepos.filter(r => r.path)]) {
    const k = normPath(r.path);
    if (!scanCache.map.has(k)) scanCache.map.set(k, { repo: r, scan: scanRepo(r.path, r.base) });
  }
  return { known, map: scanCache.map };
}

const dirty = path => {
  const k = normPath(path);
  if (!scanCache.dirty.has(k)) scanCache.dirty.set(k, dirtyCount(path));
  return scanCache.dirty.get(k);
};

/** Plan repos (with path) + any known repo that has a <PROJECT>-<key> branch but is not in the plan. */
async function ticketRepos(ticket) {
  const key = num(ticket.key);
  const planRepos = (ticket.plan?.repos ?? []).filter(r => r.path);
  const { map } = await scans(planRepos);
  const out = [];
  const seen = new Set(); // git common dirs (unreadable repos fall back to their path)
  const id = (k, s) => s.commonDir ?? k;
  for (const r of planRepos) {
    const k = normPath(r.path);
    const s = await map.get(k).scan;
    if (seen.has(id(k, s))) continue;
    seen.add(id(k, s));
    out.push({ name: r.name, path: r.path, note: r.note, planned: true, scan: s });
  }
  for (const [k, { repo, scan }] of map) {
    const s = await scan;
    if (seen.has(id(k, s)) || !ticketBranches(s, key).length) continue;
    seen.add(id(k, s));
    out.push({ name: repo.label, path: repo.path, planned: false, scan: s });
  }
  return Promise.all(out.map(async r => ({ ...r, state: await repoState(r.scan, key, ticket.plan?.branch) })));
}

const publicRepo = ({ scan, state: { origin, ...state }, ...r }) => ({ ...r, state }); // origin URL carries the user name

/**
 * Bitbucket links for a pushed ticket branch; with a token also its PRs and Jenkins/CI build statuses.
 * withMerged=false skips the API for merged branches (the board: saves calls, the ticket view has them).
 */
async function remoteOf(st, withMerged = true, folder = null) {
  const bb = bitbucketRepo(st.origin);
  if (!bb || !st.branch || !st.hasRemote) return null;
  const ask = withMerged || st.stage !== 'merged';
  const job = branchJob(folder ?? bb.repo, st.branch);
  const [status, last] = await Promise.all([ask ? branchStatus(bb, st.branch, st.remoteSha) : null, job && ask ? jenkinsLastBuild(job) : null]);
  return { links: branchLinks(bb, st.branch), status, jenkins: job ? { job, last } : null };
}

/** One CI state per repo, in Bitbucket's words: the branch's own Jenkins build first, else what Bitbucket has. */
const J2B = { SUCCESS: 'SUCCESSFUL', FAILURE: 'FAILED', UNSTABLE: 'FAILED', ABORTED: 'STOPPED', RUNNING: 'INPROGRESS' };
const ciState = rm => J2B[rm?.jenkins?.last?.state] ?? rm?.status?.builds?.[0]?.state ?? null;

/** Remote status per repo; a merged PR also marks the stage merged (squash merges hide that from git). */
async function withRemotes(repos, withMerged) {
  const remotes = await Promise.all(repos.map(r => remoteOf(r.state, withMerged, basename(r.path))));
  remotes.forEach((rm, i) => {
    if (rm?.status?.prs?.[0]?.state === 'MERGED' && repos[i].state.stage !== 'merged') Object.assign(repos[i].state, { stage: 'merged', mergedBy: 'pr' });
  });
  return remotes;
}

/** Cleanup plan per ticket repo that has a worktree (merged via git or a Bitbucket PR). */
async function cleanupItems(t, sprint) {
  const repos = await ticketRepos(t);
  await withRemotes(repos, true); // a merged PR marks the stage merged
  const working = (sessionsByKey(sprint).get(num(t.key)) ?? []).filter(s => s.state === 'working').map(s => normPath(s.cwd ?? ''));
  return repos.map((r, idx) => {
    if (!r.state.worktree) return null;
    const wt = normPath(r.state.worktree);
    const plan = cleanupPlan(r.state, {
      root: existsSync(WORKTREE_ROOT) ? realpathSync.native(WORKTREE_ROOT) : WORKTREE_ROOT, // git reports long paths, not 8.3 names
      mainPath: r.scan.worktreeList?.[0]?.path, exists: existsSync(r.state.worktree),
      busy: working.some(c => c === wt || c.startsWith(wt + '/')),
    });
    return { idx, repo: r.name, path: r.path, ...plan, commands: (plan.steps ?? []).map(s => `git -C "${r.path}" ${s.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`) };
  }).filter(Boolean);
}

/** Prompt text with the unresolved review comments of each repo's open PR (capped to fit the prompt). */
async function openPrComments(repos) {
  const out = await Promise.all(repos.map(async r => {
    const rm = await remoteOf(r.state, true, basename(r.path));
    const pr = rm?.status?.prs?.[0];
    const bb = bitbucketRepo(r.state.origin);
    if (!pr || pr.state !== 'OPEN' || !pr.comments || !bb) return null;
    const cs = await prComments(bb, pr.id).catch(() => []);
    if (!cs?.length) return null;
    const lines = cs.map(c => `${c.path ? `[${c.path}${c.line ? `:${c.line}` : ''}] ` : ''}${c.reply ? '(reply) ' : ''}${c.author}: ${c.text.replace(/\s+/g, ' ').slice(0, 400)}`);
    return `${r.name} PR #${pr.id} (${pr.url}), ${cs.length} open comment${cs.length > 1 ? 's' : ''}: ${lines.join(' || ')}`.slice(0, 2500);
  }));
  return out.filter(Boolean);
}

/** One prompt line per repo whose branch build fails on Jenkins (stage, tests, log errors). */
async function jenkinsFailures(repos) {
  const out = await Promise.all(repos.map(async r => {
    const last = (await remoteOf(r.state, true, basename(r.path)))?.jenkins?.last;
    if (!last?.url || !isFailed(last.state)) return null;
    return failureSummary(r.name, last, await buildFailure(last.url).catch(() => null));
  }));
  return out.filter(Boolean);
}

/** "done" in the plan or on the README board: off the attention list. */
const isDone = t => /^done\b/i.test(t.plan?.status ?? '') || /^done\b/i.test(t.status ?? '');

// --- sessions ---------------------------------------------------------------
const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '…' : s);

/** key → sessions linked to it, newest activity first. */
const sprintSince = sprint => (sprint.start ? Date.parse(sprint.start) : Date.now() - 14 * 864e5) - 864e5;
/** First day whose Claude usage counts for the sprint (YYYY-MM-DD). */
const sprintDay = sprint => sprint.start ?? new Date(sprintSince(sprint) + 864e5).toLocaleDateString('sv-SE');

/** Every session active since the sprint started (linked or not), for the Sessions page. Needs-you first. */
const claudeOn = () => isOn(loadSettings(), 'claude');

function allSessions(sprint) {
  if (!claudeOn()) return [];
  const onBoard = new Map(sprint.tickets.map(t => [num(t.key), t]));
  const rank = { approval: 0, waiting: 0, working: 1, idle: 2 };
  return listSessions(sprintSince(sprint)).map(s => {
    const state = sessionState(s);
    const keys = [...sessionKeys(s, HQ)].map(([k, why]) => ({ key: fullKey(k), why, onBoard: onBoard.has(k), done: onBoard.has(k) && isDone(onBoard.get(k)) }));
    const usage = sumUsage([s.usage], sprintDay(sprint));
    return { usage, tokens: usageTotal(usage),
      id: s.id, title: s.title, firstPrompt: clip(s.firstPrompt, 300), lastPrompt: clip(s.lastPrompt, 300), lastText: clip(s.lastText, 800),
      cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint, startedAt: s.startedAt, lastAt: s.lastAt,
      state, pendingTool: s.pendingTool, lastBuild: s.lastBuild, keys,
    };
  }).sort((a, b) => (rank[a.state] - rank[b.state]) || (rank[a.state] === 0 ? a.lastAt.localeCompare(b.lastAt) : b.lastAt.localeCompare(a.lastAt)));
}

function sessionsByKey(sprint) {
  const since = sprintSince(sprint);
  const byKey = new Map();
  if (!claudeOn()) return byKey;
  for (const s of listSessions(since)) {
    for (const [key, why] of sessionKeys(s, HQ)) {
      const list = byKey.get(key) ?? [];
      const state = sessionState(s);
      list.push({
        id: s.id, why, title: s.title, cwd: s.cwd, gitBranch: s.gitBranch, entrypoint: s.entrypoint,
        startedAt: s.startedAt, lastAt: s.lastAt, state, active: state === 'working', pendingTool: s.pendingTool, lastBuild: s.lastBuild,
        firstPrompt: clip(s.firstPrompt, 400), lastPrompt: clip(s.lastPrompt, 400), lastText: clip(s.lastText, 1200),
        tokens: usageTotal(sumUsage([s.usage], sprintDay(sprint))),
        files: s.files.filter(f => keyRegex(key).test(f) || !normPath(f).startsWith(normPath(HQ))).slice(0, 40),
      });
      byKey.set(key, list);
    }
  }
  for (const list of byKey.values()) list.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return byKey;
}

const needsYou = s => s.state === 'waiting' || s.state === 'approval';

/** Newest build result among a ticket's sessions. */
const lastBuild = ss => ss.map(s => s.lastBuild).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;

// --- API -----------------------------------------------------------------
async function api(path, q) {
  if (path === '/api/sprints') return sprints();

  // Sync page: what keeps the app current, and when each part last ran.
  if (path === '/api/sync') {
    const [plans, last] = await Promise.all([planChanges(HQ).catch(() => []), git(HQ, ['log', '-1', '--format=%h%x09%s%x09%aI']).catch(() => '')]);
    const [hash, subject, date] = last.trim().split('\t');
    return {
      fetch: { ...fetchJob, every: fetchEvery(), repos: repoList().length },
      scan: { at: scanCache.at || null, cacheSeconds: CACHE_MS / 1000, repos: scanCache.map?.size ?? 0 },
      bitbucket: { configured: bitbucketConfigured(), ...bitbucketStats },
      jenkins: { configured: jenkinsConfigured(), url: jenkinsUrl(), ...jenkinsStats },
      live: { watchers: watchStats, events: eventStats, pages: listeners.size },
      plans: { changed: plans.map(f => f.file), lastCommit: hash ? { hash, subject, date } : null },
    };
  }
  if (path === '/api/newsprint') return { cli: await which(CLAUDE), hq: HQ, tracker: trackerName(), trackerSprints: await trackerSprints(), ...sprintPlan(Object.fromEntries(q)) };
  if (path === '/api/job') return { ...fetchJob, every: fetchEvery(), scanEvery: CACHE_MS / 60_000 };
  if (path === '/api/hq') {
    const files = await planChanges(HQ);
    const keys = [...new Set(files.flatMap(f => f.file.match(new RegExp(`${projectKey()}-\\d+`, 'g')) ?? []))];
    const sprintsTouched = [...new Set(files.flatMap(f => f.file.match(/sprint-\d+/g) ?? []))];
    const message = files.length
      ? `Update ${sprintsTouched.join(', ') || 'HQ'} plans${keys.length ? `: ${keys.join(', ')}` : ''}` : '';
    return { files, message };
  }

  const n = Number(q.get('sprint')) || sprints()[0];
  if (!n && path === '/api/palette') return { n: null, title: '', tickets: [], questions: [], repos: repoList().map(r => r.label) };
  if (!n) return path === '/api/sprint' ? { noSprint: true, hq: HQ } : { error: 'no sprint-<N> folder in ' + HQ };
  const sprint = loadSprint(n);

  if (path === '/api/sprint') {
    const sessions = sessionsByKey(sprint);
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t);
      const ss = sessions.get(num(t.key)) ?? [];
      const remotes = await withRemotes(repos, false);
      return {
        key: t.key, title: t.title, typeSp: t.typeSp, status: t.status, planStatus: t.plan?.status ?? null,
        hasPlan: !!t.plan, done: isDone(t), release: !!t.release,
        openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
        repos: repos.map((r, i) => ({ name: r.name, planned: r.planned, stage: r.state.stage, dirty: r.state.dirty ?? 0,
          prs: remotes[i]?.status?.prs?.map(p => p.state) ?? [], ci: ciState(remotes[i]),
          review: (p => p?.state === 'OPEN' ? { comments: p.comments, changes: p.changesRequested.length, conflicts: p.conflicts, approvals: p.approvals.length } : null)(remotes[i]?.status?.prs?.[0]) })),
        checks: checksFor(t, repos),
        sessions: { count: ss.length, active: ss.filter(s => s.active).length, waiting: isDone(t) ? 0 : ss.filter(needsYou).length,
          lastAt: ss[0]?.lastAt ?? null, title: ss[0]?.title ?? null, build: lastBuild(ss) },
      };
    }));
    return { n, sprints: sprints(), title: sprint.title, readme: sprint.readme, tickets, scannedAt: scanCache.at, bitbucket: bitbucketConfigured() };
  }

  if (path === '/api/questions')
    return groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((qq, index) => ({ key: t.key, title: t.plan.title || t.title, index, ...qq }))));


  // Small, polled every ~20 s: drives the header badge and notifications.
  if (path === '/api/attention') {
    const byKey = sessionsByKey(sprint);
    return sprint.tickets.filter(t => !isDone(t)).flatMap(t => (byKey.get(num(t.key)) ?? []).map(s => ({
      key: t.key, id: s.id, title: clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 80), state: s.state,
      pendingTool: s.pendingTool, lastBuild: s.lastBuild, lastAt: s.lastAt,
    })));
  }

  if (path === '/api/standup') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('since') ?? '') ? q.get('since') : lastWorkday().toLocaleDateString('sv-SE');
    const since = new Date(`${day}T00:00:00`); // local midnight
    const iso = since.toISOString();
    const byKey = sessionsByKey(sprint);
    const withPlan = sprint.tickets.filter(t => t.md);
    const plansThen = new Map((await filesAt(HQ, withPlan.map(t => t.planPath), iso)).map((md, i) => [withPlan[i], md]));
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t), before = plansThen.get(t) ?? null;
      // A branch whose tip is older than the day has nothing since: no git process for it.
      const commits = (await Promise.all(repos.filter(r => r.state.ref && !(Date.parse(r.state.lastCommit?.date) < since)).map(async r =>
        ({ repo: r.name, subjects: await commitsSince(r.path, r.state.ref, r.state.baseRef, iso).catch(() => []) }))))
        .filter(c => c.subjects.length);
      const ss = (byKey.get(num(t.key)) ?? []).filter(s => s.lastAt >= iso);
      return {
        key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status,
        statusBefore: before == null ? null : parsePlan(before).status,
        commits, answered: (t.plan?.questions ?? []).filter(x => answeredSince(x, day)).map(x => x.text),
        sessions: ss.map(s => ({ title: s.title, state: s.state })), build: lastBuild(ss),
      };
    }));
    const people = groupByPerson(sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map(x => ({ ...x, key: t.key }))))
      .filter(g => g.person !== 'Unassigned' && /^\p{Lu}/u.test(g.person))
      .map(g => { const open = g.questions.filter(x => x.open); return { person: g.person, open: open.length, keys: [...new Set(open.map(x => x.key))] }; });
    return { since: day, markdown: standupMarkdown({ sprint: sprint.title.split(/\s+—\s+/)[0], since, tickets, people }) };
  }

  if (path === '/api/sessions') return { sessions: allSessions(sprint), since: new Date(sprintSince(sprint)).toISOString() };

  // Claude usage of the sprint, per day, ticket and session (tokens from the transcripts, subagents included).
  if (path === '/api/usage') {
    const sessions = allSessions(sprint).filter(s => s.tokens.total);
    const of = list => sumUsage(list.map(s => s.usage));
    return {
      since: sprintDay(sprint), usage: of(sessions),
      tickets: sprint.tickets.map(t => {
        const list = sessions.filter(s => s.keys.some(k => k.key === t.key));
        return { key: t.key, title: t.plan?.title || t.title, done: isDone(t), sessions: list.length, usage: of(list) };
      }),
      other: (list => ({ sessions: list.length, usage: of(list) }))(sessions.filter(s => !s.keys.some(k => k.onBoard))),
      sessions: sessions.map(s => ({ id: s.id, title: s.title, firstPrompt: s.firstPrompt, keys: s.keys, cwd: s.cwd, lastAt: s.lastAt, state: s.state, usage: s.usage })),
    };
  }

  if (path === '/api/addticket') return { cli: await which(CLAUDE), hq: HQ, tracker: trackerName(), ...addTicketPlan(sprint, Object.fromEntries(q)) };

  if (path === '/api/prs') return prList(sprint);
  if (path === '/api/prs/review') {
    const name = reviewName(q.get('repo'), q.get('id'));
    const review = loadReview(name);
    if (!review) return { error: `No review of ${name} yet.` };
    return { meta: { ...readJsonOr(join(REVIEWS, `${name}.meta.json`)), reviewedAt: review.reviewedAt }, review, job: reviewJobs.get(name) ?? null };
  }

  // Ctrl+K palette: everything you can jump to, without touching git.
  if (path === '/api/palette') return {
    n, title: sprint.title,
    tickets: sprint.tickets.map(t => ({ key: t.key, title: t.plan?.title || t.title, status: t.plan?.status ?? t.status })),
    questions: sprint.tickets.flatMap(t => (t.plan?.questions ?? []).map((x, index) => ({ key: t.key, index, open: x.open, text: x.text.slice(0, 160), who: x.who }))).filter(x => x.open),
    repos: repoList().map(r => r.label),
  };

  if (path === '/api/review') {
    const JW = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
      SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };
    const tickets = await Promise.all(sprint.tickets.map(async t => {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, true);
      return {
        key: t.key, title: t.plan?.title || t.title, typeSp: t.typeSp, status: t.plan?.status ?? t.status,
        goal: (sections(t.md ?? '').goal ?? '').trim().split(/\r?\n\s*\r?\n/)[0] ?? '',
        openQuestions: t.plan?.questions.filter(x => x.open).length ?? 0,
        repos: await Promise.all(repos.map(async (r, i) => {
          const rm = remotes[i], p = rm?.status?.prs?.[0], last = rm?.jenkins?.last, b = rm?.status?.builds?.[0];
          const ci = last?.number ? { label: `#${last.number}`, state: JW[last.state] ?? last.state, url: last.url }
            : b ? { label: `${String(b.name || 'build').split('/').pop()}${b.on === 'merge' ? ' (after merge)' : ''}`, state: JW[b.state] ?? b.state, url: b.url } : null;
          return {
            name: r.name, stage: r.state.stage, ci,
            pr: p ? { id: p.id, title: p.title, state: p.state, url: p.url } : null,
            commits: r.state.ref ? await commitsSince(r.path, r.state.ref, r.state.baseRef, '1970-01-02T00:00:00Z').catch(() => []) : [],
          };
        })),
      };
    }));
    const [name, dates] = sprint.title.split(/\s+—\s+/);
    return { markdown: reviewMarkdown({ sprint: name, dates, tickets }) };
  }

  // PR review state of open tickets, polled for notifications (Bitbucket answers come from the 5-min cache).
  if (path === '/api/prwatch') {
    const out = [];
    for (const t of sprint.tickets.filter(x => !isDone(x))) {
      const repos = await ticketRepos(t);
      const remotes = await withRemotes(repos, false);
      remotes.forEach((rm, i) => {
        const p = rm?.status?.prs?.[0];
        if (p) out.push({ key: t.key, repo: repos[i].name, id: p.id, url: p.url, state: p.state, comments: p.comments,
          changesRequested: p.changesRequested.length, approvals: p.approvals.length });
      });
    }
    return out;
  }


  if (path === '/api/repos') {
    const { known, map } = await scans(sprint.tickets.flatMap(t => t.plan?.repos ?? []));
    const sprintKeys = sprint.tickets.map(t => num(t.key));
    const planned = new Map(); // normPath -> [ticket keys]
    for (const t of sprint.tickets) for (const r of t.plan?.repos ?? []) if (r.path) {
      const k = normPath(r.path);
      planned.set(k, [...(planned.get(k) ?? []), t.key]);
    }
    const seen = new Set();
    const rows = [];
    for (const r of known) {
      const s = await map.get(normPath(r.path)).scan;
      if (s.commonDir && seen.has(s.commonDir)) continue; // 2nd clone that is a worktree of an earlier row
      if (s.commonDir) seen.add(s.commonDir);
      const tickets = new Set(planned.get(normPath(r.path)) ?? []);
      for (const k of sprintKeys) if (ticketBranches(s, k).length) tickets.add(fullKey(k));
      const [main, ...wts] = s.worktreeList ?? [];
      rows.push({
        name: r.label, path: r.path, listed: !r.discovered, error: s.error ?? null, baseRef: s.baseRef ?? null,
        head: main ? (main.branch ?? 'detached') : null,
        mainDirty: main ? await dirty(main.path) : null,
        tickets: [...tickets],
        worktrees: await Promise.all(wts.map(async w => {
          const key = new RegExp(`${projectKey()}-(\\d+)`, 'i').exec(`${w.branch ?? ''} ${w.path}`)?.[1] ?? null;
          // Detached worktrees are agent scratch copies (Codex, Claude); skipping their status saves seconds.
          return { ...w, key, inSprint: !!key && sprintKeys.includes(key), dirty: w.prunable || w.detached ? null : await dirty(w.path) };
        })),
      });
    }
    return { rows, scannedAt: scanCache.at };
  }

  if (path === '/api/tracker/drift') {
    if (!trackerConfigured()) return { configured: false, name: trackerName() };
    try {
      const g = await tracker().activeSprint(projectKey());
      return { configured: true, name: trackerName(), sprint: g.sprint, browse: tracker().browseUrl(''),
        drift: driftOf(sprint.tickets.map(x => ({ key: x.key, title: x.plan?.title || x.title, status: x.status })), g, trackerName()) };
    } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
  }

  const t = sprint.tickets.find(x => x.key === fullKey(q.get('key')));
  if (!t) return { error: 'ticket not on this sprint board' };

  if (path === '/api/ticket') {
    const repos = await ticketRepos(t);
    const remotes = await withRemotes(repos, true);
    return {
      n, key: t.key, title: t.plan?.title || t.title, readmeStatus: t.status, plan: t.plan, md: t.md, planPath: t.planPath,
      done: isDone(t), release: t.release, releasePath: t.releasePath, testPlan: t.testPlan, testPlanPath: t.testPlanPath,
      repos: repos.map((r, i) => ({ ...publicRepo(r), remote: remotes[i], jobs: repoJobsOf(basename(r.path), r.state.baseRef?.replace(/^origin\//, '')) })), bitbucket: bitbucketConfigured(), jenkins: jenkinsConfigured(), checks: checksFor(t, repos), sessions: sessionsByKey(sprint).get(num(t.key)) ?? [], scannedAt: scanCache.at,
    };
  }
  if (path === '/api/history') {
    if (!t.md) return { error: 'no plan file' };
    try { return { planPath: t.planPath, ...(await fileHistory(HQ, t.planPath)) }; } catch (e) { return { error: `HQ git history unavailable: ${e.message}` }; }
  }
  if (path === '/api/diff') {
    const r = (await ticketRepos(t))[Number(q.get('repo'))];
    if (!r) return { error: 'unknown repo index' };
    return { repo: r.name, state: r.state, ...(await repoDiff(r.scan, r.state)) };
  }
  if (path === '/api/session') {
    const [cli, folders, repos] = await Promise.all([which(CLAUDE), sessionFolders(t), ticketRepos(t)]);
    const [jf, pc] = await Promise.all([jenkinsFailures(repos), openPrComments(repos)]);
    const presets = sessionPresets(t, repos, lastBuild(sessionsByKey(sprint).get(num(t.key)) ?? []), jf, pc);
    return { cli, hq: HQ, folders, presets, prompt: presets[0].prompt };
  }
  if (path === '/api/cleanup') return { items: await cleanupItems(t, sprint) };
  if (path === '/api/tracker/ticket') {
    if (!trackerConfigured()) return { configured: false, name: trackerName() };
    try {
      const tr = tracker();
      const [i, comments, choices] = await Promise.all([tr.issue(t.key), tr.comments(t.key), tr.statusChoices(t.key)]);
      const posted = kind => comments.filter(c => c.text.includes(kind)).map(c => c.createdAt).sort().at(-1) ?? null;
      return { configured: true, name: tr.name, url: tr.browseUrl(t.key), ...i, choices,
        posted: { release: posted('RELEASE INFO:'), tests: posted('Test results (HQ)') } };
    } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
  }
  if (path === '/api/timeline') return { events: await timeline(t, sprint) };
  if (path === '/api/jenkins') {
    const repos = await ticketRepos(t);
    const r = repos[Number(q.get('repo'))];
    if (!r) return { error: 'unknown repo index' };
    const last = (await remoteOf(r.state, true, basename(r.path)))?.jenkins?.last ?? null;
    return { last, failure: last?.url && isFailed(last.state) ? await buildFailure(last.url) : null };
  }
  if (path === '/api/worktree') {
    const { r, plan } = await worktreeFor(t, q.get('repo'));
    return { repo: r.name, path: plan.path, command: `git -C "${r.path}" ${plan.args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` };
  }
  return null;
}

// --- ticket timeline --------------------------------------------------------
const BUILD_WORD = { SUCCESS: 'passed', FAILURE: 'failed', UNSTABLE: 'unstable', ABORTED: 'aborted', RUNNING: 'running',
  SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'stopped', INPROGRESS: 'running' };

/** Everything that happened on a ticket, newest first: plan edits, commits, pushes, PR events, Jenkins runs, Claude sessions. */
async function timeline(t, sprint) {
  const repos = await ticketRepos(t);
  const remotes = await withRemotes(repos, true);
  const ev = [];
  const add = (at, kind, text, extra = {}) => { if (at) ev.push({ at: new Date(at).toISOString(), kind, text, ...extra }); };
  const hqLog = file => logEntries(HQ, ['--follow', '--', file]).catch(() => []);
  for (const c of t.md ? await hqLog(t.planPath) : []) add(c.date, 'plan', c.subject, { ref: c.hash });
  for (const c of t.release ? await hqLog(t.releasePath) : []) add(c.date, 'plan', `Release info: ${c.subject}`, { ref: c.hash });
  await Promise.all(repos.map(async (r, i) => {
    const st = r.state, rm = remotes[i], repo = r.name, bb = bitbucketRepo(st.origin);
    const [commits, pushed, builds] = await Promise.all([
      st.ref ? logEntries(r.path, [st.ref, ...(st.baseRef ? ['--not', st.baseRef] : [])]).catch(() => []) : [],
      st.hasRemote ? pushes(r.path, st.branch) : [],
      rm?.jenkins ? jobBuilds(rm.jenkins.job) : [],
    ]);
    for (const c of commits) add(c.date, 'commit', c.subject, { repo, ref: c.hash });
    for (const p of pushed) add(p.date, 'push', `Pushed ${st.branch}`, { repo, ref: p.hash });
    for (const b of builds) add(b.at, 'jenkins', `Jenkins #${b.number} ${BUILD_WORD[b.state] ?? b.state}`, { repo, url: b.url, state: b.state });
    for (const b of (rm?.status?.builds ?? []).filter(x => x.on === 'merge'))
      add(b.at, 'jenkins', `Jenkins ${String(b.name || 'build').split('/').pop()} after merge ${BUILD_WORD[b.state] ?? b.state}`, { repo, url: b.url, state: b.state });
    for (const p of rm?.status?.prs ?? []) {
      add(p.created, 'pr', `PR #${p.id} opened: ${p.title}`, { repo, url: p.url });
      for (const a of bb ? await prActivity(bb, p.id).catch(() => []) : []) {
        if (a.what === 'updated' && p.created && Math.abs(Date.parse(a.at) - Date.parse(p.created)) < 60_000) continue; // the opening itself
        add(a.at, a.what === 'merged' || a.what === 'declined' ? 'pr' : 'review', `PR #${p.id} ${a.what}${a.who ? ` by ${a.who}` : ''}`, { repo, url: p.url, detail: a.text });
      }
    }
  }));
  for (const s of sessionsByKey(sprint).get(num(t.key)) ?? []) {
    const name = clip(s.title || s.firstPrompt?.split('\n')[0] || s.id, 120);
    add(s.startedAt, 'session', `Claude session started: ${name}`, { id: s.id, tokens: s.tokens.total });
    if (Date.parse(s.lastAt) - Date.parse(s.startedAt) > 5 * 60_000) add(s.lastAt, 'session', `Claude session last active (${s.state}): ${name}`, { id: s.id, detail: clip(s.lastText, 300) });
    if (s.lastBuild?.at) add(s.lastBuild.at, 'build', `Local build ${s.lastBuild.ok ? 'passed' : 'failed'} in ${name}`, { state: s.lastBuild.ok ? 'SUCCESS' : 'FAILURE' });
  }
  return ev.sort((a, b) => b.at.localeCompare(a.at));
}

// --- Bitbucket PRs to review -----------------------------------------------------
const REVIEWS = join(HQ, 'reviews');
const REVIEW_SCRIPT = join(HQ, '.claude', 'skills', 'review-pr', 'review-pr.ps1');
const reviewJobs = new Map(); // "<repo>-PR<id>" -> { repo, id, startedAt, finishedAt, ok, output }
const readJsonOr = (p, fallback = null) => { try { return JSON.parse(read(p).replace(/^﻿/, '')); } catch { return fallback; } };
function reviewName(repo, id) {
  if (!/^[\w.-]+$/.test(repo ?? '') || !/^\d+$/.test(String(id ?? ''))) throw httpError(400, 'Need a repo folder name and a PR number.');
  return `${repo}-PR${id}`;
}

const REVIEW_KINDS = ['ponytail-review', 'code-review'];
const reviewFile = (name, kind) => join(REVIEWS, kind ? `${name}.${kind}.json` : `${name}.json`);

/** One review of a PR: the findings each review session saved, merged; else the older single review-pr file. */
function loadReview(name) {
  const parts = REVIEW_KINDS.map(kind => ({ kind, r: readJsonOr(reviewFile(name, kind)) })).filter(p => p.r);
  if (!parts.length) {
    const r = readJsonOr(reviewFile(name));
    return r && { ...r, reviewedAt: readJsonOr(join(REVIEWS, `${name}.meta.json`))?.reviewedAt };
  }
  return {
    summary: parts.map(({ kind, r }) => `**${kind}:** ${r.summary ?? ''}`).join('\n\n'),
    findings: parts.flatMap(({ kind, r }) => (r.findings ?? []).map(f => ({ ...f, category: `${kind} · ${f.category ?? ''}` }))),
    reviewedAt: new Date(Math.max(...parts.map(p => statSync(reviewFile(name, p.kind)).mtimeMs))).toISOString(),
  };
}

/** Saved reviews (reviews/*.meta.json with findings), newest first, with the finding count per severity. */
function savedReviews() {
  let files = [];
  try { files = readdirSync(REVIEWS).filter(f => f.endsWith('.meta.json')); } catch { return []; }
  return files.map(f => {
    const name = f.replace('.meta.json', ''), meta = readJsonOr(join(REVIEWS, f)) ?? {}, review = loadReview(name);
    if (!review) return null;
    const bySeverity = {};
    for (const x of review.findings ?? []) bySeverity[x.severity] = (bySeverity[x.severity] ?? 0) + 1;
    return { name, repo: meta.repo, id: meta.id, title: meta.title, url: meta.url, commit: meta.commit,
      reviewedAt: review.reviewedAt, findings: review.findings?.length ?? 0, bySeverity };
  }).filter(Boolean).sort((a, b) => String(b.reviewedAt).localeCompare(String(a.reviewedAt)));
}

/** Bitbucket repos among the known clones: [{ folder, bb }], one per Bitbucket repository. */
async function bitbucketClones() {
  const { known, map } = await scans();
  const seen = new Set();
  const out = [];
  for (const r of known) {
    const bb = bitbucketRepo((await map.get(normPath(r.path)).scan).origin);
    const only = loadSettings().instance.gitWorkspace;
    if (!bb || seen.has(`${bb.ws}/${bb.repo}`) || (only && bb.ws.toLowerCase() !== only.toLowerCase())) continue;
    seen.add(`${bb.ws}/${bb.repo}`);
    out.push({ folder: basename(r.path), bb });
  }
  return out;
}

/**
 * Open PRs in every Bitbucket repo of REPOS.md, and who "me" is: the token's user (needs read:user:bitbucket), else the
 * author of the open PRs on this sprint's ticket branches.
 */
async function prList(sprint) {
  const reviews = savedReviews();
  const cli = await which(CLAUDE);
  if (!bitbucketConfigured()) return { configured: false, prs: [], errors: [], me: null, reviews, cli };
  const clones = await bitbucketClones();
  const lists = await Promise.all(clones.map(c => openPrs(c.bb).then(prs => prs.map(p => ({ ...p, repo: c.folder })), e => ({ error: e.message, repo: c.folder }))));
  const prs = lists.filter(Array.isArray).flat();
  const errors = lists.filter(l => !Array.isArray(l));
  const keys = sprint.tickets.map(t => num(t.key));
  const own = prs.filter(p => keys.some(k => keyRegex(k).test(p.source ?? ''))).map(p => p.author.uuid).filter(Boolean);
  const guess = own.sort((a, b) => own.filter(x => x === b).length - own.filter(x => x === a).length)[0];
  const token = await bitbucketMe();
  const me = token ? { ...token, how: 'token' }
    : guess ? { uuid: guess, name: prs.find(p => p.author.uuid === guess).author.name, how: 'sprint PRs' } : null;
  const byName = new Map(reviews.map(r => [r.name, r]));
  const jenkinsByPr = new Map(jenkinsConfigured() ? await Promise.all(prs.filter(p => p.source).map(async p => {
    const job = branchJob(p.repo, p.source);
    return [`${p.repo}-PR${p.id}`, { job, last: await jenkinsLastBuild(job) }];
  })) : []);
  return {
    configured: true, me, errors, reviews, cli, jenkins: jenkinsConfigured(),
    prs: prs.map(p => {
      const name = `${p.repo}-PR${p.id}`, rv = byName.get(name);
      return { ...p, name, jenkins: jenkinsByPr.get(name) ?? null, mine: !!me && p.author.uuid === me.uuid, reviewer: !!me && p.reviewers.some(r => r.uuid === me.uuid),
        review: rv ? { ...rv, stale: !!(p.commit && rv.commit && !rv.commit.startsWith(p.commit)) } : null, job: reviewJobs.get(name) ?? null };
    }).sort((a, b) => String(b.updated).localeCompare(String(a.updated))),
  };
}

/**
 * Runs review-pr.ps1 for one PR: a headless, read-only Claude review, or with extra = ['-Post', '-Yes'] posting the saved
 * review. Resolves when the script ends; review runs are kept in reviewJobs and the PRs page hears 'reviews'.
 */
async function runReviewScript(repo, id, extra = []) {
  const name = reviewName(repo, id);
  const posting = extra.length > 0;
  if (!posting) {
    const job = reviewJobs.get(name);
    if (job && !job.finishedAt) throw httpError(409, `${name} is already being reviewed.`);
    if ([...reviewJobs.values()].filter(j => !j.finishedAt).length >= 2) throw httpError(409, 'Two reviews are running already — wait for one to finish.');
  }
  if (!(await bitbucketClones()).some(c => c.folder === repo)) throw httpError(400, `${repo} is not a Bitbucket clone in ${ROOT}.`);
  if (!existsSync(REVIEW_SCRIPT)) throw httpError(409, `No review script at ${REVIEW_SCRIPT}.`);
  const [cli, pwsh] = await Promise.all([which(CLAUDE), which('pwsh.exe')]);
  if (!cli && !posting) throw httpError(409, 'Claude Code CLI not found — install it, then try again.');
  if (!pwsh) throw httpError(409, 'PowerShell 7 (pwsh.exe) not found.');
  const run = { repo, id: Number(id), startedAt: Date.now(), finishedAt: null, ok: null, output: '' };
  if (!posting) reviewJobs.set(name, run);
  const child = spawn(pwsh, ['-NoProfile', '-NonInteractive', '-File', REVIEW_SCRIPT, repo, String(id), ...extra],
    { cwd: HQ, windowsHide: true, env: { ...process.env, HQ_REPOS_ROOT: ROOT, ...(cli ? { HQ_CLAUDE: cli } : {}) } });
  const keep = d => { run.output = (run.output + d).slice(-6000); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  return { run, done: new Promise(resolve => {
    const end = ok => { if (run.finishedAt) return; Object.assign(run, { finishedAt: Date.now(), ok }); if (!posting) changed('reviews', 0); resolve(run); };
    child.on('error', e => { keep(e.message); end(false); });
    child.on('close', code => end(code === 0));
  }) };
}

// --- start Claude Code sessions --------------------------------------------
const execFileP = promisify(execFile);
const CLAUDE = process.env.HQ_CLAUDE ?? 'claude';
const LAUNCHER = join(APP, 'scripts', 'start-claude.ps1');

/**
 * Absolute path of a command (where.exe), or null. HQ_CLAUDE may also be an absolute path.
 * npm puts an extensionless sh shim next to claude.cmd and where.exe lists it first; Windows can't run it.
 */
async function which(cmd) {
  if (existsSync(cmd)) return cmd;
  try {
    const hits = (await execFileP('where.exe', [cmd], { windowsHide: true })).stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return hits.find(h => /\.(exe|cmd|bat|ps1)$/i.test(h)) ?? null;
  } catch { return null; }
}

/** Where a ticket session can start: the HQ folder (plan + CLAUDE.md) or one of the ticket's worktrees. */
async function sessionFolders(t) {
  const repos = await ticketRepos(t);
  return [
    { label: 'HQ folder — reads the plan, works in the ticket worktrees', path: HQ },
    ...repos.filter(r => r.state.worktree && existsSync(r.state.worktree))
      .map(r => ({ label: `${r.name} worktree (${r.state.branch})`, path: r.state.worktree })),
  ];
}

/** New Windows Terminal window in `cwd` running the launcher script with `args` (-PromptFile or -Resume). */
async function openTerminal(cwd, title, args) {
  const [cli, wt, pwsh] = await Promise.all([which(CLAUDE), which('wt.exe'), which('pwsh.exe')]);
  if (!cli) throw httpError(409, 'Claude Code CLI not found — install it, then try again.');
  if (!wt) throw httpError(409, 'Windows Terminal (wt.exe) not found.');
  spawn(wt, ['-w', 'new', 'new-tab', '--title', title, '-d', cwd,
    pwsh ?? 'powershell.exe', '-NoExit', '-NoProfile', '-File', LAUNCHER, ...args, '-Claude', cli],
  { detached: true, stdio: 'ignore', windowsHide: false }).unref();
}

/** New session: `claude "<prompt>"`. */
async function launchClaude(cwd, rawPrompt, title, mode = null) {
  if (!claudeOn()) throw httpError(409, 'Claude sessions are turned off in Settings.');
  const prompt = flatPrompt(rawPrompt);
  if (!prompt || prompt.length > 8000) throw httpError(400, 'Prompt must be 1–8000 characters.');
  const promptFile = join(tmpdir(), `hq-claude-${title.replace(/\W+/g, '-')}-${Date.now()}.txt`);
  writeFileSync(promptFile, prompt);
  await openTerminal(cwd, title, ['-PromptFile', promptFile, ...(mode ? ['-PermissionMode', mode] : [])]);
}

/** Next sprint after the newest sprint folder: number + 1, starting when it ends, same length (default 14 days). */
function nextSprint() {
  const prev = sprints()[0];
  const title = prev ? loadSprint(prev).title : '';
  const [, a, z] = /(\d{4}-\d{2}-\d{2})\s*(?:→|->|–|-|to)\s*(\d{4}-\d{2}-\d{2})/.exec(title) ?? [];
  const day = d => d.toISOString().slice(0, 10);
  const start = z ? new Date(`${z}T00:00:00Z`) : new Date(`${today()}T00:00:00Z`);
  const days = a && z ? (Date.parse(z) - Date.parse(a)) / 864e5 : 14;
  return { prev: prev ?? null, n: (prev ?? 0) + 1, start: day(start), end: day(new Date(start.getTime() + days * 864e5)) };
}

/** "PROJ-12, 13 proj-14" → ['PROJ-12', 'PROJ-13', 'PROJ-14'] (bare numbers belong to the project). */
const parseKeys = text => [...new Set(String(text ?? '').split(/[\s,;]+/).map(s => s.trim().toUpperCase())
  .filter(s => /^\d+$/.test(s) || new RegExp(`^${projectKey()}-\\d+$`).test(s)).map(fullKey))];

const planRules = n => `Write one plan per ticket, sprint-${n}/${projectKey()}-<key>.md, from the template: set the branch name per CLAUDE.md, and fill Goal (with the ticket's acceptance criteria as a list — from ${trackerName()}, or derived and marked as such), Repositories, Findings with file:line references, Plan steps, Testing, Risks, and Open questions with who to ask. If a ticket already has a plan in an earlier sprint folder, start from that plan. The Testing section lists only what must be covered and at which level (no full test plan yet), and the Plan steps end with the two test-plan steps of the template: after implementation write sprint-${n}/${projectKey()}-<key>-test-plan.md from templates/test-plan.md, then execute it.`;

/** The research half of every planning session (new sprint or tickets added to one): the tracker, then Explore subagents per repo. */
const PLAN_MODE = 'Plan first, write later: research read-only, present the result for my approval, and write files only after I approve (sessions started from the HQ app run in plan mode).';
const trackerTools = () => (tracker() ? `the ${tracker().name} MCP tools` : 'the issue tracker MCP tools');
const trackerStep = keys => `Read ${keys} with ${trackerTools()}, fully: description, acceptance criteria, comments, linked issues, subtasks, attachments, epic, type, story points and priority. If you have no such tools, stop and tell me.`;
const exploreStep = () => `Analyse the code: find each ticket's repos in REPOS.md and start one Explore subagent per repo, in parallel, telling it what the ticket needs. Each reports facts on the repo's base branch (origin/${branchConfig().baseBranch} unless REPOS.md says otherwise) with file:line (git show / git grep; never check out, branch or change the clones): where the change goes, callers and consumers, existing tests, config and migrations involved, and anything that contradicts the ticket.`;

/** Scope change: tickets to add to an existing sprint (board row + plan), as a prompt for a Claude session in the HQ folder. */
function addTicketPlan(sprint, q) {
  const n = sprint.n;
  const keys = parseKeys(q.keys);
  const placeholder = `${projectKey()}-<ticket>`;
  const list = keys.length ? keys.join(', ') : placeholder;
  const notes = String(q.notes ?? '').trim().slice(0, 2000);
  const onBoard = keys.filter(k => sprint.tickets.some(t => t.key === k));
  const these = onBoard.length > 1 ? 'are' : 'is';
  const prompt = [
    `${keys[0] ?? placeholder}: add to Sprint ${n} (scope change, ${today()}). Work in ${HQ}. Read CLAUDE.md, REPOS.md, templates/ticket-plan.md, templates/test-plan.md and sprint-${n}/README.md first; the plans in sprint-${n}/ are the example to follow.`,
    PLAN_MODE,
    `1. ${trackerStep(list)}`,
    `2. ${exploreStep()}`,
    `3. ${planRules(n)}`,
    `4. Sprint impact: story points added against the sprint total, overlap with tickets already on the board (same repos or files, branches in progress), and where ${keys.length > 1 ? 'they fit' : 'it fits'} in the suggested order.`,
    `5. Present for approval: the new board row${keys.length > 1 ? 's' : ''} (same columns as the others, status "planned"), each plan in full, the sprint impact and the open questions. After I approve, write the plan file${keys.length > 1 ? 's' : ''}, add the row${keys.length > 1 ? 's' : ''} to sprint-${n}/README.md with a note under the table that ${list} came in on ${today()} as a scope change, and update the suggested order. Change no other row${onBoard.length ? `; ${onBoard.join(', ')} ${these} already on the board, so only refresh ${onBoard.length > 1 ? 'their plans' : 'its plan'}` : ''}.`,
    `Only write files inside sprint-${n}/, and ask before committing.`,
    notes && `Also: ${notes}`,
  ].filter(Boolean).join('\n');
  return { n, keys, notes, onBoard, prompt, placeholder };
}

/** Active and future sprints from the tracker with my tickets, for the Plan next sprint dialog; [] when not set up. */
const trackerSprints = () => (trackerConfigured() ? tracker().sprints(projectKey()).catch(e => ({ error: e.message })) : Promise.resolve([]));

/** Wizard form → { n, start, end, keys, notes } (validated) + the planning prompt for Claude. */
function sprintPlan(q) {
  const d = nextSprint();
  const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? v : null);
  const n = q.num == null || q.num === '' ? d.n : Number(q.num);
  if (!Number.isInteger(n) || n < 1 || n > 9999) throw httpError(400, 'Sprint number must be a whole number.');
  const start = date(q.start) ?? d.start, end = date(q.end) ?? d.end;
  const keys = parseKeys(q.keys);
  const trackerSprint = String(q.trackerSprint ?? '').trim().slice(0, 100);
  const notes = String(q.notes ?? '').trim().slice(0, 2000);
  const ex = d.prev ? `sprint-${d.prev}` : null;
  const prompt = [
    `Sprint ${n} planning (${start} → ${end}). Work in ${HQ}. Read CLAUDE.md, REPOS.md, templates/ticket-plan.md and templates/test-plan.md first${ex ? `, and use ${ex}/ (README.md and its ${projectKey()}-*.md plans) as the example to follow` : ''}.`,
    PLAN_MODE,
    keys.length
      ? `1. ${trackerStep(`these tickets${trackerSprint ? ` of the ${trackerName()} sprint "${trackerSprint}"` : ''} (${keys.join(', ')})`)}`
      : `1. Use ${trackerTools()} to find every ticket assigned to me in ${trackerSprint ? `the ${trackerName()} sprint "${trackerSprint}"` : `Sprint ${n} of project ${projectKey()}`}, and read each one fully: description, acceptance criteria, comments, linked issues, subtasks, attachments, epic, type, story points and priority.`,
    `2. ${exploreStep()}`,
    `3. ${planRules(n)}`,
    `4. Present for approval: the board, the plans in full, a suggested order with why, cross-ticket notes (shared repos, dependencies, risks) and the open questions per person. After I approve, write sprint-${n}/README.md like ${ex ?? 'the CLAUDE.md layout'} (heading "# ${projectKey()} Sprint ${n} — ${start} → ${end}", the sprint goal from ${trackerName()}, the board table Ticket | Title | Type / SP | Repos | Status | Plan with every status "planned", suggested order, cross-ticket notes) and the plan files.`,
    `Only write files inside sprint-${n}/, and ask before committing.`,
    notes && `Also: ${notes}`,
  ].filter(Boolean).join('\n');
  return { n, start, end, keys, notes, trackerSprint, prev: d.prev, exists: sprints().includes(n), prompt };
}

/** The test-plan part of the workflow (CLAUDE.md): written after implementation, then executed. */
const testPlanSteps = t => `When the implementation is done, write the full test plan ${t.testPlanPath} in ${HQ} from templates/test-plan.md${t.testPlan ? ' (it exists: complete it instead of starting over)' : ''}: every acceptance criterion of the ticket and every behaviour change in the diff gets cases with steps and expected results, including failure paths, at the levels the template names (unit, local end-to-end with stubs for other services, config, deployed environment). Never point destructive cases at shared environments. Then execute it: run every case that can run before merge, set ✅/❌ per case, write the results log (what was run, what was seen, the commit per repo), fix every ❌ and rerun it. Cases that need a deployed environment stay ⏳ until deployed.`;

/**
 * Ready prompts for a ticket session. Each starts with "<key>:" so the session links to the ticket.
 * repos: ticketRepos(t); build: the newest build result of the ticket's sessions (or null).
 */
function sessionPresets(t, repos, build, jenkinsFailures = [], prComments = []) {
  const head = `${t.key}: ${t.plan?.title || t.title}.`;
  const read = `Read CLAUDE.md, REPOS.md and the plan ${t.planPath} in ${HQ} first, and follow them.`;
  const where = `Work only in this ticket's worktrees under ${WORKTREE_ROOT} (create missing ones as CLAUDE.md says), never on a clone's checked-out branch.`;
  const branches = repos.filter(r => r.state.branch).map(r =>
    `${r.name} (${r.path}): ${r.state.branch} vs ${r.state.baseRef ?? 'base'}${r.state.worktree ? `, worktree ${r.state.worktree}` : ''}`);
  const onBranches = branches.length ? `The ticket's branches: ${branches.join('; ')}.` : 'No repo has a branch for this ticket yet.';
  const prFile = t.planPath.replace(/\.md$/, '-pr.md');
  // "cd X; mvn … > log 2>&1; grep …" → "mvn … (in X)": the build itself, without the session's plumbing.
  const cmd = build?.command ?? '';
  const mvn = /\b(?:mvnw?|gradlew?)(?:\.cmd)?\s[^;&|>\n]*/.exec(cmd)?.[0].trim();
  const dir = /\bcd\s+("[^"]+"|\S+)/.exec(cmd)?.[1].replace(/[";]/g, '');
  const failed = mvn ? `${mvn}${dir ? ` (in ${dir})` : ''}` : cmd.slice(0, 300);
  const buildCmd = 'the build and tests of each repo, as the repo runs them in CI';
  return [
    { id: 'implement', label: 'Implement the plan', prompt: [head, read, where,
      'Go through the plan step by step, keep its status and Open questions up to date.',
      testPlanSteps(t),
      'Ask me before pushing or opening a PR.'] },
    { id: 'testplan', label: 'Write and run the test plan', prompt: [head, read, onBranches,
      testPlanSteps(t), 'Change code only to fix what a test case shows is broken, and say so per fix. Ask me before pushing.'] },
    { id: 'review', label: 'Review the branch', prompt: [head, read, where, onBranches,
      'Review and fix in rounds, at most 4. A round: review the committed and uncommitted changes of each branch against its base with the code-review skill, and check them against the plan too (missing plan steps, missing or weak tests, CLAUDE.md rules broken).',
      'Then fix every relevant finding: bugs, security, missing tests, plan gaps, and anything a PR reviewer would comment on. Skip false positives and changes outside the ticket\'s scope, with a one-line reason each.',
      `After the fixes, run ${buildCmd} until green, and commit them (message starts with ${t.key}). Start the next round only if this one fixed something; stop when a review finds nothing relevant.`,
      'The 4th round ends with its fixes: no 5th review. Then report per round the findings, what was fixed (file:line, commit) and what was skipped and why, and list what is still open.',
      'Do not push or open a PR; ask me first.'] },
    { id: 'pr', label: 'Write PR description', prompt: [head, read, onBranches,
      `From the plan and git log / git diff of each branch against its base, write the pull request title and description (what and why, changes per repo, testing done, ${trackerName()} link) to ${prFile} in ${HQ}.`,
      'One section per repo if several. Do not push or create pull requests.'] },
    { id: 'fixbuild', label: 'Fix the failing build', prompt: [head, read, where,
      // Jenkins is the real gate: its failures first; the session's own last local build otherwise.
      jenkinsFailures.length ? `Jenkins fails on this ticket's branches. ${jenkinsFailures.join('. ')}.`
        : build && !build.ok ? `The last local build failed${failed ? `: ${failed}` : ''}.` : `Run ${buildCmd}.`,
      'Reproduce the failure locally in the ticket worktree, find the root cause, fix it, and rerun until green. Report what failed and why; ask me before pushing.'] },
    { id: 'prcomments', label: 'Address PR comments', prompt: [head, read, where,
      prComments.length ? `Open pull requests have review comments to address. ${prComments.join('. ')}.`
        : `No open pull request of this ticket has unresolved comments right now; check ${onBranches} and stop if there is nothing to do.`,
      'For each comment: change the code, or say why not. Commit per comment where it helps, run the build, and give me a short reply text per comment.',
      'Do not push and do not reply on the pull request; ask me first.'] },
    { id: 'release', label: 'Generate release info', prompt: [head,
      `Write this ticket's RELEASE INFO. Read CLAUDE.md, REPOS.md, the plan ${t.planPath} and templates/release-info.md (the rules and what each line covers) in ${HQ} first.`,
      onBranches,
      'Find what the release needs from the ticket\'s merged work: git log and diff of each branch against its base (or of its merge into the base), and its pull request.',
      'Look for: new or changed configuration and environment variables (in every place the services read them), secret references, database migrations and seed data, runtime data and scripts, search index mappings or data formats, library and API or event version changes, and deploy order.',
      `Read ${t.key} with ${trackerTools()} too, including comments, for manual steps already mentioned.`,
      `Write ${t.releasePath} in ${HQ}: first the RELEASE INFO block exactly as in the template, every line filled and "none" where nothing applies, never a secret value (name the secret's path and where the value comes from).`,
      'Below it, an "Evidence" list: for each line that is not none, the repo, file:line or commit it comes from; and "Open" for anything you could not decide.',
      `Change no code and do not post to ${trackerName()}; show me the block and ask before posting it as the RELEASE INFO comment.`] },
    { id: 'refresh', label: `Refresh plan from ${trackerName()}`, prompt: [head, read,
      `Read ${t.key} again with ${trackerTools()} (description, comments, links, subtasks) and compare it with the plan.`,
      'Update the plan for anything that changed: scope, answers given in comments (mark those questions ANSWERED with the date), new questions. Keep what still holds, and change no code.'] },
  ].map(p => ({ ...p, prompt: p.prompt.join(' ') }));
}


// --- write actions (P2) ----------------------------------------------------
// Only these touch the disk: plan/README text, `git worktree add`, `git fetch`, and commits of plan files.
let fetchJob = null;
const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time

async function worktreeFor(t, repoIdx) {
  const r = (await ticketRepos(t))[Number(repoIdx)];
  if (!r?.path) throw httpError(400, 'Unknown repo.');
  try {
    const plan = worktreePlan(r.scan, {
      root: WORKTREE_ROOT, key: num(t.key), repoFolder: basename(r.path),
      branch: t.plan?.branch ?? `${branchConfig().featurePrefix}${t.key}`,
    });
    return { r, plan };
  } catch (e) { throw httpError(409, e.message); }
}

/** `git fetch --all --prune` once per repository in REPOS.md; open pages hear 'fetch' (started) and 'git' (done). */
async function startFetch(auto) {
  const { known, map } = await scans();
  const paths = [];
  const seen = new Set();
  for (const r of known) {
    const s = await map.get(normPath(r.path)).scan;
    if (s.error || seen.has(s.commonDir)) continue; // one fetch per repository, not per clone/worktree
    seen.add(s.commonDir);
    paths.push(r.path);
  }
  const job = fetchJob = { startedAt: Date.now(), total: paths.length, done: 0, failed: [], finishedAt: null, auto };
  changed('fetch', 0);
  fetchAll(paths, (p, err) => { job.done++; if (err) job.failed.push({ repo: basename(p), error: err }); })
    .finally(() => { job.finishedAt = Date.now(); scanCache = { at: 0, map: null, dirty: new Map() }; changed('git', 0); });
  return job;
}

// Auto-fetch while a page is open (only remote-tracking refs change; branches and working trees never do).
function fetchEvery(s = loadSettings()) {
  const minutes = Number(process.env.HQ_FETCH_MINUTES ?? s.workspaces.gitfetch?.minutes ?? 15);
  return isOn(s, 'gitfetch') && minutes > 0 ? minutes : 0;
}
let lastAutoFetch = Date.now();
setInterval(() => {
  const minutes = fetchEvery();
  if (!minutes || Date.now() - lastAutoFetch < minutes * 60_000) return;
  lastAutoFetch = Date.now();
  if (listeners.size && !(fetchJob && !fetchJob.finishedAt)) startFetch(true).catch(e => console.warn('auto-fetch:', e.message));
}, 60_000).unref();

const settingsView = async (s = loadSettings()) => ({ ...s, secrets: await secrets.status(), workspace: HQ,
  trackers: Object.entries(TRACKERS).map(([id, t]) => ({ id, label: t.label })) });

async function testService(feature) {
  await servicesReady;
  const names = { bitbucket: 'Bitbucket', jenkins: 'Jenkins', tracker: 'The issue tracker' };
  if (names[feature] && !isOn(loadSettings(), feature)) return { ok: false, text: `${names[feature]} is turned off in this profile.` };
  if (feature === 'tracker') {
    if (!trackerConfigured()) return { ok: false, text: 'No URL or token: enter both and save first.' };
    tracker().clearCache();
    try { const m = await tracker().me(); return { ok: true, text: `${tracker().name}: signed in as ${m.name}.` }; }
    catch (e) { return { ok: false, text: e.message.slice(0, 200) }; }
  }
  if (feature === 'bitbucket') {
    if (!bitbucketConfigured()) return { ok: false, text: 'No token: enter one and save it first.' };
    const me = await bitbucketMe();
    if (me) return { ok: true, text: `Signed in as ${me.name}.` };
    const err = String(bitbucketStats.lastError ?? '');
    if (/403/.test(err)) return { ok: true, text: 'Token accepted. It has no read:user scope, so "requested from me" falls back to guessing.' };
    return { ok: false, text: err ? `Bitbucket refused: ${err.slice(0, 200)}` : 'Bitbucket did not answer.' };
  }
  if (feature === 'jenkins') {
    if (!jenkinsConfigured()) return { ok: false, text: 'No user or token: enter both and save first.' };
    const auth = 'Basic ' + Buffer.from(`${process.env.JENKINS_USER}:${process.env.JENKINS_TOKEN}`).toString('base64');
    try {
      const r = await fetch(`${jenkinsUrl()}/me/api/json`, { headers: { authorization: auth }, signal: AbortSignal.timeout(10_000) });
      return r.ok ? { ok: true, text: `Jenkins at ${jenkinsUrl()} accepts the token.` } : { ok: false, text: `Jenkins answered HTTP ${r.status}.` };
    } catch (e) { return { ok: false, text: `Jenkins at ${jenkinsUrl()} did not answer (${e.cause?.code ?? e.message}).` }; }
  }
  throw httpError(400, `No test for ${feature}.`);
}

/** First start: instance settings, tracker and Jenkins, then the workspace folder (templates, CLAUDE.md, REPOS.md, optional git). */
async function setup(b) {
  const i = b.instance ?? {};
  if (!i.projectKey) throw httpError(400, 'A project key is needed.');
  if (!i.reposRoot || !existsSync(i.reposRoot)) throw httpError(400, `Repos folder ${i.reposRoot || '(empty)'} does not exist.`);
  const tr = b.tracker ?? {}, jk = b.jenkins ?? {}, bb = b.bitbucket ?? {};
  const s = saveSettings({
    instance: { ...i, onboarded: true },
    workspaces: {
      tracker: { type: tr.type || 'jira', url: tr.url || null, user: tr.user || null, board: tr.board ? Number(tr.board) : null },
      jenkins: { url: jk.url || null, user: jk.user || null },
      bitbucket: { user: bb.user || null },
    },
    features: { tracker: !!tr.url, jenkins: !!jk.url, bitbucket: !!bb.token },
  });
  const seeded = seedWorkspace(HQ, s.instance, { gitInit: b.gitInit !== false });
  for (const [name, value] of [['TRACKER_TOKEN', tr.token], ['JENKINS_TOKEN', jk.token], ['BITBUCKET_TOKEN', bb.token]])
    if (value) await secrets.set(name, String(value).trim());
  await applyServices(s);
  scanCache = { at: 0, map: null, dirty: new Map() };
  sprintCache.clear();
  if (!watchStats.plans?.active) watchPlans();
  return { ...await settingsView(), seeded };
}

async function settingsAction(path, b) {
  if (path === '/api/settings') {
    const s = saveSettings(b);
    await applyServices(s);
    return settingsView(s);
  }
  if (path === '/api/settings/secret') {
    await secrets.set(String(b.name ?? ''), b.value ?? '');
    await applyServices();
    return settingsView();
  }
  if (path === '/api/settings/import') {
    const moved = await secrets.importFromEnvironment();
    const fields = { bitbucket: { user: ENV_FALLBACK.BITBUCKET_USER }, jenkins: { user: ENV_FALLBACK.JENKINS_USER, url: ENV_FALLBACK.JENKINS_URL } };
    const s = loadSettings();
    const patch = Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !s.workspaces[id]?.[k]))]));
    const saved = saveSettings({ workspaces: patch });
    for (const n of ['BITBUCKET_USER', 'JENKINS_USER', 'JENKINS_URL']) removeUserEnv(n);
    await applyServices(saved);
    return { ...await settingsView(saved), moved };
  }
  if (path === '/api/settings/test') return testService(String(b.feature ?? ''));
  if (path === '/api/settings/setup') return setup(b);
  throw httpError(404, 'Not found.');
}

async function action(path, b) {
  if (path === '/api/refresh') { scanCache = { at: 0, map: null, dirty: new Map() }; clearBitbucketCache(); clearJenkinsCache(); tracker()?.clearCache(); return { ok: true }; }

  if (path === '/api/fetch') {
    if (fetchJob && !fetchJob.finishedAt) throw httpError(409, 'A fetch is already running.');
    return startFetch(false);
  }

  if (path === '/api/hq/commit') {
    const message = String(b.message ?? '').trim();
    if (!message) throw httpError(400, 'Commit message is empty.');
    return { hash: await commitPlans(HQ, Array.isArray(b.files) ? b.files.map(String) : [], message) };
  }

  if (path === '/api/newsprint') {
    const { n } = sprintPlan(b);
    await launchClaude(HQ, b.prompt, `Sprint ${n} planning`, 'plan');
    return { ok: true };
  }

  const n = Number(b.sprint) || sprints()[0];
  const sprint = loadSprint(n);

  // Resume any session of this sprint (Sessions page) — same rules as the ticket's Sessions tab.
  if (path === '/api/sessions/resume') {
    const id = String(b.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
    const s = allSessions(sprint).find(x => x.id === id);
    if (!s) throw httpError(409, 'Session not found (any more) — reload.');
    if (s.state === 'working') throw httpError(409, 'That session is working right now — resume it once it is waiting.');
    if (!s.cwd || !existsSync(s.cwd)) throw httpError(409, `Its folder is gone: ${s.cwd}`);
    await openTerminal(s.cwd, `${s.keys[0]?.key ?? 'Claude'} (resumed)`, ['-Resume', id]);
    return { ok: true, cwd: s.cwd };
  }

  if (path === '/api/addticket') {
    const plan = addTicketPlan(sprint, b);
    if (!plan.keys.length) throw httpError(400, `Name at least one ticket (e.g. ${projectKey()}-123).`);
    if (String(b.prompt ?? '').includes(plan.placeholder)) throw httpError(400, `The prompt still says ${plan.placeholder} — put the ticket keys in.`);
    await launchClaude(HQ, b.prompt, `${plan.keys[0]} (add to sprint ${n})`, 'plan');
    return { ok: true };
  }

  // Two interactive Claude sessions (ponytail-review, code-review) in a detached worktree at the PR head.
  if (path === '/api/prs/review') {
    const repo = String(b.repo ?? ''), name = reviewName(repo, b.id);
    const clone = (await bitbucketClones()).find(c => c.folder === repo);
    if (!clone) throw httpError(400, `${repo} is not a Bitbucket clone in ${ROOT}.`);
    const pr = (await openPrs(clone.bb)).find(p => String(p.id) === String(b.id));
    if (!pr) throw httpError(409, `${name} is not open (any more) — reload.`);
    const repoPath = join(ROOT, repo), wt = join(ROOT, '_worktrees', `review-${name}`), head = `origin/${pr.source}`;
    await git(repoPath, ['fetch', '--quiet', 'origin', `+refs/heads/${pr.source}:refs/remotes/${head}`, `+refs/heads/${pr.destination}:refs/remotes/origin/${pr.destination}`],
      { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 180_000 });
    await (existsSync(wt) ? git(wt, ['checkout', '--quiet', '--detach', head]) : git(repoPath, ['worktree', 'add', '--quiet', '--detach', wt, head]));
    const commit = (await git(repoPath, ['rev-parse', head])).trim();
    for (const f of [reviewFile(name), ...REVIEW_KINDS.map(k => reviewFile(name, k))]) rmSync(f, { force: true });
    writeFileSync(join(REVIEWS, `${name}.meta.json`), JSON.stringify({ repo, id: pr.id, title: pr.title, url: pr.url, author: pr.author.name,
      source: pr.source, destination: pr.destination, commit, rules: REVIEW_KINDS.join(' + ') }, null, 2));
    const about = `Bitbucket PR #${pr.id} of ${repo} (${pr.source} -> ${pr.destination}, ${pr.url}). This folder is a detached checkout of the PR head; the change is git diff origin/${pr.destination}...HEAD. Read-only review: change no code and post nothing to Bitbucket.`;
    const save = kind => `When the review is done, save it for Sprint HQ as UTF-8 JSON in ${reviewFile(name, kind)}, the only file you write. It is one JSON object (standard JSON, double quotes) with summary (the verdict in one or two sentences) and findings: an array, empty when nothing is wrong, of objects with file (repo-relative path), line (integer line in the new file, or null), severity (blocker, major or minor), category (one word: bug, security, tests, lean ...), issue (what is wrong, with the concrete case), suggested_fix and detected_pattern (a short-slug).`;
    await launchClaude(wt, `/ponytail-review ${about} ${save('ponytail-review')} Severity: Must fix = blocker, Should fix = major, Nice to have = minor.`, `${name} ponytail-review`);
    await launchClaude(wt, `Use the code-review skill to review ${about} ${save('code-review')} Severity: important = major (blocker if it breaks production, loses data or opens a security hole), pre_existing and nit = minor.`, `${name} code-review`);
    return { ok: true, folder: wt };
  }

  // Approve / request changes / decline as the token's user; the user confirmed it in the dialog.
  if (path === '/api/prs/decide') {
    const repo = String(b.repo ?? ''), id = Number(b.id), decision = String(b.decision ?? '');
    if (!PR_DECISIONS.includes(decision) || !(id > 0) || !Number.isInteger(id)) throw httpError(400, 'Needs repo, id and a decision: approve, request-changes or decline.');
    const clone = (await bitbucketClones()).find(c => c.folder === repo);
    if (!clone) throw httpError(400, `${repo} is not a Bitbucket clone in ${ROOT}.`);
    await decidePr(clone.bb, id, decision).catch(e => { throw httpError(502, e.message); });
    return { ok: true };
  }

  // Post a saved review as one PR comment; the user confirmed it in the dialog.
  if (path === '/api/prs/post') {
    const name = reviewName(String(b.repo ?? ''), b.id);
    const review = loadReview(name);
    if (!review) throw httpError(409, `No review of ${name} to post.`);
    // review-pr.ps1 -Post reads <name>.json: give it the merged findings of the review sessions.
    if (REVIEW_KINDS.some(k => existsSync(reviewFile(name, k)))) writeFileSync(reviewFile(name), JSON.stringify({ summary: review.summary, findings: review.findings }, null, 2));
    const run = await (await runReviewScript(String(b.repo), b.id, ['-Post', '-Yes'])).done;
    if (!run.ok) throw httpError(502, run.output.trim().split('\n').slice(-2).join(' ') || 'Posting failed.');
    return { ok: true, url: /Posted: (\S+)/.exec(run.output)?.[1] ?? null };
  }

  const t = sprint.tickets.find(x => x.key === fullKey(b.key));
  if (!t) throw httpError(400, 'Ticket not on this sprint board.');

  if (path === '/api/jenkins/run') {
    const kind = String(b.kind ?? '');
    if (!['artifact', 'deploy'].includes(kind)) throw httpError(400, 'kind must be artifact or deploy.');
    const r = (await ticketRepos(t))[Number(b.repo)];
    if (!r) throw httpError(400, 'Unknown repo.');
    const base = r.state.baseRef?.replace(/^origin\//, '');
    if (!base) throw httpError(409, `${r.name} has no origin base branch — fetch first.`);
    return { ...await runJob(basename(r.path), kind, base), repo: r.name, branch: base };
  }

  if (path === '/api/tracker/comment') {
    if (!trackerConfigured()) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
    const text = String(b.text ?? '').trim();
    if (!text || text.length > 20_000) throw httpError(400, 'Comment must be 1–20000 characters.');
    await tracker().addComment(t.key, text);
    return { ok: true, url: tracker().browseUrl(t.key) };
  }
  if (path === '/api/tracker/transition') {
    if (!trackerConfigured()) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
    const to = (await tracker().statusChoices(t.key)).find(c => c.id === String(b.toStatusId ?? ''));
    if (!to) throw httpError(400, 'Not a transition the workflow offers for this ticket now.');
    await tracker().transition(t.key, to.id);
    return { ok: true, status: to.name };
  }
  const readmePath = join(HQ, `sprint-${n}`, 'README.md');
  const planPath = join(HQ, t.planPath);

  if (path === '/api/ticket/status') {
    if (!STATUSES.includes(b.status)) throw httpError(400, `Status must be one of: ${STATUSES.join(', ')}.`);
    // Compute both edits before writing either, so a conflict leaves both files untouched.
    const plan = t.md ? setPlanStatus(t.md, b.status, b.expect) : null;
    const readme = setReadmeStatus(sprint.readme, t.key, b.status, b.note);
    if (plan) writeFileSync(planPath, plan);
    writeFileSync(readmePath, readme);
    return { ok: true };
  }

  if (path === '/api/ticket/answer') {
    if (!t.md) throw httpError(400, 'No plan file.');
    if (String(b.answer ?? '').length > 4000) throw httpError(400, 'Answer is too long (4000 characters max).');
    writeFileSync(planPath, answerQuestion(t.md, Number(b.index), b.expect, b.answer, today()));
    return { ok: true };
  }

  if (path === '/api/session') {
    const folder = (await sessionFolders(t))[Number(b.folder)];
    if (!folder) throw httpError(400, 'Unknown folder.');
    await launchClaude(folder.path, b.prompt, t.key);
    return { ok: true, folder: folder.path };
  }

  // Remove merged worktrees (+ local branches identical to origin). Re-planned here, never trusted from the page.
  if (path === '/api/cleanup') {
    const want = new Set((Array.isArray(b.repos) ? b.repos : []).map(Number));
    const results = [];
    for (const it of (await cleanupItems(t, sprint)).filter(i => want.has(i.idx))) {
      if (!it.ok) { results.push({ repo: it.repo, ok: false, error: it.reason }); continue; }
      try {
        for (const step of it.steps) await git(it.path, step);
        results.push({ repo: it.repo, ok: true, keptBranch: it.keepBranch });
      } catch (e) { results.push({ repo: it.repo, ok: false, error: e.message.split('\n')[0] }); }
    }
    scanCache = { at: 0, map: null, dirty: new Map() };
    return { results };
  }

  // Resume one of this ticket's sessions (`claude --resume <id>`) in its own folder.
  if (path === '/api/session/resume') {
    const id = String(b.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw httpError(400, 'Not a session id.');
    const s = (sessionsByKey(sprint).get(num(t.key)) ?? []).find(x => x.id === id);
    if (!s) throw httpError(409, 'That session is not linked to this ticket (any more) — reload.');
    if (s.state === 'working') throw httpError(409, 'That session is working right now — resume it once it is waiting.');
    if (!s.cwd || !existsSync(s.cwd)) throw httpError(409, `Its folder is gone: ${s.cwd}`);
    await openTerminal(s.cwd, `${t.key} (resumed)`, ['-Resume', id]);
    return { ok: true, cwd: s.cwd };
  }

  if (path === '/api/worktree') {
    const { r, plan } = await worktreeFor(t, b.repo);
    await git(r.path, plan.args);
    scanCache = { at: 0, map: null, dirty: new Map() };
    return { ok: true, path: plan.path };
  }
  return null;
}

/** POSTs must come from this page: JSON + custom header (forces a CORS preflight we never answer) + same Origin. */
function sameOrigin(req) {
  const origin = req.headers.origin;
  return req.headers['x-hq'] === '1'
    && (req.headers['content-type'] ?? '').startsWith('application/json')
    && (!origin || origin === `http://${req.headers.host}`)
    && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin');
}

async function readJson(req) {
  let s = '';
  for await (const chunk of req) {
    s += chunk;
    if (s.length > 64 << 10) throw httpError(413, 'Request too large.');
  }
  try { return s ? JSON.parse(s) : {}; } catch { throw httpError(400, 'Body is not JSON.'); }
}

// --- live updates: plan or transcript files changed → tell open pages (Server-Sent Events) ---------------
const listeners = new Set();
const timers = new Map();
/** At most one event per kind per `ms`; a steady stream of writes (a running session) still gets through. */
/** For the Sync page: last event sent per kind, and whether each folder watcher runs. */
const eventStats = {};
const watchStats = {};
function changed(kind, ms) {
  if (timers.has(kind)) return;
  timers.set(kind, setTimeout(() => {
    timers.delete(kind);
    eventStats[kind] = Date.now();
    for (const res of listeners) res.write(`data: ${JSON.stringify({ kind })}\n\n`);
  }, ms));
}
function watchDir(dir, match, kind, ms, onMatch) {
  watchStats[kind] = { dir, active: false, error: null };
  try {
    watch(dir, { recursive: true }, (_, f) => { if (f && match(String(f))) { onMatch?.(); changed(kind, ms); } })
      .on('error', e => Object.assign(watchStats[kind], { active: false, error: e.message }));
    watchStats[kind].active = true;
  } catch (e) {
    watchStats[kind].error = e.message;
    console.warn(`Not watching ${dir} (${e.message}) — use Rescan.`);
  }
}
const watchPlans = () => watchDir(HQ, f => /^(sprint-\d+|ref|templates)[\\/]|^(REPOS|CLAUDE)\.md$/.test(f), 'plans', 500, () => sprintCache.clear());
if (existsSync(HQ)) watchPlans();
watchDir(SESSIONS_ROOT, f => f.endsWith('.jsonl'), 'sessions', 5000);
// Reading weeks of transcripts at once blocks the server for many seconds; read them in the background instead.
if (isOn(loadSettings(), 'claude')) warmSessions(Date.now() - 45 * 864e5).then(() => changed('sessions', 0), e => console.warn(`[sessions] background read: ${e.message}`));
if (existsSync(REVIEWS)) watchDir(REVIEWS, f => f.endsWith('.json'), 'reviews', 1000); // the review sessions and /review-pr write here

// --- HTTP ----------------------------------------------------------------
const STATIC = {
  '/': ['public/index.html', 'text/html'],
  '/marked.js': ['node_modules/marked/lib/marked.umd.js', 'text/javascript'],
  '/favicon.svg': ['public/favicon.svg', 'image/svg+xml'],
  '/favicon.ico': ['public/favicon.ico', 'image/x-icon'], // binary: served as bytes, not text
};

const PUBLIC = join(APP, 'public');
const ASSET_TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
/** Shell, UI kit and workspace files under public/ui, public/shell and public/ws; nothing outside public/. */
function assetFile(pathname) {
  if (!/^\/(ui|shell|ws)\//.test(pathname) || !ASSET_TYPES[extname(pathname)]) return null;
  const file = resolve(PUBLIC, '.' + decodeURIComponent(pathname));
  return file.startsWith(PUBLIC + sep) && existsSync(file) ? file : null;
}

/** What workspace routes and summaries get from the server. */
const workspaceCtx = (req, res) => ({
  root: HQ, app: APP, settings: loadSettings(), get env() { return this.settings.env; },
  json: (r, status, body) => r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)),
  readBody: () => readJson(req), api: (path, params = {}) => api(path, new URLSearchParams(params)),
  changed: kind => changed(kind, 0), httpError, req, res, launchClaude,
});

http.createServer(async (req, res) => {
  // Only answer requests addressed to this host (blocks DNS-rebinding pages from reading local repos).
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, 'http://x');
  const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (req.method === 'POST') {
      if (!sameOrigin(req)) { json(403, { error: 'Cross-site request refused.' }); return; }
      if (url.pathname.startsWith('/api/settings')) { json(200, await settingsAction(url.pathname, await readJson(req))); return; }
      const ws = await dispatchWorkspace(req, res, url.pathname, workspaceCtx(req, res));
      if (ws === false) { json(404, { error: 'Not found.' }); return; }
      if (ws) return;
      sprintCache.clear(); // a write must see the plans as they are on disk, and so must the reads right after it
      const result = await action(url.pathname, await readJson(req)).finally(() => sprintCache.clear());
      if (result === null) { res.writeHead(404).end(); return; }
      json(200, result);
      return;
    }
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }).write(': connected\n\n');
      listeners.add(res);
      req.on('close', () => listeners.delete(res));
      return;
    }
    if (url.pathname === '/api/settings') { json(200, await settingsView()); return; }
    if (url.pathname === '/api/settings/repos') { json(200, { repos: repoList().map(r => ({ folder: basename(r.path), label: r.label, path: r.path })), root: ROOT }); return; }
    if (url.pathname === '/api/today') { json(200, await todayFor(workspaceCtx(req, res))); return; }
    const ws = await dispatchWorkspace(req, res, url.pathname, workspaceCtx(req, res));
    if (ws === false) { json(404, { error: 'Not found.' }); return; }
    if (ws) return;
    const asset = assetFile(url.pathname);
    if (asset) { res.writeHead(200, { 'content-type': `${ASSET_TYPES[extname(asset)]}; charset=utf-8`, 'cache-control': 'no-cache' }).end(read(asset)); return; }
    if (STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      if (type === 'image/x-icon') res.writeHead(200, { 'content-type': type }).end(readFileSync(join(APP, file)));
      else res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(read(join(APP, file)));
      return;
    }
    const body = url.pathname.startsWith('/api/') ? await api(url.pathname, url.searchParams) : null;
    if (body === null) { res.writeHead(404).end(); return; }
    res.writeHead(body.error ? 400 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  } catch (e) {
    if (!e.status) console.error(e);
    json(e.status ?? 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Sprint HQ: http://127.0.0.1:${PORT}  (HQ = ${HQ})`));
