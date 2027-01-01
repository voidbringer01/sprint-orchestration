# Sprint HQ — working on this repo

Sprint HQ is a local web app (Node, no build step) for running a sprint with Claude Code, Codex or Copilot CLI. This file is for sessions
that change the app itself. The per-project working rules that the app writes for its users live in
`workspace-template/CLAUDE.md` — a different file; edit that one only when you change what new workspaces get.

## Run and test

```
npm install        # one dependency: marked; oxlint is a dev dependency
npm start          # http://127.0.0.1:4777
npm run doctor     # are the tools the tests need here (Git, PowerShell 7, npm packages)
npm run lint       # oxlint + anti-slop rules (.oxlintrc.json), a few seconds; a warning fails too
npm test           # lint, then node --test, ~2 minutes; must stay green
```

- Node 22+ (ES modules, `node --test`). Windows is the target: Windows Terminal, PowerShell 7, DPAPI.
- To click through a change without touching your own data, start the server with `HQ_WORKSPACE` pointing at a
  scratch folder and `HQ_FETCH_MINUTES=0`. A fresh workspace opens the setup wizard.
- `test/server.test.mjs` runs the real server on a temp copy of `test/fixtures/hq` (a made-up `DEMO` sprint). Use it for
  anything that crosses the HTTP API.

## Layout

```
server.mjs                 composes the services into `app`; when services are rebuilt, what starts with HQ and which jobs poll
lib/                       server-side modules, plain functions; one concern per file
  http/router.mjs          route table matching (method, path with :params, scope)
  http/server.mjs          every request: who may ask (host, same origin), static files, live updates (SSE), then the workspace modules and
                           the route table: a route's scope and switch, the audit line after a write
  routes/<group>.mjs       HTTP routes by area (sprint, planning, sessions, repos, prs, tracker, wiki, today, settings, system,
                           projects: the other projects shown on Today,
                           mcp: what scripts/mcp.mjs reads and the open question it adds, workflow: marks and step scripts,
                           pipeline: turning a ticket's pipeline on and pausing it, findings: the findings inbox,
                           prod-errors: the Production part of the Findings page)
  runtime/container.mjs    composition root: builds the Bitbucket, Jenkins, tracker and wiki clients and the token store from
                           settings + secrets, again on every settings/token change; routes get them as app.services
  runtime/adapters.mjs     loads trackers and wikis kept outside the app (workspace/adapters/<kind>/<id>.mjs) into the
                           registries at start; for vendors that cannot be published (docs/adding-an-adapter.md)
  runtime/events.mjs       the event log: workspace/events/YYYY-MM.jsonl, what HQ saw and did; pushed to pages over SSE
  runtime/live.mjs         live updates: watches the plans, transcripts and reviews; changed(kind, ms) has the observer look again and tells
                           the open pages, at most once per kind per ms; send() writes to every open page (SSE)
  runtime/usage.mjs        usage events for dogfooding: workspace/events/usage/YYYY-MM.jsonl, { at, kind, workflow, attempt } per
                           task, workflow script, agent run and standup: started, retry, completed, failed, cancelled. Never add a
                           key, path, text or error; HQ_USAGE=0 turns it off. An attempt with no outcome: HQ closed first
  observe.mjs              pure diff of two snapshots → events; services/observer.mjs takes the snapshots (events/state.json)
  scheduler.mjs            runs the jobs that poll while a page is open: interval, jitter, backoff, one per service. The jobs:
                           git fetch (server.mjs), tracker, PRs, builds (services/polls.mjs), running builds (services/builds.mjs); no setInterval for a new poll
  project.mjs              workspace path, project key, branch prefixes (written only by the container)
  settings.mjs             workspace/.config/settings.json: instance fields + profiles (features, service fields)
  json-file.mjs            readJson() and writeJson() for the JSON files of the workspace: a missing file has a default, a damaged one throws
  secrets.mjs              DPAPI-encrypted tokens (workspace/.config/secrets.bin); values never leave the server
  setup.mjs                seeds a workspace from workspace-template/; syncMcp() keeps the sprint-hq entry of workspace/.mcp.json
  tracker/                 issue tracker port: index.mjs (interface, registry, drift), one adapter per vendor (jira.mjs)
  code-host/               code host port (branches, PRs, commit statuses): index.mjs, bitbucket.mjs
  ci/                      CI port (jobs per repo, builds, failures): index.mjs, jenkins.mjs
  errors/                  index.mjs: errors per release (sentry.mjs, for Sprint review) and LOGS_PORT, production logs, alerts and restarts
                           (grafana.mjs, read-only; the query comes from an Explore link)
  calendar/                calendar port, read-only (today's events): index.mjs, ics.mjs (an ICS subscription link, kept as the
                           secret CALENDAR_URL); services/calendar.mjs: Today's meetings and the start dialog's next meeting (`calendar` switch)
  wiki/                    wiki port (search, read and write pages as Markdown): index.mjs, confluence.mjs (Cloud);
                           services/wiki.mjs: pages linked to a ticket, their copies for sessions
                           (workspace/wiki-cache/), publishing release info and test plans
  services/projects.mjs    several projects: one workspace folder and one server process each. The first server keeps the list in its
                           .config/projects.json and starts the others (they stop with it); every server reads the list and merges what
                           waits in the others into /api/today, asking them with ?own=1. An item of another project has a `port`; Done and
                           Snooze go to that server. Anything else (search, jobs, events) is still of one project
  services/<name>.mjs      use cases the routes call (repos, remote, sessions, ticket, prs, tracker, worklog, wiki, polls): factories that get
                           their ports and helpers as arguments, never import an adapter or the container
  services/hooks.mjs       live session state from Claude Code hooks: scripts/hq-hook.mjs posts each event to /api/hooks
                           with the per-start secret in .config/hook.json; "Turn on" writes .config/claude-hooks.json,
                           which HQ passes to the sessions it starts (--settings); never writes the user's own settings
  services/settings.mjs    settings as the page sees them (never a token), a test of one service, and the setup wizard's save
  agents/                  the agent CLIs (Claude Code, Codex, Copilot): finding them, launch records, start and resume (terminal.mjs opens the window), one background run
                           of a CLI: arguments, process, what the answer cost (run-cli.mjs). No feature may
                           assume one: take the agent from the dialog (public/ui/agents.js) and say "agent" in texts
  sessions.mjs             reads the transcripts of all three into one session shape
  standup.mjs              the standup: lines to say per ticket and the full report (pure); services/standup.mjs gathers the facts and has a
                           background run reword the lines (run key `standup`, no ticket; only fields HQ has facts for)
  review.mjs               the sprint review: lines to say per ticket, the bar's counts and the report (pure); services/sprint-review.mjs gathers the
                           facts and rewords them with the standup's run kind (run key `sprint-review`)
  services/headless.mjs    background runs with any of the agents in a ticket worktree, time and cost limits, results in
                           workspace/runs/<id>.json. They only read, except `implement`, `fixbuild` and `rework`: Claude Code
                           only, with Edit and Write in one clean worktree. Never give a run a shell or a tool that posts
  services/run-subjects.mjs
                           what a run of each kind is about (build, comment, branch, plan) and its prompt, checked against the worktree as it is now
  services/ci-repairs.mjs  after a `fixbuild` run: did CI pass the repair, and asking CI for that build once (saved before it asks)
  run-rules.mjs            which kinds write, pauses after repeated failures or a provider limit, what the next run may cost (pure)
  requirements.mjs         what an agent review checks one by one: the criteria of the plan (else of the ticket's description) with their "Must exclude"
                           lines, the answer for each, and whether it is out of date (pure; `requirements` switch). A missing answer, or "met" without
                           a line, is "cannot tell"; "not met" is a finding too. Asked by `review` runs and by the code-review session of a pull request.
                           Never mix it with the verdicts of services/evidence.mjs, which come from tests
  security.mjs             what a `security` run answers, as findings that say who, how and impact, "unproven" without them, and put next to the agent
                           review (pure; `securityreview` switch). services/security-review.mjs runs it on a pull request, in the review worktree;
                           for a branch it is an ordinary run. Never put its findings into a comment for the code host
  prompts.mjs              the prompt texts for agent sessions (pure); task presets are filled here from their .md texts
  context.mjs              the context file per ticket for sessions, context/<KEY>.md: limits, clipping, Markdown (pure);
                           services/context.mjs: its readers (plain data, one per section) and writing it
  prices.mjs               API list prices per model (Anthropic, OpenAI), to estimate what session tokens cost (pure)
  workflow.mjs             pure state machine mapping ticket facts to steps from Plan through Done
                           and the optional post-completion task
                           services/workflow.mjs: marks and moves in workspace/workflows/<KEY>.json; steps kept
                           outside the app load from workspace/adapters/workflow/<id>.mjs (docs/workflow.md)
  pipeline.mjs             the ticket pipeline: what the user chose + facts → the state of each step and the background runs that may
                           start (pure); services/pipeline.mjs starts them after each look of the observer and keeps
                           workspace/pipelines/<KEY>.json; each automatic run starts once. Write steps may be automatic only in
                           the worktree approved in the dialog; test plan and fix findings never are (docs/plan-ticket-pipeline.md)
  findings.mjs             problems noticed outside the active ticket: one report, which reports are the same problem, merging
                           (pure); services/findings.mjs keeps them in workspace/findings/<id>.json. They come from the page,
                           the save_finding MCP tool, review runs and open PR threads (by: 'review', id = host/owner/repo/pr/thread, saved once);
                           only the local work dialog makes a ticket of one. A resolved PR thread can become a review reminder
                           (finding.remind: repo, paths, owners; `reminders` switch), shown next to the files it covers in
                           later PRs until its paths leave the target branch or their CODEOWNERS owners change
  prod-errors.mjs          production errors: which log lines are one error, new / much louder by the counts per day of the 14 days before, masking,
                           versions → git names (pure); services/prod-errors.mjs looks every 5 minutes (`proderrors` switch), keeps in
                           workspace/errors/<id>.json only what it showed or you decided on, and starts `investigate` runs (key error-<id>, no
                           ticket, own limits per run and day). No agent takes part in finding or filtering, and none starts by itself
  repo-guide.mjs           a repo's guide, ref/repos/<folder>.md: one page an agent wrote from the code, with the commit it was written from; what of the
                           code moved away from it since, and whether it is replaced too often (pure). services/repo-guides.mjs starts the run
                           (kind `guide`, no ticket, reads the base branch in <worktrees>/guide-<folder>), saves what the user read, and compares
                           with local Git only (`repoguides` switch). Planning prompts name only the guides nothing speaks against
  measure.mjs              a ticket's success measure: statement, task, unit, what counts, decision, baseline and follow-ups;
                           the stored shape is at its top (pure); services/measures.mjs keeps workspace/measures/<KEY>.json.
                           A follow-up is compared only with a baseline of the same task, unit and what counts (`measure` switch).
                           Schedule one check-in (question, owner, date) once the ticket is Done and release evidence
                           is confirmed. Completing the post-completion task does not confirm a release.
                           The answer never changes the ticket's status or workflow. Due check-ins show on Today.
  reply.mjs                after a confirmed release, a draft reply to each person who asked for the ticket (pure);
                           services/replies.mjs keeps workspace/replies/<KEY>.json (`replies` switch). One requester per
                           draft, never a combined message; HQ never sends it, the user copies it
  unblock.mjs              which tickets an answer frees: "- **Blocked by:** KEY, …" at the top of a plan, the distinct
                           tickets reachable downstream, cycles met on the way (pure); GET /api/questions adds them (`unblock` switch).
                           nextTickets(): the ticket to start next (no open blocker, no cycle, repos there; priority, then board
                           order; none at the WIP limit); GET /api/sprint adds it as `next`, and the board's button only opens the start dialog.
                           wipAdvice(): starting a ticket at wipLimit or reviewLimit → the limits reached and one ticket that could move
                           (in review first); GET /api/session adds it as `wip` (`wipwarn` switch). Advice only; an incident is
                           noted in the event log line of the start, nowhere else
                           deadlines(): back from each ticket's date ("- **Needed by:**", else the sprint end) along the links, the last
                           useful day of each open blocker as a range: minus the waiting ticket's "- **Estimate:** 2-3 days" and
                           "- **Buffer:** 1 day", working days; a missing estimate is named, a cycle gets no date; GET /api/sprint
                           adds it as `deadlines` (`deadlines` switch)
  capacity.mjs             reviewer capacity: per CODEOWNERS team and working day, the PRs expected (day: in review = today, else
                           "Needed by" or the sprint end minus "Buffer", earlier when deadlines() says so) against review slots typed in
                           per team and weekday (instance.reviewSlots, "@acme/data: Mon 1, Fri 2"); reviews not taken carry over. Teams only
                           (@org/team), never a person; a team without slots has none. Teams of a ticket: the CODEOWNERS of what its branch
                           changes (services/capacity.mjs), else "- **Review team:**" in its plan (pure). `reviewcap` switch: GET /api/sprint
                           adds `capacity` (board card), GET /api/session adds `review` (start dialog note, next to wipNote)
  risk.mjs                 why a ticket is stuck: workflow facts + logged events → reasons, since when, next tab; the
                           Kanban flow: cycle times from status events, and tickets open longer than 85% of done ones (pure)
  services/presets.mjs     task presets: built-in texts from workspace-template/templates/presets/, replaced or added to
                           by workspace/templates/presets/<id>.md
  handover.mjs             a ticket's handover note as Markdown from the ticket view: status, progress, questions,
                           repos, PRs, builds (pure; no agent)
  flow.mjs                 flow metrics from the event log: per ticket working, waiting for a first review and in review,
                           per sprint the medians of done tickets (pure); services/flow.mjs reads the events, the Flow page shows them.
                           Waits the owner marks (`waits` switch) are hq.ticket.wait / .wait.end events in the event log: a reason
                           (customer, decision, CI, review, other) and a note, never a person; one open at a time. Their time counts
                           apart from the phases; time blocked with no wait marked is "unknown"
  decisions.mjs            a ticket's decision log, docs/decisions/<KEY>.md in each repo it changes, and its learned notes as
                           a ## Learned section of the workspace CLAUDE.md (pure); services/decisions.mjs reads and writes them
  worklog.mjs              pure: a day's sessions and commits → time per ticket; services/worklog.mjs reads them, and posts
                           rows of the Log work dialog on Today to the tracker
  services/sprints.mjs     the sprints as parsed from their folders, kept until forget() while the plans watcher runs; which sprint has a
                           ticket or a day; the plan for the next sprint (the wizard)
  services/board.mjs       the Kanban method (instance.method): one board/ folder that the routes address as sprint 1; done
                           tickets older than keepDoneDays are hidden and, behind a dialog, moved to board/done-YYYY-MM.md
  services/jobs.mjs        the rows of the Jobs drawer (pure): agent runs, working sessions, local tasks, CI builds, git fetch; GET /api/jobs.
                           What waits for the user is not a job, it belongs on Today. public/shell/jobs.js draws them by ticket
  services/builds.mjs      the CI builds HQ has seen, for Jobs: noted on every look at the ticket branches (remote.mjs) plus the jobs HQ
                           started; its scheduler job asks every 30 s, only for builds that run or are due after a push
  services/links.mjs       what belongs to a ticket (branches, PRs, builds, deploy jobs, sessions, notes, wiki pages): use it for a new
                           "linked to this ticket" view instead of gathering the parts again
  keys.mjs                 finding ticket keys in text (branches, paths, titles, typed input): use it, no new key regex
  services/review.mjs      a ticket's change in one repo for the review screen: the worktree as a Git tree in a temporary folder, so new
                           files are in it and the user's index and objects stay as they are (docs/plan-review-screen.md).
                           Read marks (path → blob), notes on lines and the round, the version last reviewed, are in
                           workspace/local-reviews/<KEY>.json, the round's Git objects in local-reviews/<KEY>/<repo>/
                           (`diffnotes` switch). It adds the findings of the newest `review` run of the branch, minus those dismissed
                           or made into a note; the run keeps the text of each finding's line (`code`) to find it again. Notes reach a session only through context/<KEY>.md, sent from the dialog.
                           A pull request has the same screen: services/prs.mjs makes its list and files from the code host's diff, a read mark is a
                           hash of the file's part of it, and local-reviews/<repo>-PR<id>.json keeps marks and the commit last reviewed
  codeowners.mjs           CODEOWNERS files: which owners the changed files have
  patch.mjs                unified diffs: files and lines, how closely a file needs reading (groupOf), the review threads, how much a page shows
  git.mjs, parse.mjs, checks.mjs, edit.mjs
                           parse.mjs: the plan. With the `clarify` switch plan.scope is a hash of its Goal and Acceptance criteria;
                           `ANSWERED (scope <hash>, <date>): …` with another hash is an open question again (question.review)
                           parseCriteria() in parse.mjs has the format of acceptance criteria and their "Must exclude" lines in a
                           plan; a session gets them as t.criteria, empty when the `exclusions` switch is off;
                           a wrong result named for a criterion with an amount (`numeric`) is a "Must exclude" line too
                           addBoundaryCases() in edit.mjs: cases a person confirmed, as ⏳ rows under "### Boundary cases: <criterion>" in the test
                           plan; public/ws/sprint/boundary.js suggests them (pure, in the page). Never write an expected result nobody confirmed.
                           addExamples(): the same rows for the contract examples of a Product idea, when it is built locally (`examples` switch)
  ws/<id>/routes.mjs       workspace modules: handle() for /api/<id>/…, summary() for the Today page
  ws/product/drift.mjs     what changed in a Product brief since a ticket was built locally from it, and taking one change into its plan
                           (pure). What was submitted, and the changes the user dismissed, are in the idea file with the ticket's key
public/                    the page: no framework, no bundler; ES modules served as is
  shell/                   rail, router, breadcrumb (ctx.setTitle(title, parents)), Ctrl+K palette, settings, setup wizard, feature switches (features.js)
                           route() builds the next page hidden while the old one stays: while a page paints it cannot take focus or
                           scroll (use the autofocus attribute); scroll.js keeps the scroll position of each history entry
  ui/kit.js, ui/tokens.css shared components and design tokens
  ws/<id>/                 one folder per workspace: index.js (menu, pages, commands, init) + its pages
  ws/sprint/dialogs/       the sprint's dialogs, one file per area (plan, session, runs, pipeline, sprint, repos, replies, prs, tracker, wiki);
                           shared.js has what they share, and callers import from ws/sprint/dialogs.js
  ws/sprint/review/        the review screen on Changes and on a pull request: view.js (page), code.js (rows, folds, changed words, colours; pure), notes.js
                           (where a note belongs after an edit; pure, the server uses it too)
scripts/mcp.mjs            HQ as an MCP server (stdio) for sessions started in the workspace; imports only node: built-ins
                           and talks to HQ only over HTTP on 127.0.0.1, so it never holds a token
workspace-template/        files a new workspace starts with ({{PROJECT}}, {{BASE}}, … are filled by setup.mjs); except
                           templates/presets/: the built-in task presets, read from the app folder and never copied
test/                      node:test files; fixtures/hq is a fake workspace; contracts/ = port conformance kits
```

## Rules

- **Nothing company- or person-specific.** No real company names, hosts, ticket keys, repo names, people or emails —
  in code, fixtures, docs or commit messages. Use `DEMO-123`, `example.com`, `acme`, made-up names.
- **All runtime data goes under `workspaceDir()`** (lib/project.mjs). Never write to the app folder, `%APPDATA%`,
  OneDrive or the user's home. `workspace/` is git-ignored; never add it, and never commit anything from `.config/`.
- **JSON files of the workspace** go through `lib/json-file.mjs`. Never take a file that does not read for an empty one: the next save
  would replace what the user had. A page that only shows it may leave it out, but must not save then.
- **No hard-coded project key, branch prefix or base branch.** Use `projectKey()`, `fullKey()`, `keyNum()` and
  `branchConfig()` on the server; `pkey()` / `kn()` in `public/ws/sprint/core.js` on the page.
- **Tokens** are read through `secrets.mjs` and handed to clients only in `lib/runtime/container.mjs`; route handlers
  and server helpers use `app.services.bitbucket()`, `.jenkins()`, `.tracker()`, `.wiki()`, never a module-level client or
  `process.env`. A token never goes back to the page, into a log, a prompt or an error message.
- **Every write is behind a dialog** that shows what it writes or runs. Never push, merge or post anything without one.
  The dialog that turns on a ticket's pipeline covers the runs it starts later: it shows their commands, models and
  limits, and the pipeline stops when the model or the limit per run changes. Automatic write runs also need `confirmWrites` and a chosen
  worktree there, and stop when that worktree changes; their edits stay uncommitted. Two exceptions, both in the workspace and both behind the `mcp` switch: an MCP tool call (`/api/mcp/*`; the agent asks
  before it runs one, the route is audited, `ask_question` only adds one line to a git-tracked plan, and `save_finding` only writes `workspace/findings/`), and HQ keeping
  its own `sprint-hq` entry in `.mcp.json`. Nothing that reaches an outside system goes without a dialog.
- **Services are optional.** Every outside system has a feature switch (`public/shell/features.js`); when it is off or
  not configured, its routes answer with `configured: false` and the page shows how to set it up.
- **A feature switch** is one entry in `public/shell/features.js`, with `default: false` when it starts off. Ask for it with `app.featureOn(id)` in a
  route and `isOn(settings, id)` on the page; an id that is not in the list throws, and `test/boundaries.test.mjs` looks for them.
- **A new integration** (issue tracker, code host, CI, wiki) is a new file in `lib/tracker/`, `lib/code-host/`,
  `lib/ci/` or `lib/wiki/` exporting `create<Name>(config)` with the methods listed at the top of that folder's `index.mjs`, registered there,
  plus a test against a fake server (see `test/tracker.test.mjs`) that runs that kind's conformance kit in
  `test/contracts/`. The steps, and how to add a new kind: `docs/adding-an-adapter.md`. Only the folder's `index.mjs` imports an adapter, only
  `lib/runtime/container.mjs` creates one, and nothing else may know which vendor is in use.
- **The demo answers everything.** A feature that calls an outside system or starts a process brings its mock answer (and
  seed data for a new state) in `scripts/demo/mock/<vendor>.mjs` in the same PR; `[mock] unanswered` in the demo is a bug.
- **Screenshots:** retake only the ones your change shows on: `npm run demo:screenshots -- <name> …` (`CONTRIBUTING.md`).
- **Routes** live in `lib/routes/<group>.mjs`: `export default app => [{ method, path, scope, handler }]`. `scope` is
  `none`, `sprint` (handler gets `{ q | b, n, sprint }`) or `ticket` (also `t`, and for POST `readmePath`, `planPath`).
  `feature: '<id>'` answers 409 while that switch is off: use it for a new route instead of a check in the handler.
  Without `sprint` in the query or body it is the newest sprint; a ticket route with `anySprint: true` takes the newest
  sprint whose board has the ticket. GET handlers get the query as `q` (URLSearchParams) and answer `{ error }` for a 400;
  POST handlers get the body as `b` and throw `httpError(status, message)`. A write route has `audit: ctx => text` (ctx + `result`): it goes into the event
  log after the handler succeeds. Server helpers come from `app` (add new ones to the `app` object in
  `server.mjs`); register a new group in `lib/routes/index.mjs`. `test/api-urls.test.mjs` fails for a URL without a route and for a route
  nothing calls: write URLs in the page as literals that start with `/api/`. Keep handlers thin — logic belongs in `lib/services/` (or a pure `lib/` module).
- **Import boundaries** are checked by `test/boundaries.test.mjs`: `public/` never imports server code, pure modules
  (`parse`, `requirements`, `security`, `worklog`, `checks`, `edit`, `standup`, `review`, `prompts`, `context`, `keys`, `codeowners`, `patch`, `observe`, `scheduler`, `http/router`, `prices`, `workflow`, `risk`, `handover`, `decisions`, `flow`, `pipeline`, `findings`, `measure`, `reply`, `unblock`, `capacity`, `run-rules`, `repo-guide`, `prod-errors`) do no I/O, route groups don't import each other.
- **Dependencies:** none beyond `marked` unless there is no reasonable way around it. Use the Node standard library and
  the platform.

## Code style

- Small, plain functions; keep the structure the file already has. The shortest change that fully solves the problem.
- No comments that restate the code. A one-line comment only for a non-obvious why (a workaround, a surprising
  constraint). No JSDoc unless the file already uses it for that function.
- LF line endings (`.gitattributes`), two-space indent, single quotes, semicolons — match the surrounding code.
- New behaviour gets a test; a bug fix gets a test that failed before the fix.
- Commits: one topic per commit, imperative subject (`Add GitLab tracker adapter`), body says why.
