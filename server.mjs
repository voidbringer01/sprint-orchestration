// Sprint HQ server: composes the services in lib/services/ into the `app` the routes in lib/routes/ get. Run: node server.mjs  →  http://127.0.0.1:4777
import { createAgents } from './lib/agents/index.mjs';
import { createTerminal } from './lib/agents/terminal.mjs';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSessions, warmSessions, ROOTS } from './lib/sessions.mjs';
import { loadSettings } from './lib/settings.mjs';
import { AGENTS, budgetLimits, agentIds, isOn } from './public/shell/features.js';
import { updateInbox } from './lib/ws/today/routes.mjs';
import { createRouter } from './lib/http/router.mjs';
import { createHttpServer } from './lib/http/server.mjs';
import { ROUTE_GROUPS } from './lib/routes/index.mjs';
import { WIKIS } from './lib/wiki/index.mjs';
import { workspaceDir, keyNum } from './lib/project.mjs';
import { ensureBoard, ensureIgnored, syncMcp } from './lib/setup.mjs';
import { createContainer } from './lib/runtime/container.mjs';
import { createUsage } from './lib/runtime/usage.mjs';
import { createEventLog } from './lib/runtime/events.mjs';
import { createLive } from './lib/runtime/live.mjs';
import { createScheduler } from './lib/scheduler.mjs';
import { createTasks } from './lib/services/tasks.mjs';
import { createReviews } from './lib/services/review.mjs';
import { requirementsOf } from './lib/requirements.mjs';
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
import { createSecurityReviews } from './lib/services/security-review.mjs';
import { createProdErrors } from './lib/services/prod-errors.mjs';
import { createRepoGuides } from './lib/services/repo-guides.mjs';
import { createStandup } from './lib/services/standup.mjs';
import { createSettingsViews } from './lib/services/settings.mjs';
import { createSprints } from './lib/services/sprints.mjs';
import { createSprintReview } from './lib/services/sprint-review.mjs';
import { createDelegation } from './lib/services/delegation.mjs';
import { createCompetition } from './lib/services/competition.mjs';
import { createPipeline } from './lib/services/pipeline.mjs';
import { createMeasures } from './lib/services/measures.mjs';
import { createReplies } from './lib/services/replies.mjs';
import { createCalendarView } from './lib/services/calendar.mjs';
import { createProjects } from './lib/services/projects.mjs';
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

const live = createLive({ hq: HQ, roots: ROOTS, on: () => featureOn('sprint'), look: options => observer.run(options), plansChanged: () => plans.forget(), sessionsChanged: () => sessionViews.forget() });
const { changed, listeners } = live;
events.on(event => live.send({ kind: 'event', event }));

const gitRepos = createRepoState({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, cacheMs: CACHE_MS, changed, httpError });
const { repoList, scans, dirty, ticketRepos, worktreeFor, startFetch } = gitRepos;
const builds = createBuilds({ ci, changed: () => changed('remote', 0) });
const remote = createRemote({ codeHost, ci, httpError, noteBuild: builds.note });
const presets = createPresets({ dir: join(HQ, 'templates', 'presets'), builtinDir: join(APP, 'workspace-template', 'templates', 'presets'), httpError });
const { ciState, withRemotes, openPrComments, ciFailures } = remote;
const sessionViews = createSessionViews({ hq: HQ, agentOn: featureOn, launches: since => agents.list(since) });
const { allSessions, sessionsByKey } = sessionViews;

const read = p => readFileSync(p, 'utf8');
const num = keyNum;

const plans = createSprints({ hq: HQ, root: () => ROOT, watched: live.plansWatched, featureOn, tracker, promptContext: () => promptContext(), today, httpError });
const { sprints, loadSprint, readSprint, sprintForKey, ticketOf } = plans;
const settings = createSettingsViews({ hq: HQ, secrets, wikis: WIKIS, check: services.check, ready: servicesReady, applyServices, httpError,
  onSeeded() { hooks.writeConfig(); agents.init(); },
  onReady() { gitRepos.reset(); plans.forget(); live.watchPlans(); } });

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

live.start();
if (existsSync(join(HQ, '.git'))) ensureIgnored(HQ); // workspaces set up before one of these folders existed
// Reading weeks of transcripts at once blocks the server for many seconds; read them in the background instead.
warmSessions(Date.now() - 45 * 864e5, agentIds.filter(featureOn)).then(() => changed('sessions', 0), e => console.warn(`[sessions] background read: ${e.message}`));

// --- routes ----------------------------------------------------------------
const workflow = createWorkflow({ usage, dir: join(HQ, 'workflows'), events, httpError, postTask: () => featureOn('posttask'), testWarnings: () => featureOn('testwarnings') });
const writesOn = () => claudeOn() && featureOn('runs') && budgetLimits(loadSettings().workspaces).writeRunUsd > 0;
const ticketViews = createTicketViews({ writesOn, hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, sprints, codeHost, ci,
  ticketRepos, withRemotes, ciState, sessionsByKey, scanAt: gitRepos.scanAt, events, runsOf: key => headless.list(key),
  ticketBudget: key => budgetLimits(loadSettings().workspaces, key).ticketUsd, workflow, pipelineView: (key, facts) => pipeline.view(key, facts) });
const reviews = createReviews({ dir: join(HQ, 'local-reviews'), on: () => featureOn('diffnotes'), ticketRepos, runsOf: key => headless.list(key).filter(r => r.kind !== 'security' || featureOn('securityreview')), httpError });
const prs = createPrs({ hq: HQ, root: () => ROOT, worktreeRoot: () => WORKTREE_ROOT, gitWorkspace: () => loadSettings().instance.gitWorkspace, scans, ticketRepos, codeHost, ci,
  launchAgent: (...args) => agents.open(...args), changed, httpError, workingIn: sprint => [...allSessions(sprint).filter(s => s.active || s.state === 'working' || s.state === 'unknown'), ...headless.active()].map(s => s.cwd), reviews, requirementsOf: t => requirementsNow(t),
  readsIn: cwd => headless.active().some(r => r.cwd === cwd), securityOf: (...args) => securityReviews.newest(...args) });
const trackerViews = createTrackerViews({ hq: HQ, tracker, trackerName, trackerConfigured, httpError });
const observer = createObserver({ events, dir: join(HQ, 'events'), sprints, loadSprint, sessionsByKey, ticketRepos, withRemotes, ciState,
  trackerDrift: trackerViews.drift, fetchJob: gitRepos.fetchJob, after: () => pipeline.check() });
servicesReady.then(() => { if (featureOn('sprint')) observer.run({ remote: true }); });
const scheduler = createScheduler({ open: () => (listeners.size > 0 || projects.asked()) && featureOn('sprint'), jobs: [
  { id: 'git', label: 'Git fetch', service: 'git', everyMs: () => fetchEvery() * 60_000, enabled: () => fetchEvery() > 0, run: gitRepos.autoFetch },
  ...createPolls({ verify: (...args) => headless.verify(...args), currentSprint: () => (sprints().length ? loadSprint(sprints()[0]) : null), codeHost, ci,
    trackerConfigured: () => trackerConfigured() && (tracker().capabilities?.sprints !== false || tracker().capabilities?.linkedIssues),
    trackerDrift: trackerViews.drift, prList: prs.prList, ticketRepos, withRemotes, changed: () => changed('remote', 0) }),
  builds.job,
  { id: 'errors', label: 'Production errors', service: 'grafana', everyMs: () => 5 * 60_000, enabled: () => featureOn('proderrors') && services.logs().configured(), run: () => prodErrors.look() },
] });
setInterval(() => scheduler.tick(), 5000).unref();
const wikiViews = createWikiViews({ hq: HQ, sprints, trackVersions: () => featureOn('sharingreview'), wiki: services.wiki, defaults: () => loadSettings().workspaces.wiki, httpError });
const contextPack = createContext({ hq: HQ, tracker, trackerConfigured, codeHost, prCommentsOf: remote.prCommentsOf, ciDetail: remote.ciDetail, ci, reviewNotes: reviews.notes });
const requirementsNow = async t => (featureOn('requirements') ? requirementsOf(t, t.md ? {} : await contextPack.ticket(t).catch(e => ({ error: e.message }))) : null);
const flow = createFlow({ events, sprints, loadSprint, waitsOn: () => featureOn('waits'), httpError });
const decisions = createDecisions({ hq: HQ, ticketRepos, httpError, today, audit: () => featureOn('decisionaudit') });
const links = createLinks({ ticketRepos, withRemotes, sessionsByKey, ci, notesFor: key => notesFor(key, loadSettings()), pagesFor: wikiViews.knownPages });

const headless = createHeadless({ usage, buildAsked: builds.expect, redact: services.redact, recoveryStatus: trackerViews.recoveryStatus, writesOn, dir: join(HQ, 'runs'), runsOn: () => featureOn('runs'), agentOptions: key => agents.options(key), requireAgent: id => agents.requireAgent(id), ticketRepos, ciDetail: remote.ciDetail, ci,
  conflict: (sprint, cwd, key) => agents.conflict(allSessions(sprint), cwd, key),
  implementPreset: async (t, r) => {
    const context = await contextPack.write(t, [r], { files: [] });
    const preset = sessionPresets(t, [r], null, [], [], [], { ...promptContext(), presets: presets.list() }).find(p => p.id === 'implement');
    return [preset.prompt, 'Plan:', t.md, ...t.testPlan ? ['Test plan:', t.testPlan] : [], context.error ? '' : read(join(HQ, context.file))].join('\n\n');
  },
  timeoutMs: Number(process.env.HQ_RUN_TIMEOUT_MS) || undefined,
  limits: key => {
    const { workspaces } = loadSettings(), c = workspaces.claude ?? {};
    return { ...budgetLimits(workspaces, key), writeMinutes: Number(c.writeMinutes),
      models: { implement: c.implementModel, triage: c.triageModel, suggest: c.suggestModel, review: c.reviewModel, security: c.securityModel, describe: c.describeModel, standup: c.standupModel ?? 'haiku', guide: c.guideModel, investigate: c.investigateModel } };
  },
  requirementsOf: requirementsNow, securityOn: () => featureOn('securityreview'), reviewThread: prs.reviewThread, diffOf: r => repoDiff(r.scan, r.state), worktreeNow, hasCommit, events, changed, httpError, usageOf: ticketViews.usageOf });
const securityReviews = createSecurityReviews({ on: () => featureOn('securityreview'), prs, headless, httpError });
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
  terminal: createTerminal({ hq: HQ, port: PORT, featureOn, hooksFile: () => hooks.file, httpError }), httpError, changed,
});
if (existsSync(HQ)) agents.init();
const hooks = createHooks({ hq: HQ, app: APP, port: PORT, claudeOn, httpError });

const board = createBoard({ hq: HQ, events, httpError });

const finder = createSearch({ sessionsSince: (since, options) => listSessions(since, { ...options, agents: agentIds.filter(featureOn) }), notes: () => noteEntries(loadSettings()) });

const findings = createFindings({ dir: join(HQ, 'findings'), on: () => featureOn('findings'), remindersOn: () => featureOn('reminders'), runsOf: key => headless.list(key), redact: services.redact, changed, httpError });
const prodErrors = createProdErrors({ dir: join(HQ, 'errors'), on: () => featureOn('proderrors'), logs: services.logs, ticketOf, isDone, repoList, scans, worktreeRoot: () => WORKTREE_ROOT, headless, changed, httpError });

const tasks = createTasks({ usage, ticketRepos, repoList, repairs: headless.list, redact: services.redact,
  receiptFile: join(HQ, '.config', 'task-history.json'), historyEnabled: () => featureOn('taskhistory'), notify: message => live.send(message, { skipBusy: true }) });
const groupOptions = { root: () => WORKTREE_ROOT,
  headless, ticketRepos, repoList, redact: services.redact,
  busy: (sprint, cwd, key) => tasks.busy(cwd) || agents.conflict([...allSessions(sprint), ...headless.writers()], cwd, key) };
const competition = createCompetition({ ...groupOptions, dir: join(HQ, '.config', 'competitions'), enabled: () => featureOn('competition') });
const delegation = createDelegation({ ...groupOptions, dir: join(HQ, '.config', 'delegation'), enabled: featureOn, readSprint });
async function shutdown() {
  await Promise.all([tasks.shutdown(), competition.shutdown(), delegation.shutdown()]);
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, shutdown);
if (process.env.HQ_MAIN_PORT && process.connected) process.once('disconnect', shutdown); // the main project's server ended or removed this one
const projects = createProjects({ hq: HQ, app: APP, port: PORT, httpError });

const app = {
  competition, delegation,
  tasks,
  builds,
  evidence: createEvidence({ dir: join(HQ, '.config', 'evidence'), tasks, enabled: () => featureOn('taskhistory'), httpError }),
  reviews,
  CACHE_MS,
  HQ,
  REVIEWS: prs.REVIEWS,
  addTicketPlan: (sprint, q, guides) => addTicketPlan(sprint, q, { ...promptContext(), guides }),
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
  live,
  mergeInfo: prs.mergeInfo,
  mergePr: prs.merge,
  num,
  observer,
  openPrComments,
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
  prodErrors,
  projects,
  readJsonOr,
  repoGuides: createRepoGuides({ hq: HQ, worktreeRoot: () => WORKTREE_ROOT, repoList, scans, headless, today, redact: services.redact, httpError }),
  repoList,
  resetScans: gitRepos.reset,
  replyTo: prs.replyTo,
  reviewComment: prs.reviewComment,
  reviewName: prs.reviewName,
  reviewNow: prs.reviewNow,
  root: () => ROOT,
  deployments: createDeployments({ ci, events, ticketRepos, runCiJob: remote.runCiJob, httpError, started: builds.started }),
  branchConflicts: gitRepos.branchConflicts,
  lastConflicts: gitRepos.lastConflicts,
  scanAt: gitRepos.scanAt,
  scanSize: gitRepos.scanSize,
  scans,
  sessionFolders: gitRepos.sessionFolders,
  sprintForKey,
  savePrText: prs.savePrText,
  search: (query, n, product) => {
    const sprint = !product && featureOn('sprint') && (n || sprints()[0]);
    return finder.search(query, sprint ? loadSprint(sprint) : null);
  },
  sessionPresets: (t, repos, build, failures, comments, pages, thread, findings) => sessionPresets(t, repos, build, failures, comments, pages, { ...promptContext(), presets: presets.list().filter(p => p.id !== 'posttask' || (isDone(t) && featureOn('posttask'))) }, thread, findings),
  sessionsByKey,
  settingsView: settings.settingsView,
  setup: settings.setup,
  sprintDay,
  sprintOn: plans.sprintOn,
  sprintPlan: plans.sprintPlan,
  sprintSince,
  sprints,
  startFetch,
  securityReviews,
  startReview: prs.startReview,
  testService: settings.testService,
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
  createLocalWork(n, fields, link, examples) {
    const result = addLocalWork(HQ, n, fields, repoList(), link, examples);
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

createHttpServer({ app: APP, hq: HQ, router, ready: servicesReady, plans, featureOn, events, listeners, polls: scheduler.status, projects, workspaceCtx, httpError }).listen(PORT, '127.0.0.1', () => {
  // Only once the port is ours: a second start that fails to bind must not replace the running server's secret.
  projects.startAll();
  if (existsSync(HQ)) hooks.writeConfig();
  app.deployments.resume(key => {
    const n = sprintForKey(key);
    return n && loadSprint(n).tickets.find(t => t.key === key);
  }).catch(e => console.warn('[release]', e.message));
  console.log(`Sprint HQ: http://127.0.0.1:${PORT}  (HQ = ${HQ})`);
});
