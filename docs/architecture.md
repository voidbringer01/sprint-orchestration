# Sprint HQ architecture — target design

Status: in progress (2026-12). Steps 1–3 are done; the rest describes where the code should go and the steps to get there
without a rewrite.

## 1. Why change

What the code looks like today (measured on `main`):

| Problem | Where | Effect on contributors |
|---|---|---|
| One 1,340-line `server.mjs` holds HTTP routing (53 `if (path === …)` branches), domain logic (ticket ↔ repo ↔ session linking), integration calls, prompt texts, file watchers and background jobs | `server.mjs` | Every change touches the same file; merge conflicts; you must read all of it to change one route |
| Integrations are configured through globals: tokens copied into `process.env`, module-level singletons (`tracker()`, `setRepoJobs`, `setProjectKey`) | `applyServices()`, `lib/jenkins.mjs`, `lib/tracker`, `lib/project.mjs` | Order-dependent startup, tests must juggle env vars, two configs can't coexist |
| Only the tracker has an interface. Bitbucket and Jenkins are called directly from routes | `remoteOf()`, `prList()`, `timeline()` | Adding GitHub or GitLab means editing the server in many places |
| The page mixes fetching, state and HTML strings in one function per page; 49 places call `/api/...` URLs by hand | `public/ws/sprint/*.js` | No API contract; a renamed field breaks pages silently |
| "Workspaces" are half plugins: Notes is a module, Sprint's routes live in `server.mjs`; settings and feature switches are a separate hand-kept list | `lib/ws`, `public/shell/features.js` | No single place that says "this is what a feature contributes" |
| Windows-only pieces (DPAPI, `wt.exe`, `pwsh`) sit inline | `secrets.mjs`, `openTerminal()` | macOS/Linux contributors can't run it |
| Tests are mostly one end-to-end server test | `test/server.test.mjs` | Slow feedback; logic can't be tested without HTTP |

## 2. Requirements

**Functional (unchanged):** sprint board and tickets from markdown plans, repo/branch/worktree state from git, Claude Code
sessions from transcripts, issue tracker, code host (PRs, reviews), CI (builds, jobs), notes and vault, setup wizard,
standup/review reports, write actions behind dialogs.

**Non-functional**
- Single user, local only (`127.0.0.1`). Scale: ~50 repos, ~30 tickets per sprint, thousands of transcript files.
- Board and ticket page answer in < 1 s from warm caches; nothing blocks on a slow outside service (> 2 s → stale data + refresh).
- Tokens never leave the server process; POSTs only from the app's own page (as today).
- Plain files stay the source of truth (markdown plans, JSON notes); no database.

**Constraints**
- Small, volunteer-sized codebase: no build step required to run, one runtime dependency today. A contributor must be able
  to clone, `npm install`, `npm start`.
- Must migrate step by step with green tests after every PR. No rewrite.

**Extension goals (the point of this design)**
1. Add an integration (GitHub, GitLab, Linear, GitHub Actions, another AI agent) by adding files, not by editing core.
2. Add a feature module (a new page group, e.g. "Releases") with its server and UI parts in one folder.
3. Change the UI without touching processing, and the reverse, behind a versioned API contract.
4. Run on macOS/Linux by swapping platform adapters.

## 3. High-level design

Four layers plus a composition root. Dependencies point inwards only.

```
 ┌──────────────────────────── ui/ (browser, static ES modules) ─────────────────────────────┐
 │  shell (router, rail, palette, dialogs)   modules/<id>/ui (pages, views, commands)        │
 │        └──────────── api client (generated from the route table) ── SSE events ───┐       │
 └────────────────────────────────────────────── HTTP /api/v1 ───────────────────────┼───────┘
 ┌──────────────────────────── server/ (Node) ───────────────────────────────────────┼───────┐
 │  http/      router, route table, validation, error mapping, SSE  ◄──────── events ┘       │
 │  modules/<id>/server   routes.mjs (thin)  →  services (use cases)                         │
 │  core/      pure domain: plan/board parsing, checks, status edits, prompts, reports       │
 │  ports/     interfaces: IssueTracker, CodeHost, CI, Agent, Git, WorkspaceStore,           │
 │             SecretStore, Terminal, Clock                                                  │
 │  adapters/  jira, bitbucket, jenkins, claude-code, git-cli, fs-workspace, dpapi, wt …     │
 │  runtime/   composition root (builds adapters from settings), event bus, job runner,      │
 │             cache, file watchers, module loader                                           │
 └───────────────────────────────────────────────────────────────────────────────────────────┘
           ▲ reads/writes                              ▲ calls
     workspace/ (markdown, JSON, .config)        Jira · Bitbucket · Jenkins · git · agent CLIs
```

Rules that keep it this way (checked by a boundary test, see §7):

Product shares the pure grouping rules in `public/ws/product/demand.js` between the browser and the local proposal service. Keep DOM access, storage and network calls outside that module.

| Layer | May import | Must not import |
|---|---|---|
| `core/` | nothing but other `core/` files | Node `fs`/`http`/`child_process`, adapters, runtime |
| `ports/` | `core/` types | anything else |
| `modules/*/server` services | `core/`, `ports/` | adapters, `http/`, other modules' internals |
| `adapters/` | `ports/`, Node, their vendor SDK (if ever) | `core/` internals, services, `http/` |
| `http/` | services through module route tables | adapters |
| `ui/` | `ui/` only, the generated api client | anything in `server/` |

### 3.1 Data flow: opening a ticket

```
ui/modules/sprint/pages/ticket.js
  → api.ticket.get({ sprint, key })                         generated client, typed by JSDoc
  → GET /api/v1/sprint/tickets/:key?sprint=57               route table entry, input validated
  → sprint.services.ticketView({ sprint, key })             use case
      → workspace.readSprint(57)          (WorkspaceStore port, cached, invalidated by plans.changed)
      → git.repoState(repo, key)          (Git port, cached per scan)
      → codeHost.branchStatus(repo, br)   (CodeHost port; 'not-configured' is a normal answer)
      → ci.lastBuild(repo, br)            (CI port)
      → agents.sessionsFor(key)           (Agent port)
      → core.checkTicket(plan, repos)     pure
  ← TicketView JSON (one shape, documented in the route schema)
  → view(ticketView) → HTML
```

### 3.2 Events

One in-process bus (`runtime/events.mjs`), typed topics, forwarded to the page over SSE (`/api/v1/events`):

| Topic | Emitted by | Typical listeners |
|---|---|---|
| `workspace.changed {paths}` | file watcher | sprint cache, UI repaint |
| `sessions.changed` | transcript watcher | agent cache, attention badge |
| `git.changed {repos}` | fetch job, worktree actions | git scan cache |
| `job.progress {id, done, total, state}` | job runner | jobs drawer |
| `settings.changed {modules}` | settings service | composition root rebuilds affected adapters |

Modules subscribe to topics instead of calling each other.

## 4. Deep dive

### 4.1 The module contract (the main extension point)

A module is one folder that contributes to every layer it needs:

```
server/modules/releases/
  module.mjs          manifest: id, title, depends, settings schema, feature switch, routes, summary, jobs, subscriptions
  routes.mjs          route table entries → service calls (no logic)
  services.mjs        use cases; receives ports through ctx
  services.test.mjs   tests with fake ports
ui/modules/releases/
  index.js            menu, pages, commands (today's workspace contract)
  pages/*.js          controller (load data, wire actions) + view (pure data → HTML)
```

```js
// server/modules/releases/module.mjs
export default {
  id: 'releases', title: 'Releases', depends: ['sprint'],
  settings: { schema: { channel: { type: 'text', label: 'Release channel' } } },
  routes: ctx => routes(ctx),                    // [{ method, path, input, output, handler }]
  summary: ctx => todaySummary(ctx),             // card + waiting items for Today
  jobs: { publish: { run: publishRelease } },    // started through the job runner
  on: { 'workspace.changed': ctx => ctx.cache.clear('releases') },
};
```

The module loader reads `server/modules/*/module.mjs` and `ui/modules/*/index.js`. The settings page, feature switches,
Today cards, palette entries and route registration come from the manifests: `public/shell/features.js` stops being a
hand-kept list. Today's Sprint and Notes become the first two modules; Sprint's 53 routes move out of `server.mjs`.

### 4.2 Ports and adapters (integrations)

Each port is a small interface in `server/ports/<name>.mjs` with JSDoc types and a **conformance test kit**
(`test/contracts/<port>.contract.mjs`) every adapter must pass against a fake server. Adapters register in a registry
by kind and id:

```js
// server/adapters/github/index.mjs
export default {
  kind: 'codeHost', id: 'github', label: 'GitHub',
  settings: { url: {...}, owner: {...} }, secrets: ['GITHUB_TOKEN'],
  create: ({ settings, secrets, http, clock }) => createGitHub(...),   // no globals, no process.env
};
```

| Port | Methods (sketch) | Adapters now → later |
|---|---|---|
| `IssueTracker` | `me, sprints, activeSprint, issue, statusChoices, transition, comments, addComment`; optional: `mentions`, `issueTypes, createIssue`, `worklogs, addWorklog` | jira → linear, github-issues, gitlab |
| `CodeHost` | `repoOf(remoteUrl), branchLinks, branchStatus, openPrs, prComments, prDiff, replyComment, prActivity, decidePr, defaultReviewers, createPr, mergeState, mergePr` | bitbucket → github, gitlab |
| `CI` | `branchJob, lastBuild, jobBuilds, buildFailure, runJob(repo, kind, branch)` | jenkins → github-actions, gitlab-ci |
| `Agent` | `listSessions(since), sessionState, keysOf(session), usage, launch(cwd, prompt, mode), resume(id)`, headless runs (`lib/services/headless.mjs`), live state from Claude Code hooks (`lib/services/hooks.mjs`, `scripts/hq-hook.mjs` → `POST /api/hooks`); sessions call back into HQ over MCP (`scripts/mcp.mjs` → `/api/mcp/*`) | claude-code, codex, copilot |
| `Git` | `scan(repo), repoState, diff, fetchAll, worktreeAdd/Remove, commitsSince, log` | git-cli |
| `WorkspaceStore` | `readSprint, sprints, readPlan, writePlan(expectVersion), repos, planChanges, commitPlans` | fs-markdown |
| `SecretStore` | `get, set, status` | dpapi (Windows) → macOS keychain, libsecret, encrypted file |
| `Terminal` | `open(cwd, title, command)` | windows-terminal → macOS Terminal, gnome-terminal |

The composition root (`runtime/container.mjs`) builds one instance per configured adapter from settings + secrets and
rebuilds only the affected ones on `settings.changed`. Services get them through `ctx.ports`; tests pass fakes.

**Errors** are values with a kind, not ad-hoc messages: `{ kind: 'not-configured' | 'auth' | 'forbidden' | 'not-found'
| 'unavailable' | 'conflict' | 'invalid', message, service }`. The HTTP layer maps them to status codes (not-configured,
auth, forbidden, conflict → 409; not-found → 404; unavailable → 502; invalid → 400); the UI shows one consistent state per kind ("Set up GitHub in Settings", "Token rejected", "Try again").

### 4.3 HTTP API

- One router with a **route table**: `{ method, path: '/sprint/tickets/:key', input: schema, output: schema, handler }`.
  Schemas are plain objects checked by a ~60-line validator in `http/validate.mjs` (no dependency). Invalid input → 400
  before any handler runs.
- Versioned under `/api/v1`; the current paths stay as aliases until the UI has moved.
- `GET /api/v1/_routes` returns the route table (paths, inputs, outputs) — the contract. A script turns it into
  `ui/api/client.js` (`api.sprint.tickets.get(...)`) with JSDoc types, so the UI never builds URLs by hand. Generated
  file is committed; a test fails when it is out of date.
- Writes keep today's guards: same-origin + `x-hq` header, optimistic `expect` values for plan edits → `conflict`.
- Long work (fetch all, reviews, Jenkins runs) goes through the job runner: `POST` returns `{ jobId }`, progress comes as
  `job.progress` events. No route holds a request open for a slow outside call.

### 4.4 UI

Stays framework-free and build-free (ES modules served as files), with three rules:

1. **Controller / view split** per page: `load(ctx) → data`, `view(data) → HTML string` (pure, unit-testable with
   `node --test`), `actions` wired by `data-act` like today.
2. **Only the generated api client talks to the server.** A small store per module keeps the last data and repaints on
   events.
3. **Shared components** in `ui/kit/` (chips, cards, tables, dialogs, forms from a settings schema).

The UI folder can then be replaced or rebuilt (e.g. with Preact or Lit later) without touching the server, because the
contract is the route table.

### 4.5 Storage and caching

- Plain files stay the source of truth. `WorkspaceStore` is the only code that knows file names and the markdown
  formats (via `core/parse`), so changing the plan format is one adapter + parser change.
- `runtime/cache.mjs`: one keyed cache with TTL, stale-while-revalidate and tag invalidation (`invalidate('git:repoA')`)
  replaces the nine hand-written caches (server, git, Bitbucket, Jenkins ×2, sessions ×2, tracker). Event topics drive invalidation.
- Expensive scans (transcripts) stay off the main thread (`offthread.mjs` becomes part of `runtime/`).

### 4.6 Proposed tree

```
server/
  main.mjs                    starts runtime + http (today's server.mjs, ~80 lines)
  http/      router.mjs validate.mjs errors.mjs sse.mjs static.mjs
  runtime/   container.mjs events.mjs jobs.mjs cache.mjs watch.mjs modules.mjs offthread.mjs
  core/      parse.mjs checks.mjs edit.mjs standup.mjs review.mjs prompts.mjs keys.mjs
  ports/     tracker.mjs code-host.mjs ci.mjs agent.mjs git.mjs workspace.mjs secrets.mjs terminal.mjs
  adapters/  jira/ bitbucket/ jenkins/ claude-code/ git-cli/ fs-workspace/ dpapi/ windows-terminal/
  modules/   sprint/ notes/ vault/ setup/ settings/ today/
ui/
  index.html  shell/  kit/  api/client.js (generated)  modules/sprint/ modules/notes/ …
workspace-template/
test/
  contracts/  (port conformance kits)   boundaries.test.mjs   e2e/ (today's server test)
docs/        architecture.md  adding-an-adapter.md  adding-a-module.md
```

## 5. Scale and reliability

The load is one person, so "scale" means **codebase scale and slow neighbours**, not traffic:

- **Slow or down services** never block a page: every port call goes through the cache with a timeout budget; the page
  gets stale data plus `stale: true` and repaints on the next event. Today's Today page already does this ad hoc.
- **Large workspaces** (100+ repos): git scans are per repo, cached, refreshed in the background; the board asks only
  for the repos of the sprint's tickets.
- **Crash safety:** writes are atomic (temp file + rename, as settings already do) and guarded by `expect` versions.
- **Observability:** `/api/v1/_health` lists each adapter's state (configured, last success, last error, request count)
  — today's Sync page reads it; a `--verbose` flag logs every port call with timing.

## 6. Trade-offs

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Framework | none, build-free | React/Vue + bundler | Clone-and-run, no toolchain; the API contract lets the UI move to a framework later in one place |
| Repo shape | one package, folders + boundary test | npm workspaces (`packages/core`, `packages/server`, …) | Same separation with no tooling; switch to workspaces when an adapter needs its own dependencies |
| Schemas | small in-house validator + JSDoc | Zod / TypeScript | Zero dependencies; TypeScript via JSDoc + `tsc --noEmit` can be added as an optional check |
| Extension loading | folders discovered at start | npm-installed plugins | Contributions land in this repo and get reviewed; external plugins can come later on the same manifest |
| Storage | markdown/JSON files | SQLite | Files are what agent sessions read and write; a DB would split the truth |
| Process model | one Node process, worker for scans | separate API and worker processes | Single-user local tool; a job runner gives the same isolation without IPC |
| Migration | strangler, route by route | rewrite | Keeps a working app and green tests after every PR |

## 7. Migration plan

Each step is one or a few PRs, behaviour unchanged, `npm test` green. Steps 1–3 unlock most contributor value.

| Step | Change | Done when |
|---|---|---|
| 1 ✅ | **Router + route table.** `lib/http/router.mjs`; the 51 handlers moved unchanged from `server.mjs` into `lib/routes/<group>.mjs` (8 groups), resolved by scope in `resolveRoute()`; `test/boundaries.test.mjs` checks forbidden imports. Folders move to `server/` together with the module manifests (step 4). | Done: `server.mjs` 1,338 → 963 lines, no `if (path === …)` |
| 2 ✅ | **Composition root, no globals.** `lib/runtime/container.mjs` builds the Bitbucket, Jenkins and tracker clients and the token store from settings + secrets and builds them anew on every settings or token change; `createBitbucket()` / `createJenkins()` take config objects and own their cache and stats; routes reach them through `app.services`. Project key and branch prefixes stay one object in `lib/project.mjs`, written only by the container (`setInstance`), because ~20 pure helpers and prompt builders read them. The legacy Windows-environment token fallback (`readUserEnv`, Settings > Import) lives in the container only; `HQ_LEGACY_ENV=off` turns it off (tests). `test/boundaries.test.mjs` checks that routes don't import integration modules, only the container builds clients, and nothing writes `process.env`. | Done: no writes to `process.env`; `setRepoJobs`/`setProjectKey`/`applyInstance`/`configureTracker` gone |
| 3 ✅ | **Ports for CodeHost and CI** (+ conformance kits); Bitbucket and Jenkins become adapters; extract services from `server.mjs` (ticket view, repo state, sessions, PR list, timeline, prompts → `core/prompts.mjs`). Done in today's `lib/` layout, like `lib/tracker/`: `lib/code-host/` and `lib/ci/` hold the port (`index.mjs`: method list, shapes and states, registry) and the adapter; `test/contracts/` has a conformance kit per port that the Bitbucket and Jenkins tests run. Services in `lib/services/` (repos, remote, sessions, ticket, prs, tracker) get the ports as getters from the container; prompt texts are pure in `lib/prompts.mjs`. The wire names `bitbucket` / `jenkins` in API answers and the settings fields stay until v1 / step 4, so the container still picks Bitbucket and Jenkins; choosing another adapter is a setting away. Folders move to `server/ports`, `adapters`, `core` with step 4. | Done: no route imports an integration or calls one; services import no adapter; `server.mjs` 943 → 434 lines; `test/services.test.mjs` runs the services against made-up ports |
| 4 | **Module contract.** Manifests for sprint, notes, vault, setup, settings, today; settings page, feature switches and Today built from manifests; delete `features.js` list. | A new module is one folder on each side |
| 5 | **API v1 + generated client.** `/api/v1` with schemas, `_routes`, client generator; move UI calls to the client page by page; then controller/view split. | No hand-written `/api/` URL in `ui/`; views unit-tested |
| 6 | **Cache + job runner + error kinds** replace the hand-written caches and ad-hoc errors. Started: `lib/scheduler.mjs` runs the polling jobs (git fetch, tracker, PRs, builds) and `/api/polls` reports on them. | One cache module; every slow action is a job |
| 7 | **Platform ports** (SecretStore, Terminal) with a file-based secret store fallback; run tests on macOS/Linux in CI. | `npm test` passes on all three OSes |
| 8 | **First outside adapters** as reference contributions: GitHub (code host + Actions), Linear or GitLab tracker. [adding-an-adapter.md](adding-an-adapter.md) is written (with the tracker kit); the adapters are not. | `docs/adding-an-adapter.md` walks through one of them |

## 8. What to revisit as it grows

- **More than one person per workspace** (team mode): needs auth, a shared store and conflict handling — the
  `WorkspaceStore` port is where that would start.
- **External plugins** from npm once the manifest has been stable for a while: version the module contract
  (`apiVersion: 1`) from step 4 on so that is possible.
- **TypeScript**: if the JSDoc types grow large, move `core/` and `ports/` first; they have no IO and convert cleanly.
- **UI framework**: if pages get interactive enough that string templates hurt, swap `ui/` behind the generated client.
- **Prompt texts** are product content: once they change often, move them to versioned markdown templates in the
  workspace so users can tune them without code changes. Done for the session task presets: built-in texts in
  `workspace-template/templates/presets/`, your own in `workspace/templates/presets/`, edited in Settings.
