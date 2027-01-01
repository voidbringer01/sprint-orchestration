import { writes } from './run-kind.js';

export const choices = [['development', 'Development'], ['product', 'Product'], ['both', 'Both (Product and Development)'], ['shared', 'Shared tools only']];
export const workspaceFeatures = mode => ({
  product: mode === 'product' || mode === 'both',
  sprint: mode === 'development' || mode === 'both',
});

export const RUN_MODELS = [['', 'CLI default'], ['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus']];

export const STEP_MODES = { off: ['off', 'Off'], ask: ['ask', 'Ask me'], auto: ['auto', 'Automatic'] };

export const AGENTS = {
  claude: { name: 'Claude Code', short: 'Claude' },
  codex: { name: 'Codex', short: 'Codex' },
  copilot: { name: 'GitHub Copilot CLI', short: 'Copilot' },
};
export const agentIds = Object.keys(AGENTS);
export const agentShort = id => AGENTS[id]?.short ?? 'Agent';

export const budgetSteps = { review: 'Review', security: 'Security review', describe: 'PR description', triage: 'Failed build triage', suggest: 'PR suggestion',
  implement: 'Implementation', fixbuild: 'Build repair', rework: 'PR rework' };

export function budgetLimits({ claude = {}, budgets = {} }, key) {
  const own = budgets[key] ?? {};
  const runUsd = Number(claude.runUsd ?? 10), writeRunUsd = Number(claude.writeRunUsd ?? 25);
  const stepUsd = Object.fromEntries(Object.keys(budgetSteps).map(kind => {
    const base = writes(kind) ? writeRunUsd : runUsd;
    return [kind, base > 0 ? Number(own[kind] ?? claude[kind + 'Usd'] ?? base) : 0];
  }));
  stepUsd.investigate = runUsd > 0 ? Number(claude.investigateUsd ?? Math.min(1, runUsd)) : 0;
  return { runUsd, writeRunUsd, stepUsd, investigateDayUsd: Number(claude.investigateDayUsd ?? 5), ticketUsd: Number(own.ticketUsd ?? claude.ticketUsd ?? 100),
    dayUsd: Number(claude.dayUsd ?? 500), runTicketUsd: Number(claude.runTicketUsd ?? 100) };
}

export const FEATURES = [
  { id: 'workers', group: 'service', default: false, needs: 'delegation', label: 'Coordinated workers', text: 'After research sign-off, assign three isolated Claude writers. Confirm two first and a third separately. Review and test their combined patch before applying.' },
  { id: 'delegation', group: 'service', default: false, needs: 'runs', label: 'Delegated research', text: 'Run two read-only Claude Code investigations from Repos and sign off on one contract after both reports arrive.' },
  { id: 'competition', group: 'service', default: false, needs: 'runs', label: 'Competitive implementation', text: 'Compare two isolated Claude Code implementations on a ticket’s Repos tab. Each uses one write run and both budgets must fit. Testing and applying a patch require separate confirmation.' },
  { id: 'flagreviews', group: 'workspace', default: false, needs: 'sprint', label: 'Feature flags to remove', text: 'Note who removes a temporary feature flag, when to check it and what must be true first. Today reminds you when the date comes. Saved in the release notes of the ticket.' },
  { id: 'diffnotes', group: 'workspace', needs: 'sprint', label: 'Review tools', text: 'Changes keeps which files you read and your notes on lines, sends the notes to an agent session and then shows only what changed since. Pull requests can be compared with the revision you reviewed last. Everything stays on this computer.' },
  { id: 'taskhistory', group: 'workspace', needs: 'sprint', label: 'Local task history', text: 'Keep the last 200 task results across restarts without console output.' },
  { id: 'testwarnings', group: 'workspace', needs: 'sprint', label: 'Test plan warnings', text: 'Keep pending and unreadable results visible until verified or skipped.' },
  { id: 'sharingreview', group: 'workspace', default: false, needs: ['product', 'sprint'], label: 'Sharing review', text: 'Review literal evidence before tracker searches, compare cached wiki pages and prepare a minimal handover.' },
  { id: 'releasedrafts', group: 'workspace', default: false, needs: 'sprint', label: 'Release notes to share', text: 'On Sprint review, draft a changelog and a retrospective, and copy a version of the notes for customers or operators.' },
  { id: 'runreviews', group: 'workspace', default: false, needs: 'runs', label: 'Reviewed runs', text: 'Record matched replay results on the Agents page and inspect repeated misses.' },
  { id: 'decisionaudit', group: 'workspace', default: false, needs: 'sprint', label: 'Decision review', text: 'Review learned notes against newer decisions on the same topic.' },
  { id: 'demand', group: 'workspace', default: false, needs: 'product', label: 'Customer demand', text: 'Group ideas, compare segments, classify returning demand and record consented workaround trials.' },
  { id: 'posttask', group: 'workspace', needs: 'sprint', label: 'Post-completion task', text: 'Add a step after Done. Edit its prompt in Task presets. Each ticket keeps its own Markdown result.' },
  { id: 'playbooks', group: 'workspace', default: false, needs: 'sprint', label: 'Reusable checklists', text: 'Compare completed workflows on the Plan tab and copy shared steps.' },
  { id: 'examples', group: 'workspace', default: false, needs: 'product', label: 'Contract examples', text: 'On a Product idea, write down what should come out for a concrete input. Build locally adds the examples to the test plan of the ticket, and the agent is told to keep your expected results.' },
  { id: 'assumptions', group: 'workspace', default: false, needs: 'product', label: 'Assumptions', text: 'Track owners and due dates for unverified Product assumptions.' },
  { id: 'slices', group: 'workspace', default: false, needs: 'product', label: 'Review draft splits', text: 'Compare a first delivery with deferred work in Product. Accepting a design adds two local drafts.' },
  { id: 'product', group: 'workspace', default: false, label: 'Product', text: 'Product Today and ticket handoff.' },
  { id: 'sprint', group: 'workspace', label: 'Sprint', text: 'Sprint board, tickets, plans, PRs, standup and review from the workspace folder.' },
  { id: 'notes', group: 'workspace', label: 'Notes', text: 'Lists, topics, learning tracks and Quick add (workspace\\notes).' },
  { id: 'vault', group: 'workspace', needs: 'notes', label: 'Vault', text: 'Encrypted logins and tokens inside Notes (DPAPI, workspace\\.config\\vault.bin).' },
  { id: 'findings', group: 'workspace', needs: 'sprint', label: 'Findings inbox', text: 'Keeps problems noticed outside the active ticket, from you, agent sessions, review runs and pull request threads, until you dismiss them or make them local work. Saved only in the workspace folder (findings).' },
  { id: 'reminders', group: 'workspace', default: false, needs: 'findings', label: 'Review reminders', text: 'Keeps a resolved pull request thread as a reminder for the paths you name, and shows it next to those files in later pull requests of the repo, with a link to the thread. It expires when the paths are gone or have other code owners. Saved only in the workspace folder (findings); nothing is sent to the code host.' },

  { id: 'clarify', group: 'workspace', needs: 'sprint', label: 'Clarify requirements', text: 'Ask about vague requirements on a ticket, or let an agent look for them. An answer is kept with the scope it was given for: when the Goal or Acceptance criteria of the plan change, it waits for your review. Written only to the plan.' },

  { id: 'exclusions', group: 'workspace', needs: 'sprint', label: 'Forbidden outcomes', text: 'Adds "Must exclude" lines under the acceptance criteria of a plan, with what checking them found, and asks for one under a criterion with an amount. Off: HQ ignores the lines, and they stay in the plan files.' },

  { id: 'boundary', group: 'workspace', needs: 'exclusions', label: 'Boundary cases', text: 'Suggests the values around a count, a page size or a date range in an acceptance criterion. You confirm what should happen; only then the cases go into the test plan of the ticket, not run yet.' },

  { id: 'requirements', group: 'workspace', default: false, needs: 'sprint', label: 'Requirement check', text: 'An agent review also answers for each acceptance criterion and "Must exclude" line of the ticket: met, not met or cannot tell, with the line that shows it, and lists changes nobody asked for. Works on your branches and on pull requests of the sprint\'s tickets. A ticket without a plan is checked against its description in the tracker. It is an agent\'s reading of the code, not a test result.' },

  { id: 'measure', group: 'workspace', default: false, needs: 'sprint', label: 'Success measures', text: 'Turns the success statement of a ticket into a task to observe, a unit, what counts and a decision. Record a baseline before the change and follow-ups after it: only follow-ups of the same task, unit and what counts are compared with the baseline. Once the release is confirmed, schedule one check-in: a question for an owner on a follow-up date, shown on Today when due and answered solved, not solved or inconclusive, without changing the ticket status. Saved only in the workspace folder (measures).' },

  { id: 'replies', group: 'workspace', default: false, needs: 'sprint', label: 'Replies to requesters', text: 'Once the release of a ticket is confirmed (the ticket is done and release is confirmed separately), draft a reply to the person who asked for it, with where the request came from. One reply per person, never a combined message. HQ never sends it: copy it into your own mail or chat. Saved only in the workspace folder (replies).' },

  { id: 'unblock', group: 'workspace', default: false, needs: 'sprint', label: 'Blocked-by links between tickets', text: 'A plan names what it waits for in a line "- **Blocked by:** KEY, KEY" at its top. Ranks the open questions by how many tickets each answer frees, and the board suggests the next ticket to start: none of its blockers open, its repositories there, highest priority first, then board order, and none while you are at your work in progress limit. The suggestion only opens the start dialog. A ticket reached along two paths counts once; blocked-by lines that go round in a loop show as a cycle and are never suggested. Read only from the plans.' },

  { id: 'wipwarn', group: 'workspace', default: false, needs: 'sprint', label: 'Work in progress warning when starting', text: 'The start dialog warns when starting the ticket would take you past your work in progress limit, or your review limit, and names one ticket that could move instead: one in review first. It is advice: you can still start, and mark it as an incident. That is noted only in the local event log, never in the tracker.' },

  { id: 'deadlines', group: 'workspace', default: false, needs: 'sprint', label: 'Deadlines of prerequisites', text: 'The board works back from each ticket\'s date along its blocked-by lines to the last useful day of every open prerequisite, in working days, as a range. A ticket\'s date is a line "- **Needed by:** 2026-12-18" at the top of its plan, else the sprint end. A prerequisite must be done the waiting ticket\'s "- **Estimate:** 2-3 days" plus its "- **Buffer:** 1 day" before that date. A waiting ticket without an estimate is named, never guessed; a cycle gets no date. Read only from the plans; nothing is written.' },

  { id: 'reviewcap', group: 'workspace', default: false, needs: 'sprint', label: 'Reviewer capacity', text: 'The board compares the pull requests your open tickets will bring with the review slots you typed in per team and weekday (Settings → Project → Board), and the start dialog warns when the ticket\'s team has more pull requests than slots that day. Teams come from the CODEOWNERS of what a ticket\'s branch changes, or for a ticket not started yet from a line "- **Review team:** @acme/data" at the top of its plan. A pull request is expected on the ticket\'s "Needed by" day (else the sprint end) minus its "Buffer", or earlier when a ticket it blocks needs it. A code owner team with no slots typed in counts as having none. Only teams, never a person; read only, nothing is sent.' },

  { id: 'waits', group: 'workspace', default: false, needs: 'sprint', label: 'Waiting reasons', text: 'Mark on a ticket what it waits for (a customer, a decision, CI, a review or other) and when the wait ends. The ticket view and the Flow page then show that time by reason, apart from working time. Time a ticket was blocked with no reason marked shows as unknown; no one is named with a wait. Kept only in the local event log, never sent to the tracker.' },

  { id: 'securityreview', group: 'workspace', default: false, needs: 'runs', label: 'Security review', text: 'A second read-only review of a branch or a pull request that looks only for what an attacker could use: who could do it, how, what they get and the smallest fix. The findings show on the review screen next to those of Review. HQ suggests it when a change touches files such as authentication, permissions, uploads or dependencies, and starts it only when you do. Nothing from it is posted to a pull request.' },
  { id: 'repoguides', group: 'workspace', default: false, needs: 'runs', label: 'Repo guides', text: 'On Repositories, have an agent write one page about a repo from its code: purpose, main parts, how they connect and how to contribute. You read it before it is saved in the workspace folder (ref/repos). HQ compares it with the base branch and suggests on Today to replace it when the code has moved away from it. Planning sessions hear only about guides that still look right.' },

  { id: 'github', group: 'service', default: false, label: 'GitHub', text: 'Pull requests, reviews and build results.',
    fields: [{ path: 'github.api', type: 'text', label: 'API URL', placeholder: 'https://api.github.com', help: 'Empty for github.com. GitHub Enterprise Server: https://<host>/api/v3.' }],
    secret: { name: 'GITHUB_HOST_TOKEN', label: 'Personal access token', help: 'Fine-grained token for the repos: Pull requests (read and write), Contents (read; write to merge), Commit statuses and Checks (read). For GitHub Actions, grant Actions read, or read and write to start workflows. A classic token needs the repo scope.' } },
  { id: 'bitbucket', group: 'service', label: 'Bitbucket', text: 'Pull requests, build links and PR reviews.',
    fields: [{ path: 'bitbucket.user', type: 'text', label: 'Atlassian account email', placeholder: 'leave empty for a repository / workspace access token' }],
    secret: { name: 'BITBUCKET_TOKEN', label: 'API token', help: 'Atlassian API token with scopes, app Bitbucket: read:repository, read:pullrequest, and write:pullrequest to approve or decline (read:user for "requested from me").' } },
  { id: 'sentry', group: 'service', default: false, label: 'Sentry', text: 'Look up new errors by release in Sprint review. Sentry Cloud only.',
    fields: [{ path: 'sentry.organization', type: 'text', label: 'Organization slug' },
      { path: 'sentry.project', type: 'text', label: 'Project slug' },
      { path: 'sentry.repo', type: 'text', label: 'HQ repository (defaults to project slug)' }],
    secret: { name: 'SENTRY_TOKEN', label: 'Read token', help: 'Use a token with event:read for this project.' } },
  { id: 'proderrors', group: 'service', default: false, needs: 'sprint', label: 'Production errors (Grafana)', text: 'Every 5 minutes, while a page is open, HQ reads the error logs through Grafana and shows on Findings only what is new, much louder than before, back after its fix, or an alert that fires. Today gets one row for all of them. No agent runs until you press Investigate. Read only.',
    fields: [
      { path: 'grafana.link', type: 'text', label: 'Explore link of your error logs', placeholder: 'https://grafana.example.com/explore?…', help: 'In Grafana open Explore, choose the OpenSearch or Elasticsearch data source, search for the errors of your services in production only, for example level:ERROR AND environment:production, run it, and copy the whole address of the page.' },
      { path: 'grafana.service', type: 'text', label: 'Field with the service', placeholder: 'service.name' },
      { path: 'grafana.version', type: 'text', label: 'Field with the version', placeholder: 'service.version' },
      { path: 'grafana.message', type: 'text', label: 'Field with the message', placeholder: 'message' },
      { path: 'grafana.stack', type: 'text', label: 'Field with the stack trace', placeholder: 'error.stack_trace' },
      { path: 'grafana.metrics', type: 'text', label: 'Explore link of Prometheus (optional)', placeholder: 'https://grafana.example.com/explore?…', help: 'Any query on the Prometheus data source of the cluster. HQ then shows which pods of the service restarted (needs kube-state-metrics).' },
    ],
    secret: { name: 'GRAFANA_TOKEN', label: 'Service account token', help: 'Grafana → Administration → Service accounts: role Viewer is enough.' } },
  { id: 'jenkins', group: 'service', label: 'Jenkins', text: 'Build results and failure summaries per branch.',
    fields: [
      { path: 'jenkins.url', type: 'text', label: 'URL', placeholder: 'https://jenkins.example.com' },
      { path: 'jenkins.user', type: 'text', label: 'User', help: 'Your Jenkins user ID (the /user/<id>/ part of your profile URL). The jobs per repo are set in the card "Jenkins jobs per repo".' },
    ],
    secret: { name: 'JENKINS_TOKEN', label: 'API token', help: 'Jenkins → your name → Security → API Token.' } },
  { id: 'gitfetch', group: 'service', label: 'Automatic git fetch', text: 'Fetches every repo of the sprint in the background.',
    fields: [{ path: 'gitfetch.minutes', type: 'number', label: 'Every (minutes)', placeholder: '15' }] },
  { id: 'tracker', group: 'service', label: 'Issue tracker', text: 'Ticket status, board vs tracker sprint, posting release info and test results, next sprint\'s tickets.' },
  { id: 'wiki', group: 'service', label: 'Wiki', text: 'Wiki pages linked to tickets; release info and test plans published as pages.',
    fields: [
      { path: 'wiki.type', type: 'select', label: 'Wiki', options: [['confluence', 'Confluence Cloud']], more: 'wikis' },
      { path: 'wiki.url', type: 'text', label: 'URL', placeholder: 'https://wiki.example.com' },
      { path: 'wiki.user', type: 'text', label: 'Account email', placeholder: 'leave empty for a wiki that needs only a token', help: 'Confluence Cloud: the email of your Atlassian account.' },
      { path: 'wiki.space', type: 'text', label: 'Space key for new pages', placeholder: 'e.g. TEAM', help: 'The part after /spaces/ in a page address. The publish dialog starts with it.' },
      { path: 'wiki.parent', type: 'text', label: 'Parent page for new pages', placeholder: 'page address; empty: no parent page', help: 'Confluence Cloud: empty puts new pages under the home page of the space.' },
    ],
    secret: { name: 'WIKI_TOKEN', label: 'API token', help: 'Confluence Cloud: id.atlassian.com → Security → API tokens, without scopes. The Jira Cloud token of the same account works here too.' } },
  { id: 'calendar', group: 'service', default: false, label: 'Calendar', text: 'Today shows your meetings of the day, and the start dialog says when a meeting starts within 30 minutes. Read only, from the subscription link of your calendar; nothing is written to it.',
    secret: { name: 'CALENDAR_URL', label: 'ICS subscription link', help: 'The private iCalendar address of your calendar (https:// or webcal://), e.g. Outlook: Settings → Calendar → Shared calendars → Publish a calendar → ICS; Google Calendar: settings of the calendar → Secret address in iCal format. Anyone with the link can read the calendar: HQ keeps it encrypted like a token and never shows it again.' } },
  { id: 'copilot', group: 'service', default: false, label: 'GitHub Copilot CLI', text: 'Start sessions, read transcripts and track usage with your GitHub Copilot plan. Sign in to Copilot CLI first.' },
  { id: 'codex', group: 'service', label: 'Codex', text: 'Start sessions, read transcripts and track usage with your ChatGPT account or an OpenAI API key.' },
  { id: 'claude', group: 'service', label: 'Claude Code', text: 'Start sessions, read transcripts and track usage with your Claude plan or an Anthropic API key.' },
  // The fields keep the claude.* paths that saved settings already use.
  { id: 'runs', group: 'service', needs: agentIds, label: 'Background runs and budget', text: 'Triage a failed build, suggest a fix for a PR comment, review a branch, write its PR description or reword your standup or sprint review, with any agent that is on.',
    fields: [
      { path: 'claude.runUsd', type: 'number', label: 'Limit per read-only run ($)', placeholder: '10', help: 'Claude Code stops there. Codex and Copilot report no cost and cannot stop at an amount: they end at the time limit, and each run counts with this whole limit. Amounts are API list prices, also with a subscription.' },
      { path: 'claude.runTicketUsd', type: 'number', label: 'Limit for background runs per ticket ($)', placeholder: '100', help: 'Only for tickets without a budget (below). Counts saved runs across all days. Deleting run history resets the total.' },
      { path: 'claude.dayUsd', type: 'number', label: 'Limit for all runs of a day ($)', placeholder: '500', help: 'Set to 0 to turn all background runs off.' },
      { path: 'claude.writeRunUsd', type: 'number', label: 'Limit per write run ($)', placeholder: '25', help: 'Approved Claude Code runs can edit one clean worktree. Review changes before committing. Set to zero to disable writes.' },
      ...Object.entries(budgetSteps).map(([kind, label]) => ({ path: 'claude.' + kind + 'Usd', type: 'number', label: label + ' per run ($)', placeholder: 'Inherit read or write limit', help: 'Zero disables this step. Writes also require a positive write limit.' })),
      { path: 'claude.investigateUsd', type: 'number', label: 'Investigation of a production error per run ($)', placeholder: '1', help: 'Zero turns Investigate off.' },
      { path: 'claude.investigateDayUsd', type: 'number', label: 'Limit for all investigations of a day ($)', placeholder: '5', help: 'Investigate stops at this amount, without a way around it.' },
      { path: 'claude.writeMinutes', type: 'number', label: 'Minutes per write run', placeholder: '20' },
      { path: 'claude.implementModel', type: 'select', label: 'Claude model for write runs', options: RUN_MODELS },
      { path: 'claude.triageModel', type: 'select', label: 'Claude model for Triage', options: RUN_MODELS },
      { path: 'claude.suggestModel', type: 'select', label: 'Claude model for Suggest fix', options: RUN_MODELS },
      { path: 'claude.reviewModel', type: 'select', label: 'Claude model for Review', options: RUN_MODELS },
      { path: 'claude.securityModel', type: 'select', label: 'Claude model for Security review', options: RUN_MODELS },
      { path: 'claude.describeModel', type: 'select', label: 'Claude model for PR description', options: RUN_MODELS },
      { path: 'claude.investigateModel', type: 'select', label: 'Claude model for Investigate', options: RUN_MODELS },
      { path: 'claude.standupModel', type: 'select', label: 'Claude model for Standup and Sprint review', options: [RUN_MODELS[1], RUN_MODELS[0], ...RUN_MODELS.slice(2)], help: 'Rewords a few sentences, so a small model is enough.' },
      { path: 'claude.guideModel', type: 'select', label: 'Claude model for Repo guides', options: RUN_MODELS },
      { path: 'claude.ticketUsd', type: 'number', label: 'Budget per ticket ($)', placeholder: '100', help: 'Zero uses the background-only limit. For the sessions and background runs of a ticket together, this sprint. Amber at 80 %, red above it: sessions still start. Automatic runs stop before going over. Manual runs require confirmation. Estimated from tokens at API list prices.' },
    ] },
  // The first option is the default of lib/pipeline.mjs.
  { id: 'pipeline', group: 'service', needs: 'runs', label: 'Ticket pipeline', text: 'You start each step yourself until you press Automate steps on a ticket. Then HQ starts the next step when the one before it is done, within the limits above: once per repo, one automatic run at a time, and a failed run is not tried again. Ask me puts the step on Today with a button. Failed builds: only ones that fail after you turned it on. At a limit it stops and says so on Today. These are the modes a ticket starts with.',
    fields: [
      { path: 'pipeline.implement', type: 'select', label: 'Implement the plan', options: [STEP_MODES.auto, STEP_MODES.ask, STEP_MODES.off] },
      { path: 'pipeline.testplan', type: 'select', label: 'Write and run the test plan', options: [STEP_MODES.ask, STEP_MODES.off] },
      { path: 'pipeline.review', type: 'select', label: 'Review the branch', options: [STEP_MODES.auto, STEP_MODES.ask, STEP_MODES.off] },
      { path: 'pipeline.fix', type: 'select', label: 'Fix the findings', options: [STEP_MODES.ask, STEP_MODES.off] },
      { path: 'pipeline.describe', type: 'select', label: 'PR description', options: [STEP_MODES.auto, STEP_MODES.ask, STEP_MODES.off] },
      { path: 'pipeline.triage', type: 'select', label: 'Triage a failed build', options: [STEP_MODES.auto, STEP_MODES.ask, STEP_MODES.off], help: 'Automatic triage reads the failure. Repair is a separate option.' },
      { path: 'pipeline.fixbuild', type: 'select', label: 'Repair after triage', options: [STEP_MODES.auto, STEP_MODES.off] },
      { path: 'pipeline.rework', type: 'select', label: 'Apply PR suggestions', options: [STEP_MODES.auto, STEP_MODES.off], help: 'Automatic edits require Claude Code and approval for a specific ticket worktree. Nothing is committed, pushed or posted.' },
    ] },
  { id: 'mcp', group: 'service', needs: agentIds, label: 'HQ tools for agents (MCP)', text: 'Registers Sprint HQ in the workspace .mcp.json for Claude Code and passes it to the Codex and Copilot sessions HQ starts: sessions in the HQ folder can read a ticket, its plan, questions, PR comments and failed build, add an open question to the plan, and save a finding for later.' },

  { id: 'claudeapp', group: 'start', label: 'Claude app', text: 'Starts the Claude desktop app.' },
  { id: 'codexapp', group: 'start', default: false, label: 'Codex app', text: 'Starts the Codex desktop app.' },
  { id: 'trackertab', group: 'start', needs: 'tracker', label: 'Tracker tab', text: 'Opens the issue tracker (its URL from Services → Issue tracker) next to HQ in the browser.' },
];

export const agentsOn = settings => agentIds.some(id => isOn(settings, id));

// Older profiles can have both switches on. Preserve GitHub precedence and remember the last choice while off.
export const codeHostIds = ['bitbucket', 'github'];
export function codeHostChoice(s) {
  if (isOn(s, 'github')) return 'github';
  if (isOn(s, 'bitbucket')) return 'bitbucket';
  return s.workspaces.codehost?.type === 'github' ? 'github' : 'bitbucket';
}

export function codeHostPatch(type, on) {
  return { features: { bitbucket: on && type === 'bitbucket', github: on && type === 'github' }, workspaces: { codehost: { type } } };
}

export const FEATURE_IDS = FEATURES.map(f => f.id);
const byId = new Map(FEATURES.map(f => [f.id, f]));

function featureOf(id) {
  const f = byId.get(id);
  if (!f) throw new Error(`No feature "${id}" in public/shell/features.js.`);
  return f;
}

export const enabled = (features, id) => (featureOf(id).default === false ? features?.[id] === true : features?.[id] !== false);

export const isOn = (settings, id) => {
  const f = featureOf(id);
  return enabled(settings?.features, id) && (!f.needs || [f.needs].flat().some(id => isOn(settings, id)));
};

export const valueAt = (workspaces, path) => path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), workspaces);

export function parseField(type, text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  if (type === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw new Error('Enter a number of 0 or more.');
    return n;
  }
  if (type === 'list') return raw.split(/[\s,]+/).filter(Boolean);
  if (type === 'pairs') {
    return Object.fromEntries(raw.split(/[\s,]+/).filter(Boolean).map(p => {
      const m = /^([\w.-]+)=([\w.:/-]+)$/.exec(p);
      if (!m) throw new Error(`"${p}" is not key=value.`);
      return [m[1], m[2]];
    }));
  }
  return raw;
}

export function showField(type, value) {
  if (value == null) return '';
  if (type === 'list') return value.join(', ');
  if (type === 'pairs') return Object.entries(value).map(([k, v]) => `${k}=${v}`).join(', ');
  return String(value);
}
