// Sprint HQ server: file watchers, agent launching, settings, and the composition of the services in
// lib/services/ into the `app` the routes in lib/routes/ get. Run: node server.mjs  →  http://127.0.0.1:4777
import { createAgents } from './lib/agents/index.mjs';
import { readFileSync, existsSync, watch, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { listSessions, warmSessions, ROOTS } from './lib/sessions.mjs';
import { loadSettings, saveSettings } from './lib/settings.mjs';
import { AGENTS, budgetLimits, agentIds, choices, workspaceFeatures, isOn } from './public/shell/features.js';
import { updateInbox } from './lib/ws/today/routes.mjs';
import { createRouter } from './lib/http/router.mjs';
import { createHttpServer } from './lib/http/server.mjs';
import { ROUTE_GROUPS } from './lib/routes/index.mjs';
import { DEFAULT_TRACKER, trackerForms, trackerTokenName } from './lib/tracker/index.mjs';
import { WIKIS } from './lib/wiki/index.mjs';
import { workspaceDir, keyNum } from './lib/project.mjs';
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
import { addLocalWork } from './lib/services/issue-import.mjs';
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
import { createSprints } from './lib/services/sprints.mjs';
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
import { addTicketPlan, sessionPresets } from './lib/prompts.mjs';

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
  plans.forget();
  scheduler.reset();
}
const servicesReady = applyServices();
const CACHE_MS = 90_000; // open pages repaint every 2 min, so each repaint sees a fresh scan; Rescan forces one

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time
const featureOn = id => isOn(loadSettings(), id);
const claudeOn = () => featureOn('claude');

const gitRepos = createRepoState({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, cacheMs: CACHE_MS, changed: (kind, ms) => changed(kind, ms), httpError });
const { repoList, scans, dirty, ticketRepos, worktreeFor, startFetch } = gitRepos;
const builds = createBuilds({ ci, changed: () => changed('remote', 0) });
const remote = createRemote({ codeHost, ci, httpError, noteBuild: builds.note });
const presets = createPresets({ dir: join(HQ, 'templates', 'presets'), builtinDir: join(APP, 'workspace-template', 'templates', 'presets'), httpError });
const { ciState, withRemotes, openPrComments, ciFailures } = remote;
const { allSessions, sessionsByKey } = createSessionViews({ hq: HQ, agentOn: featureOn, launches: since => agents.list(since) });

const read = p => readFileSync(p, 'utf8');
const num = keyNum;

const plans = createSprints({ hq: HQ, root: () => ROOT, watched: () => watchStats.plans?.active, featureOn, tracker, promptContext: () => promptContext(), today, httpError });
const { sprints, loadSprint, readSprint, sprintForKey, ticketOf } = plans;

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
      ...(featureOn('mcp') && cwd === HQ ? ['-McpFile', mcpFile(HQ, PORT)] : [])]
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

/** What the prompt texts need to know about this instance and its services. */
const promptContext = () => ({ hq: HQ, worktreeRoot: WORKTREE_ROOT, tracker: tracker()?.name ?? null, planningRead: tracker()?.planningRead, ci: ci().name, today: today() });

// Auto-fetch while a page is open (only remote-tracking refs change; branches and working trees never do).
function fetchEvery(s = loadSettings()) {
  const minutes = Number(process.env.HQ_FETCH_MINUTES ?? s.workspaces.gitfetch?.minutes ?? 15);
  return isOn(s, 'gitfetch') && minutes > 0 ? minutes : 0;
}
// With or without a page open: changes are recorded while you are away.
setInterval(() => {
  if (featureOn('sprint') && Date.now() - observer.remoteAt() > (fetchEvery() || 15) * 60_000) observer.run({ remote: true, fresh: true });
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
  plans.forget();
  if (!watchStats.plans?.active) watchPlans();
  return { ...await settingsView(), seeded };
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
    if (!featureOn('sprint')) return;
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
const watchPlans = () => watchDir(HQ, f => /^(sprint-\d+|board|ref|templates)[\\/]|^(REPOS|CLAUDE|AGENTS)\.md$/.test(f), 'plans', 500, () => plans.forget());
if (existsSync(HQ)) watchPlans();
if (existsSync(join(HQ, '.git'))) ensureIgnored(HQ); // workspaces set up before one of these folders existed
const transcriptDirs = Object.values(ROOTS).filter(dir => existsSync(dir));
for (const dir of transcriptDirs.length ? transcriptDirs : [ROOTS.claude]) watchDir(dir, f => f.endsWith('.jsonl'), 'sessions', 5000);
// Reading weeks of transcripts at once blocks the server for many seconds; read them in the background instead.
warmSessions(Date.now() - 45 * 864e5, agentIds.filter(featureOn)).then(() => changed('sessions', 0), e => console.warn(`[sessions] background read: ${e.message}`));
if (existsSync(join(HQ, 'reviews'))) watchDir(join(HQ, 'reviews'), f => f.endsWith('.json'), 'reviews', 1000); // the review sessions and /review-pr write here

// --- routes ----------------------------------------------------------------
const workflow = createWorkflow({ usage, dir: join(HQ, 'workflows'), events, httpError, postTask: () => featureOn('posttask'), testWarnings: () => featureOn('testwarnings') });
const writesOn = () => claudeOn() && featureOn('runs') && budgetLimits(loadSettings().workspaces).writeRunUsd > 0;
const ticketViews = createTicketViews({ writesOn, hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, sprints, codeHost, ci,
  ticketRepos, withRemotes, ciState, sessionsByKey, scanAt: gitRepos.scanAt, events, runsOf: key => headless.list(key),
  ticketBudget: key => budgetLimits(loadSettings().workspaces, key).ticketUsd, workflow, pipelineView: (key, facts) => pipeline.view(key, facts) });
const reviews = createReviews({ dir: join(HQ, 'local-reviews'), on: () => featureOn('diffnotes'), ticketRepos, runsOf: key => headless.list(key), httpError });
const prs = createPrs({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, gitWorkspace: () => loadSettings().instance.gitWorkspace, scans, ticketRepos, codeHost, ci,
  launchAgent: (...args) => agents.open(...args), changed, httpError, workingIn: sprint => allSessions(sprint).filter(s => s.active || s.state === 'working' || s.state === 'unknown').map(s => s.cwd), reviews });
const trackerViews = createTrackerViews({ hq: HQ, tracker, trackerName, trackerConfigured, httpError });
const observer = createObserver({ events, dir: join(HQ, 'events'), sprints, loadSprint, sessionsByKey, ticketRepos, withRemotes, ciState,
  trackerDrift: trackerViews.drift, fetchJob: gitRepos.fetchJob, after: () => pipeline.check() });
servicesReady.then(() => { if (featureOn('sprint')) observer.run({ remote: true }); });
const scheduler = createScheduler({ open: () => listeners.size > 0 && featureOn('sprint'), jobs: [
  { id: 'git', label: 'Git fetch', service: 'git', everyMs: () => fetchEvery() * 60_000, enabled: () => fetchEvery() > 0, run: gitRepos.autoFetch },
  ...createPolls({ verify: (...args) => headless.verify(...args), currentSprint: () => (sprints().length ? loadSprint(sprints()[0]) : null), codeHost, ci,
    trackerConfigured: () => trackerConfigured() && (tracker().capabilities?.sprints !== false || tracker().capabilities?.linkedIssues),
    trackerDrift: trackerViews.drift, prList: prs.prList, ticketRepos, withRemotes, changed: () => changed('remote', 0) }),
  builds.job,
] });
setInterval(() => scheduler.tick(), 5000).unref();
const wikiViews = createWikiViews({ hq: HQ, sprints, trackVersions: () => featureOn('sharingreview'), wiki: services.wiki, defaults: () => loadSettings().workspaces.wiki, httpError });
const contextPack = createContext({ hq: HQ, tracker, trackerConfigured, codeHost, prCommentsOf: remote.prCommentsOf, ciDetail: remote.ciDetail, ci, reviewNotes: reviews.notes });
const flow = createFlow({ events, sprints, loadSprint, waitsOn: () => featureOn('waits'), httpError });
const decisions = createDecisions({ hq: HQ, ticketRepos, httpError, today, audit: () => featureOn('decisionaudit') });
const links = createLinks({ ticketRepos, withRemotes, sessionsByKey, ci, notesFor: key => notesFor(key, loadSettings()), pagesFor: wikiViews.knownPages });

const headless = createHeadless({ usage, buildAsked: builds.expect, redact: services.redact, recoveryStatus: trackerViews.recoveryStatus, writesOn, dir: join(HQ, 'runs'), runsOn: () => featureOn('runs'), agentOptions: key => agents.options(key), requireAgent: id => agents.requireAgent(id), ticketRepos, ciDetail: remote.ciDetail, ci,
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
const pipeline = createPipeline({ dir: join(HQ, 'pipelines'), enabled: () => featureOn('pipeline'), defaults: () => loadSettings().workspaces.pipeline, headless,
  ticketOf,
  factsOf: ticketViews.pipelineFacts, events, changed, httpError });
const worklog = createWorklog({ hq: HQ, ticketRepos, tracker, trackerName, trackerConfigured, httpError,
  sessionsSince: async since => {
    const on = agentIds.filter(featureOn);
    await warmSessions(since, on);
    return [...listSessions(since, { agents: on }), ...agents.activity(since)];
  } });

const agents = createAgents({
  hq: HQ, enabled: featureOn, defaultAgent: () => loadSettings().workspaces.agents?.default,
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

const finder = createSearch({ sessionsSince: (since, options) => listSessions(since, { ...options, agents: agentIds.filter(featureOn) }), notes: () => noteEntries(loadSettings()) });

const findings = createFindings({ dir: join(HQ, 'findings'), on: () => featureOn('findings'), remindersOn: () => featureOn('reminders'), runsOf: key => headless.list(key), redact: services.redact, changed, httpError });

const tasks = createTasks({ usage, ticketRepos, repoList, repairs: headless.list, redact: services.redact,
  receiptFile: join(HQ, '.config', 'task-history.json'), historyEnabled: () => featureOn('taskhistory'), notify(message) {
  const packet = 'data: ' + JSON.stringify(message) + '\n\n';
  for (const res of listeners) if (!res.writableNeedDrain) res.write(packet);
} });
const groupOptions = { root: () => WORKTREE_ROOT,
  headless, ticketRepos, repoList, redact: services.redact,
  busy: (sprint, cwd, key) => tasks.busy(cwd) || agents.conflict([...allSessions(sprint), ...headless.writers()], cwd, key) };
const competition = createCompetition({ ...groupOptions, dir: join(HQ, '.config', 'competitions'), enabled: () => featureOn('competition') });
const delegation = createDelegation({ ...groupOptions, dir: join(HQ, '.config', 'delegation'), enabled: featureOn, readSprint });
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, async () => {
  await Promise.all([tasks.shutdown(), competition.shutdown(), delegation.shutdown()]);
  process.exit(0);
});

const app = {
  competition, delegation,
  tasks,
  builds,
  evidence: createEvidence({ dir: join(HQ, '.config', 'evidence'), tasks, enabled: () => featureOn('taskhistory'), httpError }),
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
  featureOn,
  fetchEvery,
  findings,
  flow,
  measures: createMeasures({ dir: join(HQ, 'measures'), on: () => featureOn('measure'), httpError }),
  calendar: createCalendarView({ calendar: services.calendar, on: () => featureOn('calendar') }),
  capacity: createCapacity({ ticketRepos, slots: () => loadSettings().instance.reviewSlots ?? '', today }),
  replies: createReplies({ dir: join(HQ, 'replies'), on: () => featureOn('replies'), httpError }),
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
  sprintForKey,
  savePrText: prs.savePrText,
  search: (query, n, product) => {
    const sprint = !product && featureOn('sprint') && (n || sprints()[0]);
    return finder.search(query, sprint ? loadSprint(sprint) : null);
  },
  sessionPresets: (t, repos, build, failures, comments, pages, thread, findings) => sessionPresets(t, repos, build, failures, comments, pages, { ...promptContext(), presets: presets.list().filter(p => p.id !== 'posttask' || (isDone(t) && featureOn('posttask'))) }, thread, findings),
  sessionsByKey,
  settingsView,
  setup,
  sprintDay,
  sprintOn: plans.sprintOn,
  sprintPlan: plans.sprintPlan,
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

/** What workspace routes and summaries get from the server. */
const workspaceCtx = request => ({
  ...request,
  repoList, findingTitles: () => findings.on() ? findings.list().map(f => ({ titles: f.titles })) : [],
  root: HQ, app: APP, tracker, trackerConfigured, sprintForKey, settings: loadSettings(), get env() { return this.settings.env; },
  createLocalWork(n, fields, link) {
    const result = addLocalWork(HQ, n, fields, repoList(), link);
    plans.forget();
    changed('plans', 0);
    return result;
  },
  ticketOf: key => {
    if (request.req.method === 'POST') plans.forget();
    return ticketOf(key);
  },
  savePlan(t, md) {
    writeFileSync(join(HQ, t.planPath), md);
    plans.forget();
    changed('plans', 0);
  },
  log: (key, text) => events.append({ kind: 'hq.product.source', key, text }).catch(e => console.warn(`[events] hq.product.source: ${e.message}`)),
  changed: kind => changed(kind, 0), httpError, launchAgent: agents.open,
});

createHttpServer({ app: APP, hq: HQ, router, ready: servicesReady, plans, featureOn, events, listeners, polls: scheduler.status, workspaceCtx, httpError }).listen(PORT, '127.0.0.1', () => {
  // Only once the port is ours: a second start that fails to bind must not replace the running server's secret.
  if (existsSync(HQ)) hooks.writeConfig();
  app.deployments.resume(key => {
    const n = sprintForKey(key);
    return n && loadSprint(n).tickets.find(t => t.key === key);
  }).catch(e => console.warn('[release]', e.message));
  console.log(`Sprint HQ: http://127.0.0.1:${PORT}  (HQ = ${HQ})`);
});
