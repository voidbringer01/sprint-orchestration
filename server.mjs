// Sprint HQ server: sprint loading, file watchers, agent launching, settings, and the composition of the services in
// lib/services/ into the `app` the routes in lib/routes/ get. Run: node server.mjs  →  http://127.0.0.1:4777
import { createAgents } from './lib/agents/index.mjs';
import http from 'node:http';
import { readFileSync, readdirSync, existsSync, watch, writeFileSync } from 'node:fs';
import { join, dirname, relative, resolve, extname, sep } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseCriteria, parsePlan, parseSprintReadme } from './lib/parse.mjs';
import { listSessions, warmSessions, ROOTS } from './lib/sessions.mjs';
import { resolveRepoPath } from './lib/repos.mjs';
import { loadSettings, saveSettings } from './lib/settings.mjs';
import { AGENTS, budgetLimits, agentIds, choices, workspaceFeatures, isOn } from './public/shell/features.js';
import { dispatch as dispatchWorkspace, todayFor } from './lib/ws/index.mjs';
import { updateInbox } from './lib/ws/today/routes.mjs';
import { createRouter } from './lib/http/router.mjs';
import { ROUTE_GROUPS } from './lib/routes/index.mjs';
import { DEFAULT_TRACKER, trackerForms, trackerTokenName } from './lib/tracker/index.mjs';
import { WIKIS } from './lib/wiki/index.mjs';
import { workspaceDir, keyNum, fullKey, isKanban, sprintDir } from './lib/project.mjs';
import { ensureBoard, ensureIgnored, mcpFile, seedWorkspace, syncMcp } from './lib/setup.mjs';
import { createContainer } from './lib/runtime/container.mjs';
import { createUsage } from './lib/runtime/usage.mjs';
import { createEventLog } from './lib/runtime/events.mjs';
import { createScheduler } from './lib/scheduler.mjs';
import { createTasks } from './lib/services/tasks.mjs';
import { createReviews } from './lib/services/review.mjs';
import { createEvidence } from './lib/services/evidence.mjs';
import { createRepoState } from './lib/services/repos.mjs';
import { createDeployments } from './lib/services/deployments.mjs';
import { createRemote } from './lib/services/remote.mjs';
import { createBuilds } from './lib/services/builds.mjs';
import { createSessionViews, clip, sprintSince, sprintDay, lastBuild } from './lib/services/sessions.mjs';
import { isDone } from './lib/checks.mjs';
import { createTicketViews } from './lib/services/ticket.mjs';
import { createBoard } from './lib/services/board.mjs';
import { createWorkflow } from './lib/services/workflow.mjs';
import { createPrs, readJsonOr } from './lib/services/prs.mjs';
import { addLocalWork, issueLinks } from './lib/services/issue-import.mjs';
import { createTrackerViews } from './lib/services/tracker.mjs';
import { createWikiViews } from './lib/services/wiki.mjs';
import { createContext } from './lib/services/context.mjs';
import { createObserver } from './lib/services/observer.mjs';
import { createPolls } from './lib/services/polls.mjs';
import { createLinks } from './lib/services/links.mjs';
import { createDecisions } from './lib/services/decisions.mjs';
import { createFindings } from './lib/services/findings.mjs';
import { createFlow } from './lib/services/flow.mjs';
import { createHeadless } from './lib/services/headless.mjs';
import { createStandup } from './lib/services/standup.mjs';
import { createSprintReview } from './lib/services/sprint-review.mjs';
import { createDelegation } from './lib/services/delegation.mjs';
import { createCompetition } from './lib/services/competition.mjs';
import { createPipeline } from './lib/services/pipeline.mjs';
import { createMeasures } from './lib/services/measures.mjs';
import { createReplies } from './lib/services/replies.mjs';
import { createCalendarView } from './lib/services/calendar.mjs';
import { createCapacity } from './lib/services/capacity.mjs';
import { createHooks } from './lib/services/hooks.mjs';
import { createPresets } from './lib/services/presets.mjs';
import { createWorklog } from './lib/services/worklog.mjs';
import { hasCommit, repoDiff, worktreeNow } from './lib/git.mjs';
import { notesFor, noteEntries } from './lib/ws/notes/routes.mjs';
import { createSearch } from './lib/services/search.mjs';
import { addTicketPlan, sessionPresets, sprintPrompt } from './lib/prompts.mjs';
import { parseKeys } from './lib/keys.mjs';

const APP = dirname(fileURLToPath(import.meta.url));

try { loadSettings(); } catch (e) {
  console.error(`Sprint HQ cannot start. ${e.message}`);
  process.exit(1);
}

const services = createContainer(process.env.HQ_LEGACY_ENV === 'off' ? { legacyEnv: {} } : {});
const { secrets, codeHost, ci, tracker, trackerName, trackerConfigured } = services;

const HQ = workspaceDir();
const usage = createUsage(join(HQ, 'events', 'usage'));
const events = createEventLog({ dir: join(HQ, 'events') });
let ROOT = HQ, WORKTREE_ROOT = HQ;
const PORT = Number(process.env.PORT ?? 4777);

/** Instance paths, then the integration clients for the active profile. */
async function applyServices(s = loadSettings()) {
  ROOT = process.env.HQ_REPOS_ROOT ?? s.instance.reposRoot ?? join(HQ, '..');
  WORKTREE_ROOT = process.env.HQ_WORKTREES ?? s.instance.worktreesRoot ?? join(ROOT, '_worktrees');
  await services.rebuild(s);
  try { if (existsSync(HQ)) syncMcp(HQ, isOn(s, 'mcp'), PORT); } catch (e) { console.warn(`[mcp] .mcp.json: ${e.message}`); }
  try { if (existsSync(HQ)) ensureBoard(HQ, s.instance); } catch (e) { console.warn(`[board] board/README.md: ${e.message}`); }
  sprintCache.clear();
  scheduler.reset();
}
const servicesReady = applyServices();
const CACHE_MS = 90_000; // open pages repaint every 2 min, so each repaint sees a fresh scan; Rescan forces one

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time
const agentOn = id => isOn(loadSettings(), id);
const claudeOn = () => agentOn('claude');
const exclusionsOn = () => agentOn('exclusions');
const boundaryOn = () => agentOn('boundary');

const gitRepos = createRepoState({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, cacheMs: CACHE_MS, changed: (kind, ms) => changed(kind, ms), httpError });
const { repoList, scans, dirty, ticketRepos, worktreeFor, startFetch } = gitRepos;
const builds = createBuilds({ ci, changed: () => changed('remote', 0) });
const remote = createRemote({ codeHost, ci, httpError, noteBuild: builds.note });
const presets = createPresets({ dir: join(HQ, 'templates', 'presets'), builtinDir: join(APP, 'workspace-template', 'templates', 'presets'), httpError });
const { ciState, withRemotes, openPrComments, ciFailures } = remote;
const { allSessions, sessionsByKey } = createSessionViews({ hq: HQ, agentOn, launches: since => agents.list(since) });

const read = p => readFileSync(p, 'utf8');
// The Kanban board is one folder; the routes still address it as sprint 1.
const sprints = () => (isKanban() ? (existsSync(join(HQ, 'board')) ? [1] : [])
  : (existsSync(HQ) ? readdirSync(HQ) : []).map(d => /^sprint-(\d+)$/.exec(d)?.[1]).filter(Boolean).map(Number).sort((a, b) => b - a));
const num = keyNum;

const ticketOf = key => { const n = app.sprintForKey(key), sprint = n && loadSprint(n); return sprint ? { sprint, t: sprint.tickets.find(t => t.key === key) } : null; };
const sprintCache = new Map(); // n -> parsed sprint; emptied by the plans watcher and before every write
function loadSprint(n) {
  if (!watchStats.plans?.active) return readSprint(n);
  if (!sprintCache.has(n)) sprintCache.set(n, readSprint(n));
  return sprintCache.get(n);
}

function readSprint(n) {
  const dir = join(HQ, sprintDir(n));
  const readme = existsSync(join(dir, 'README.md')) ? read(join(dir, 'README.md')) : '';
  const board = parseSprintReadme(readme);
  const links = issueLinks(HQ), clarify = isOn(loadSettings(), 'clarify'), exclusions = exclusionsOn();
  const tickets = board.tickets.map(t => {
    const file = join(dir, t.planFile ?? `${t.key}.md`);
    const md = existsSync(file) ? read(file) : null;
    const plan = md ? parsePlan(md, { clarify }) : null;
    // Plan paths outside the root (e.g. from before the root moved) point at the same repo under the root.
    if (plan) plan.repos = plan.repos.map(r => ({ ...r, planPath: r.path, path: resolveRepoPath(r.path, ROOT) }));
    const resultFile = join(dir, `${t.key}-post-task.md`);
    const releaseFile = join(dir, `${t.key}-release.md`), testFile = join(dir, `${t.key}-test-plan.md`);
    return { ...t, issueUrl: links[t.key], md, criteria: md && exclusions ? parseCriteria(md) : [], planPath: relative(HQ, file).replace(/\\/g, '/'), plan,
      resultPath: relative(HQ, resultFile).replace(/\\/g, '/'), result: existsSync(resultFile) ? read(resultFile) : null,
      releasePath: relative(HQ, releaseFile).replace(/\\/g, '/'), release: existsSync(releaseFile) ? read(releaseFile) : null,
      prPath: relative(HQ, join(dir, `${t.key}-pr.md`)).replace(/\\/g, '/'),
      testPlanPath: relative(HQ, testFile).replace(/\\/g, '/'), testPlan: existsSync(testFile) ? read(testFile) : null };
  });
  // A Kanban board has no sprint dates: windows such as usage and sessions roll over the last 14 days instead.
  const [start, end] = isKanban() ? [] : board.title.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  return { n, readme, title: board.title, tickets, start, end };
}

// --- start agent sessions --------------------------------------------
const execFileP = promisify(execFile);
const CLAUDE = process.env.HQ_CLAUDE ?? 'claude';
const LAUNCHER = join(APP, 'scripts', 'start-agent.ps1');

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

/** New Windows Terminal window in `cwd` running the launcher script with `args` (-PromptFile or -Resume), plus what HQ adds to that agent: hooks once turned on, its MCP server. */
async function openTerminal(cwd, title, args, agent) {
  const { cli } = agent, [wt, pwsh] = await Promise.all([which('wt.exe'), which('pwsh.exe')]);
  if (!wt) throw httpError(409, 'Windows Terminal (wt.exe) not found.');
  const cliArgs = agent.id !== 'claude'
    ? [agent.id === 'copilot' ? '-Copilot' : '-Codex', cli, ...(agent.demo ? ['-DemoScript', agent.demo] : []),
      ...(isOn(loadSettings(), 'mcp') && cwd === HQ ? ['-McpFile', mcpFile(HQ, PORT)] : [])]
    : [...(existsSync(hooks.file) ? ['-Settings', hooks.file] : []), '-Claude', cli];
  const child = spawn(wt, ['-w', 'new', 'new-tab', '--title', title.replace(/[;\r\n]/g, ' ').slice(0, 120), '-d', cwd,
    pwsh ?? 'powershell.exe', '-NoExit', '-NoProfile', '-File', LAUNCHER, ...args, ...cliArgs],
  { detached: true, stdio: 'ignore', windowsHide: false });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
}

/** The sprint a day (YYYY-MM-DD) belongs to: the newest that had started by then; else the newest. A planned next sprint is not it. */
function sprintOn(day) {
  const all = sprints().map(loadSprint);
  return all.find(s => s.start && s.start <= day) ?? all[0];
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

/** What the prompt texts need to know about this instance and its services. */
const promptContext = () => ({ hq: HQ, worktreeRoot: WORKTREE_ROOT, tracker: tracker()?.name ?? null, planningRead: tracker()?.planningRead, ci: ci().name, today: today() });

/** Wizard form → { n, start, end, keys, notes } (validated) + the planning prompt. */
function sprintPlan(q) {
  const d = nextSprint();
  const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? v : null);
  const n = q.num == null || q.num === '' ? d.n : Number(q.num);
  if (!Number.isInteger(n) || n < 1 || n > 9999) throw httpError(400, 'Sprint number must be a whole number.');
  const start = date(q.start) ?? d.start, end = date(q.end) ?? d.end;
  const keys = parseKeys(q.keys);
  const remoteSprints = tracker()?.capabilities?.sprints !== false;
  const trackerSprint = remoteSprints ? String(q.trackerSprint ?? '').trim().slice(0, 100) : '';
  const notes = String(q.notes ?? '').trim().slice(0, 2000);
  const prompt = sprintPrompt({ n, start, end, keys, notes, trackerSprint, remoteSprints, prev: d.prev }, promptContext());
  return { n, start, end, keys, notes, trackerSprint, remoteSprints, prev: d.prev, exists: sprints().includes(n), prompt };
}

// Auto-fetch while a page is open (only remote-tracking refs change; branches and working trees never do).
function fetchEvery(s = loadSettings()) {
  const minutes = Number(process.env.HQ_FETCH_MINUTES ?? s.workspaces.gitfetch?.minutes ?? 15);
  return isOn(s, 'gitfetch') && minutes > 0 ? minutes : 0;
}
// With or without a page open: changes are recorded while you are away.
setInterval(() => {
  if (isOn(loadSettings(), 'sprint') && Date.now() - observer.remoteAt() > (fetchEvery() || 15) * 60_000) observer.run({ remote: true, fresh: true });
}, 60_000).unref();

const settingsView = async (s = loadSettings()) => ({ ...s, secrets: await secrets.status(s.workspaces.github?.api), workspace: HQ,
  trackers: trackerForms(), wikis: Object.entries(WIKIS).map(([id, w]) => ({ id, label: w.label })) });

async function testService(feature) {
  await servicesReady;
  const result = await services.check(feature);
  if (!result) throw httpError(400, `No test for ${feature}.`);
  return result;
}

/** First start: instance settings, tracker and Jenkins, then the workspace folder (templates, CLAUDE.md, REPOS.md, optional git). */
async function setup(b) {
  const i = b.instance ?? {};
  if (!i.projectKey) throw httpError(400, 'A project key is needed.');
  if (!i.reposRoot || !existsSync(i.reposRoot)) throw httpError(400, `Repos folder ${i.reposRoot || '(empty)'} does not exist.`);
  if (b.mode != null && !choices.some(([id]) => id === b.mode)) throw httpError(400, 'Unknown workspace.');
  const tr = b.tracker ?? {}, jk = b.jenkins ?? {}, bb = b.bitbucket ?? {};
  const token = String(tr.token ?? '').trim();
  const features = { tracker: !!tr.url, jenkins: !!jk.url, bitbucket: !!bb.token };
  if (b.mode) Object.assign(features, workspaceFeatures(b.mode));
  let s = saveSettings({
    instance: { ...i, onboarded: true },
    workspaces: {
      tracker: { type: tr.type || DEFAULT_TRACKER, url: tr.url || null, access: tr.access || null, user: tr.user || null, board: tr.board ? Number(tr.board) : null },
      jenkins: { url: jk.url || null, user: jk.user || null },
      bitbucket: { user: bb.user || null },
    },
    features,
  });
  const seeded = seedWorkspace(HQ, s.instance, { gitInit: b.gitInit !== false });
  hooks.writeConfig();
  agents.init();
  for (const [name, value] of [[trackerTokenName(tr.type), token], ['JENKINS_TOKEN', jk.token], ['BITBUCKET_TOKEN', bb.token]])
    if (value) await secrets.set(name, String(value).trim());
  if (token && s.workspaces.tracker.needsToken) s = saveSettings({}, undefined, trackerTokenName(tr.type));
  await applyServices(s);
  gitRepos.reset();
  sprintCache.clear();
  if (!watchStats.plans?.active) watchPlans();
  return { ...await settingsView(), seeded };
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
  req.setEncoding('utf8'); // a character can be split across two chunks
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
  if (timers.has(kind)) {
    if (ms) return;
    clearTimeout(timers.get(kind));
  }
  timers.set(kind, setTimeout(() => {
    timers.delete(kind);
    eventStats[kind] = Date.now();
    if (!isOn(loadSettings(), 'sprint')) return;
    if (kind === 'git' || kind === 'remote') observer.run({ remote: true });
    else if (kind === 'sessions' || kind === 'plans') observer.run();
    for (const res of listeners) res.write(`data: ${JSON.stringify({ kind })}\n\n`);
  }, ms));
}
events.on(event => { for (const res of listeners) res.write(`data: ${JSON.stringify({ kind: 'event', event })}\n\n`); });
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
const watchPlans = () => watchDir(HQ, f => /^(sprint-\d+|board|ref|templates)[\\/]|^(REPOS|CLAUDE|AGENTS)\.md$/.test(f), 'plans', 500, () => sprintCache.clear());
if (existsSync(HQ)) watchPlans();
if (existsSync(join(HQ, '.git'))) ensureIgnored(HQ); // workspaces set up before one of these folders existed
const transcriptDirs = Object.values(ROOTS).filter(dir => existsSync(dir));
for (const dir of transcriptDirs.length ? transcriptDirs : [ROOTS.claude]) watchDir(dir, f => f.endsWith('.jsonl'), 'sessions', 5000);
// Reading weeks of transcripts at once blocks the server for many seconds; read them in the background instead.
warmSessions(Date.now() - 45 * 864e5, agentIds.filter(agentOn)).then(() => changed('sessions', 0), e => console.warn(`[sessions] background read: ${e.message}`));
if (existsSync(join(HQ, 'reviews'))) watchDir(join(HQ, 'reviews'), f => f.endsWith('.json'), 'reviews', 1000); // the review sessions and /review-pr write here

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

// --- routes ----------------------------------------------------------------
const workflow = createWorkflow({ usage, dir: join(HQ, 'workflows'), events, httpError, postTask: () => isOn(loadSettings(), 'posttask'), testWarnings: () => isOn(loadSettings(), 'testwarnings') });
const writesOn = () => claudeOn() && agentOn('runs') && budgetLimits(loadSettings().workspaces).writeRunUsd > 0;
const ticketViews = createTicketViews({ writesOn, hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, sprints, codeHost, ci,
  ticketRepos, withRemotes, ciState, sessionsByKey, scanAt: gitRepos.scanAt, events, runsOf: key => headless.list(key),
  ticketBudget: key => budgetLimits(loadSettings().workspaces, key).ticketUsd, workflow, pipelineView: (key, facts) => pipeline.view(key, facts) });
const reviews = createReviews({ dir: join(HQ, 'local-reviews'), on: () => isOn(loadSettings(), 'diffnotes'), ticketRepos, runsOf: key => headless.list(key), httpError });
const prs = createPrs({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, gitWorkspace: () => loadSettings().instance.gitWorkspace, scans, ticketRepos, codeHost, ci,
  launchAgent: (...args) => agents.open(...args), changed, httpError, workingIn: sprint => allSessions(sprint).filter(s => s.active || s.state === 'working' || s.state === 'unknown').map(s => s.cwd), reviews });
const trackerViews = createTrackerViews({ hq: HQ, tracker, trackerName, trackerConfigured, httpError });
const observer = createObserver({ events, dir: join(HQ, 'events'), sprints, loadSprint, sessionsByKey, ticketRepos, withRemotes, ciState,
  trackerDrift: trackerViews.drift, fetchJob: gitRepos.fetchJob, after: () => pipeline.check() });
servicesReady.then(() => { if (isOn(loadSettings(), 'sprint')) observer.run({ remote: true }); });
const scheduler = createScheduler({ open: () => listeners.size > 0 && isOn(loadSettings(), 'sprint'), jobs: [
  { id: 'git', label: 'Git fetch', service: 'git', everyMs: () => fetchEvery() * 60_000, enabled: () => fetchEvery() > 0, run: gitRepos.autoFetch },
  ...createPolls({ verify: (...args) => headless.verify(...args), currentSprint: () => (sprints().length ? loadSprint(sprints()[0]) : null), codeHost, ci,
    trackerConfigured: () => trackerConfigured() && (tracker().capabilities?.sprints !== false || tracker().capabilities?.linkedIssues),
    trackerDrift: trackerViews.drift, prList: prs.prList, ticketRepos, withRemotes, changed: () => changed('remote', 0) }),
  builds.job,
] });
setInterval(() => scheduler.tick(), 5000).unref();
const wikiViews = createWikiViews({ hq: HQ, sprints, trackVersions: () => isOn(loadSettings(), 'sharingreview'), wiki: services.wiki, defaults: () => loadSettings().workspaces.wiki, httpError });
const contextPack = createContext({ hq: HQ, tracker, trackerConfigured, codeHost, prCommentsOf: remote.prCommentsOf, ciDetail: remote.ciDetail, ci, reviewNotes: reviews.notes });
const flow = createFlow({ events, sprints, loadSprint, waitsOn: () => isOn(loadSettings(), 'waits'), httpError });
const decisions = createDecisions({ hq: HQ, ticketRepos, httpError, today, audit: () => isOn(loadSettings(), 'decisionaudit') });
const links = createLinks({ ticketRepos, withRemotes, sessionsByKey, ci, notesFor: key => notesFor(key, loadSettings()), pagesFor: wikiViews.knownPages });

const headless = createHeadless({ usage, buildAsked: builds.expect, redact: services.redact, recoveryStatus: trackerViews.recoveryStatus, writesOn, dir: join(HQ, 'runs'), runsOn: () => isOn(loadSettings(), 'runs'), agentOptions: key => agents.options(key), requireAgent: id => agents.requireAgent(id), ticketRepos, ciDetail: remote.ciDetail, ci,
  conflict: (sprint, cwd, key) => agents.conflict(allSessions(sprint), cwd, key),
  implementPreset: async (t, r) => {
    const context = await contextPack.write(t, [r], { files: [] });
    const preset = sessionPresets(t, [r], null, [], [], [], { ...promptContext(), presets: presets.list() }).find(p => p.id === 'implement');
    return [preset.prompt, 'Plan:', t.md, context.error ? '' : read(join(HQ, context.file))].join('\n\n');
  },
  timeoutMs: Number(process.env.HQ_RUN_TIMEOUT_MS) || undefined,
  limits: key => {
    const { workspaces } = loadSettings(), c = workspaces.claude ?? {};
    return { ...budgetLimits(workspaces, key), writeMinutes: Number(c.writeMinutes),
      models: { implement: c.implementModel, triage: c.triageModel, suggest: c.suggestModel, review: c.reviewModel, describe: c.describeModel, standup: c.standupModel ?? 'haiku' } };
  },
  reviewThread: prs.reviewThread, diffOf: r => repoDiff(r.scan, r.state), worktreeNow, hasCommit, events, changed, httpError, usageOf: ticketViews.usageOf });
const pipeline = createPipeline({ dir: join(HQ, 'pipelines'), enabled: () => isOn(loadSettings(), 'pipeline'), defaults: () => loadSettings().workspaces.pipeline, headless,
  ticketOf,
  factsOf: ticketViews.pipelineFacts, events, changed, httpError });
const worklog = createWorklog({ hq: HQ, ticketRepos, tracker, trackerName, trackerConfigured, httpError,
  sessionsSince: async since => {
    const on = agentIds.filter(agentOn);
    await warmSessions(since, on);
    return [...listSessions(since, { agents: on }), ...agents.activity(since)];
  } });

const agents = createAgents({
  hq: HQ, enabled: id => isOn(loadSettings(), id), defaultAgent: () => loadSettings().workspaces.agents?.default,
  ...(process.env.HQ_DEMO_AGENTS === '1' && Object.fromEntries(['codex', 'copilot'].map(id => [id, async () => ({
    ready: true, cli: process.execPath, demo: join(APP, 'scripts', 'demo', `fake-${id}.mjs`), message: `Simulated ${AGENTS[id].short} · no account used`,
  })]))),
  probeClaude: async () => {
    const cli = await which(CLAUDE);
    return { cli, ready: !!cli, message: cli ? 'CLI installed' : 'Claude Code CLI not found. Install it or copy the prompt.' };
  },
  terminal: openTerminal, httpError, changed,
});
if (existsSync(HQ)) agents.init();
const hooks = createHooks({ hq: HQ, app: APP, port: PORT, claudeOn, httpError });

const board = createBoard({ hq: HQ, events, httpError });

const finder = createSearch({ sessionsSince: (since, options) => listSessions(since, { ...options, agents: agentIds.filter(agentOn) }), notes: () => noteEntries(loadSettings()) });

const findings = createFindings({ dir: join(HQ, 'findings'), on: () => isOn(loadSettings(), 'findings'), remindersOn: () => isOn(loadSettings(), 'reminders'), runsOf: key => headless.list(key), redact: services.redact, changed, httpError });

const tasks = createTasks({ usage, ticketRepos, repoList, repairs: headless.list, redact: services.redact,
  receiptFile: join(HQ, '.config', 'task-history.json'), historyEnabled: () => isOn(loadSettings(), 'taskhistory'), notify(message) {
  const packet = 'data: ' + JSON.stringify(message) + '\n\n';
  for (const res of listeners) if (!res.writableNeedDrain) res.write(packet);
} });
const groupOptions = { root: () => WORKTREE_ROOT,
  headless, ticketRepos, repoList, redact: services.redact,
  busy: (sprint, cwd, key) => tasks.busy(cwd) || agents.conflict([...allSessions(sprint), ...headless.writers()], cwd, key) };
const competition = createCompetition({ ...groupOptions, dir: join(HQ, '.config', 'competitions'), enabled: () => agentOn('competition') });
const delegation = createDelegation({ ...groupOptions, dir: join(HQ, '.config', 'delegation'), enabled: agentOn, readSprint });
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, async () => {
  await Promise.all([tasks.shutdown(), competition.shutdown(), delegation.shutdown()]);
  process.exit(0);
});

const app = {
  competition, delegation,
  tasks,
  builds,
  evidence: createEvidence({ dir: join(HQ, '.config', 'evidence'), tasks, enabled: () => isOn(loadSettings(), 'taskhistory'), httpError }),
  reviews,
  CACHE_MS,
  HQ,
  REVIEWS: prs.REVIEWS,
  addTicketPlan: (sprint, q) => addTicketPlan(sprint, q, promptContext()),
  allSessions,
  applyServices,
  changed,
  board,
  boardView: ticketViews.boardView,
  boundaryOn,
  delivered: ticketViews.delivered,
  ciDetail: remote.ciDetail,
  ciFailures,
  decisions,
  cleanupItems: ticketViews.cleanupItems,
  clip,
  contextPack,
  createPr: prs.createPr,
  decide: prs.decide,
  dirty,
  eventStats,
  events,
  exclusionsOn,
  flagReviewsOn: () => agentOn('flagreviews'),
  fetchEvery,
  findings,
  flow,
  measures: createMeasures({ dir: join(HQ, 'measures'), on: () => isOn(loadSettings(), 'measure'), httpError }),
  unblockOn: () => isOn(loadSettings(), 'unblock'),
  wipwarnOn: () => isOn(loadSettings(), 'wipwarn'),
  calendar: createCalendarView({ calendar: services.calendar, on: () => isOn(loadSettings(), 'calendar') }),
  deadlinesOn: () => isOn(loadSettings(), 'deadlines'),
  sharingOn: () => isOn(loadSettings(), 'sharingreview') && isOn(loadSettings(), 'wiki'),
  playbooksOn: () => isOn(loadSettings(), 'playbooks'),
  releaseDraftsOn: () => isOn(loadSettings(), 'releasedrafts'),
  reviewcapOn: () => isOn(loadSettings(), 'reviewcap'),
  capacity: createCapacity({ ticketRepos, slots: () => loadSettings().instance.reviewSlots ?? '', today }),
  waitsOn: () => isOn(loadSettings(), 'waits'),
  replies: createReplies({ dir: join(HQ, 'replies'), on: () => isOn(loadSettings(), 'replies'), httpError }),
  fetchJob: gitRepos.fetchJob,
  agents,
  headless,
  sprintReview: createSprintReview({ hq: HQ, headless, ticketRepos, withRemotes }),
  standup: createStandup({ hq: HQ, events, headless, lastBuild, sessionsByKey, ticketRepos }),
  hooks,
  httpError,
  integrations: services,
  isDone,
  lastBuild,
  linksOf: links.linksOf,
  listeners,
  loadReview: prs.loadReview,
  mergeInfo: prs.mergeInfo,
  mcpOn: () => isOn(loadSettings(), 'mcp'),
  mergePr: prs.merge,
  num,
  observer,
  openPrComments,
  openTerminal,
  openThreads: prs.openThreads,
  treeAt: prs.treeAt,
  pipeline,
  polls: scheduler.status,
  postReview: prs.postReview,
  removeReviews: prs.removeReviews,
  prChanges: prs.prChanges, prFile: prs.prFile, prRead: prs.prRead,
  prInsights: prs.prInsights,
  prDraft: prs.prDraft,
  prList: prs.prList,
  prText: prs.prText,
  presets,
  readJsonOr,
  repoList,
  resetScans: gitRepos.reset,
  replyTo: prs.replyTo,
  reviewComment: prs.reviewComment,
  reviewName: prs.reviewName,
  root: () => ROOT,
  deployments: createDeployments({ ci, events, ticketRepos, runCiJob: remote.runCiJob, httpError, started: builds.started }),
  branchConflicts: gitRepos.branchConflicts,
  lastConflicts: gitRepos.lastConflicts,
  scanAt: gitRepos.scanAt,
  scanSize: gitRepos.scanSize,
  scans,
  sessionFolders,
  sprintForKey: key => sprints().find(m => loadSprint(m).tickets.some(x => x.key === key)),
  savePrText: prs.savePrText,
  search: (query, n, product) => {
    const sprint = !product && isOn(loadSettings(), 'sprint') && (n || sprints()[0]);
    return finder.search(query, sprint ? loadSprint(sprint) : null);
  },
  sessionPresets: (t, repos, build, failures, comments, pages, thread, findings) => sessionPresets(t, repos, build, failures, comments, pages, { ...promptContext(), presets: presets.list().filter(p => p.id !== 'posttask' || (isDone(t) && isOn(loadSettings(), 'posttask'))) }, thread, findings),
  sessionsByKey,
  settingsView,
  setup,
  sprintDay,
  sprintOn,
  sprintPlan,
  sprintSince,
  sprints,
  startFetch,
  startReview: prs.startReview,
  testService,
  threadText: prs.threadText,
  ticketRepos,
  ticketUsageOf: ticketViews.usageOf,
  ticketResults: ticketViews.results,
  ticketView: ticketViews.ticketView,
  timeline: ticketViews.timeline,
  workflow,
  workflowFacts: ticketViews.workflowFacts,
  today,
  trackerName,
  trackerSprints: trackerViews.sprints,
  trackerViews,
  updateInbox: patch => updateInbox(HQ, patch),
  watchStats,
  which,
  wikiViews,
  withRemotes,
  worklog,
  worktreeFor,
};
const router = createRouter(ROUTE_GROUPS.flatMap(group => group(app)));

/**
 * Builds the handler context for the route's scope: the sprint from ?sprint= / body.sprint, the ticket from key.
 * Without a sprint: the newest one, or with `anySprint` the newest whose board has the ticket.
 */
async function resolveRoute(route, input, method) {
  await servicesReady;
  const get = method === 'GET';
  const base = get ? { q: input } : { b: input };
  if (route.scope === 'none') return audited(route, base);
  const key = fullKey(get ? input.get('key') : input.key);
  const withTicket = () => app.sprintForKey(key);
  const n = Number(get ? input.get('sprint') : input.sprint) || (route.anySprint && withTicket()) || sprints()[0];
  if (get && !n) return route.noSprint ? route.noSprint() : { error: 'no sprint-<N> folder in ' + HQ };
  const sprint = loadSprint(n);
  if (route.scope === 'sprint') return audited(route, { ...base, n, sprint });
  const t = sprint.tickets.find(x => x.key === key);
  if (!t) {
    if (get) return { error: 'ticket not on this sprint board' };
    throw httpError(400, 'Ticket not on this sprint board.');
  }
  return audited(route, { ...base, n, sprint, t, readmePath: join(HQ, sprintDir(n), 'README.md'), planPath: join(HQ, t.planPath) });
}

/** Runs the handler; a write whose route has `audit` goes into the event log once it has succeeded. */
async function audited(route, ctx) {
  const result = await route.handler(ctx);
  if (route.method === 'POST' && route.audit) {
    const kind = 'hq.' + route.path.replace(/^\/api\//, '').replace(/\//g, '.');
    const entry = route.audit({ ...ctx, result });
    await events.append({ kind, key: ctx.t?.key, ...(typeof entry === 'string' ? { text: entry } : entry) })
      .catch(e => console.warn(`[events] ${kind}: ${e.message}`));
  }
  return result;
}

/** GET through the route table, for workspace summaries; null when no route matches. */
const apiGet = (path, params = {}) => {
  const hit = router.match('GET', path);
  return hit ? resolveRoute(hit.route, new URLSearchParams(params), 'GET') : null;
};

/** What workspace routes and summaries get from the server. */
const workspaceCtx = (req, res) => ({
  repoList, findingTitles: () => findings.on() ? findings.list().map(f => ({ titles: f.titles })) : [],
  root: HQ, app: APP, tracker, trackerConfigured, sprintForKey: app.sprintForKey, settings: loadSettings(), get env() { return this.settings.env; },
  json: (r, status, body) => r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)),
  readBody: () => readJson(req), api: apiGet,
  createLocalWork(n, fields, link) {
    const result = addLocalWork(HQ, n, fields, repoList(), link);
    sprintCache.clear();
    changed('plans', 0);
    return result;
  },
  ticketOf: key => {
    if (req.method === 'POST') sprintCache.clear();
    return ticketOf(key);
  },
  savePlan(t, md) {
    writeFileSync(join(HQ, t.planPath), md);
    sprintCache.clear();
    changed('plans', 0);
  },
  log: (key, text) => events.append({ kind: 'hq.product.source', key, text }).catch(e => console.warn(`[events] hq.product.source: ${e.message}`)),
  changed: kind => changed(kind, 0), httpError, req, res, launchAgent: agents.open,
});

http.createServer(async (req, res) => {
  // Only answer requests addressed to this host (blocks DNS-rebinding pages from reading local repos).
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) { res.writeHead(403).end(); return; }
  const url = new URL(req.url, 'http://x');
  const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (req.method === 'POST') {
      if (!sameOrigin(req)) { json(403, { error: 'Cross-site request refused.' }); return; }
      const ws = await dispatchWorkspace(req, res, url.pathname, workspaceCtx(req, res));
      if (ws === false) { json(404, { error: 'Not found.' }); return; }
      if (ws) return;
      const hit = router.match('POST', url.pathname);
      if (!hit) { json(404, { error: 'Not found.' }); return; }
      sprintCache.clear(); // a write must see the plans as they are on disk, and so must the reads right after it
      const result = await resolveRoute(hit.route, await readJson(req), 'POST').finally(() => sprintCache.clear());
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
    if (url.pathname === '/api/today') {
      const ctx = workspaceCtx(req, res);
      ctx.product = url.searchParams.get('workspace') === 'product' || !isOn(ctx.settings, 'sprint');
      if (ctx.product) {
        json(200, { ...await todayFor(ctx), recent: [], polls: [] });
        return;
      }
      const day = await events.read({ since: new Date(Date.now() - 864e5).toISOString() });
      const recent = day.filter(e => e.kind !== 'hq.settings.secret').slice(0, 8);
      json(200, { ...await todayFor(ctx), recent, polls: scheduler.status() });
      return;
    }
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
    const hit = url.pathname.startsWith('/api/') ? router.match('GET', url.pathname) : null;
    const body = hit ? await resolveRoute(hit.route, url.searchParams, 'GET') : null;
    if (body === null) { res.writeHead(404).end(); return; }
    res.writeHead(body.error ? 400 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  } catch (e) {
    if (!e.status) console.error(e);
    json(e.status ?? 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  // Only once the port is ours: a second start that fails to bind must not replace the running server's secret.
  if (existsSync(HQ)) hooks.writeConfig();
  app.deployments.resume(key => {
    const n = app.sprintForKey(key);
    return n && loadSprint(n).tickets.find(t => t.key === key);
  }).catch(e => console.warn('[release]', e.message));
  console.log(`Sprint HQ: http://127.0.0.1:${PORT}  (HQ = ${HQ})`);
});
