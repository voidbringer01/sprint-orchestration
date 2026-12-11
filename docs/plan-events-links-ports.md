# Plan: event log, ticket links, one pattern per service

Status: done (2026-12), steps 1–7. Builds on [architecture.md](architecture.md) steps 1–3 (done). Each step below is one PR,
behaviour unchanged unless the step says so, `npm test` green.

## Where we start

| Idea | What already exists | What is missing |
|---|---|---|
| Event log | SSE `/api/events` sends `{ kind }` ("plans changed", "sessions changed"); the page re-fetches. `public/ws/sprint/live.js` compares old and new board data **in the browser** and notifies (session waiting, build result, PR comments, approvals, merged). `timeline()` in `lib/services/ticket.mjs` rebuilds history on every call from git log, CI builds, PR activity and transcripts. The vault keeps its own audit log. | Nothing is recorded when no tab is open, and a reload forgets what was seen. Changes that leave no history anywhere (a session started waiting, a build went red, a status changed in the tracker) are lost. Writes done through HQ's dialogs leave no trace in HQ. |
| Ticket graph | The links are computed, but in several places: `ticketRepos()` (plan → repos), `withRemotes()` (branch → PRs, CI job), `sessionsByKey()` + `sessionKeys()` (session → keys), `keyRegex()` in `git.mjs`, `parseKeys()` in `prompts.mjs`, `linksIn()` in the Notes page. `boardView`, `ticketView`, `timeline` and the standup route each call them separately. | One answer to "what belongs to DEMO-123?" and to "which ticket is this branch / session / PR?". Notes and deploys are not linked on the server at all. |
| One pattern per service | Done for three kinds: `lib/tracker/`, `lib/code-host/`, `lib/ci/`, each with a registry `index.mjs`, built only in `lib/runtime/container.mjs`. Code host and CI have conformance kits in `test/contracts/`. | No conformance kit for the tracker. The container and Sync page still use the names `bitbucket` / `jenkins` (architecture step 4 fixes that). No wiki, chat or calendar folder. That is correct for now: there is no adapter for them yet. |

## Decisions

1. **The event log is a record, not the source of truth.** Plans, git and the services stay the truth (architecture §2).
   The log holds what HQ *observed* and what HQ *did*. Anything that can be rebuilt (commits, pushes, PR activity) is
   still read from its source. The log adds only what would otherwise be lost.
2. **Change detection moves from the browser to the server.** The comparisons in `live.js` become a pure function on the
   server, so events are recorded once, with or without an open tab, and survive restarts.
3. **The ticket graph is computed, not stored.** It is a service over the functions that already exist, cached per scan.
   No new file and no database.
4. **No empty ports.** `lib/wiki/`, `lib/chat/` and `lib/calendar/` are created by the PR that adds their first adapter
   (Confluence first), following the recipe in step 7. No shared "generic registry" helper either: each `index.mjs` is
   about 15 lines and reads better on its own.

## The event

```js
{ at: '2026-12-11T09:14:03.120Z',      // ISO, when HQ saw it (or the source's own time when it has one)
  kind: 'pr.approved',                 // see the table
  key: 'DEMO-123',                     // ticket, when known (keys.mjs)
  repo: 'demo-api',                    // folder name, never the origin URL (it can carry a user name)
  text: 'PR #42 approved by Ada',      // one line, as the timeline shows it
  url: 'https://code.example.com/…',   // optional link
  ref: '42',                           // optional id within kind: PR id, build number, session id, commit
  data: { … } }                        // optional small extra fields; never a token, header or response body
```

| Kind | Recorded by | Today lost or rebuilt? |
|---|---|---|
| `session.waiting`, `session.approval` | observer: a session started waiting for you | lost |
| `ci.failed`, `ci.passed`, `ci.running`, `ci.stopped` | observer: CI state of a ticket branch changed | partly rebuilt (Jenkins list) |
| `local.build.failed`, `local.build.passed` | observer: a session's last build changed | lost |
| `pr.opened`, `pr.commented`, `pr.approved`, `pr.changes`, `pr.merged`, `pr.declined` | observer: PR counts or state changed | rebuilt per call (slow) |
| `ticket.status` | observer: tracker status changed | lost |
| `sprint.ready` | observer: a new sprint folder appeared | lost |
| `hq.<route>` (e.g. `hq.transition`, `hq.comment`, `hq.worktree`, `hq.session.start`) | the POST dispatcher, after a successful write | lost |
| `fetch.done`, `fetch.failed` | observer: a fetch you started finished, or a background fetch had failures | lost |

## Steps

### Step 1: event store and HQ's own writes (small) ✅

- `lib/runtime/events.mjs`: `createEventLog({ dir, now })` → `{ append(ev), read({ since, key, kinds, limit }), on(fn) }`.
  - Files: `workspaceDir()/events/YYYY-MM.jsonl`, one per month. Appends go through one promise chain (no interleaving).
    `read` skips lines that do not parse (a crash mid-write leaves a partial last line).
  - `on(fn)` lets the server push each new event to open pages.
  - shortcut: no automatic deletion of old months; add a "keep N months" setting when the folder gets large.
- Created in `server.mjs` next to the other workspace state (the container only builds integration clients). It goes
  on `app` when the first route reads it (step 4).
- `resolveRoute` in `server.mjs`: after a POST handler succeeds, appends `{ kind: 'hq.' + path, key, text }` for routes
  that have `audit: ctx => text` in their table entry (the text gets the handler's context plus `result`). Done for every
  write route except resumes, `/api/fetch` (step 3 records `fetch.done`), `/api/refresh` and `/api/settings/test`.
- Workspace `.gitignore`: add `events/` to the `GITIGNORE` text in `lib/setup.mjs`, and add the line on start for existing
  workspaces (same check as `.config/`). "Commit plans" must never pick up the log.
- SSE: `/api/events` also sends `{ kind: 'event', event }` for each append; the shell emits it as `ctx.emit('event', …)`
  (no page listens yet), so it does not repaint pages the way the other kinds do.
- Tests: `test/events.test.mjs` (append/read/filters, partial last line, month rollover with a fake clock);
  `server.test.mjs`: a dialog write (e.g. answer a question) appends exactly one `hq.*` event with the ticket key.

### Step 2: one place that finds ticket keys (small) ✅

- `lib/keys.mjs` (pure, in the pure list of `boundaries.test.mjs`): `keysIn(text)`, `leadingKey(text)`, `keyRegex(key)`
  (moved from git.mjs) and `parseKeys(text)` (moved from prompts.mjs). `sessionKeys`, the worktree and commit-message
  routes use `keysIn`. `keyOfBranch` / `keyOfPath` were not needed: `keysIn` covers both. Same results, so the
  existing tests are the check. Add a unit test for the edge cases
  (`DEMO-12` vs `DEMO-123`, lower case, keys inside paths).
- Architecture §4.6 already lists `core/keys.mjs`; this is that file in today's layout.

### Step 3: server-side observer (medium) ✅

- `lib/observe.mjs` (pure): `diff(before, after) → events[]` over snapshots of the newest sprint
  `{ n, sprints, trackerName, sessions: { id → { key, title, state, pendingTool, build } }, branches: { 'repo branch' → { key, repo, ci, ciUrl, pr } } | null, tracker: { key → status } | null, fetch }`.
  The rules are the ones `live.js` applies, plus CI results, PR opened/declined, tracker status, a new sprint board and
  a finished fetch (a background fetch only when a repo failed). Across sprints, and for a branch seen the first time,
  nothing is compared (a baseline, not a burst).
- `lib/services/observer.mjs`: builds the snapshot from `sessionsByKey`, `ticketRepos` + `withRemotes`, `ciState`,
  the tracker drift and the fetch job; appends the events; saves the snapshot to `events/state.json` (temp file +
  rename). **The first run ever saves a baseline and records nothing.** After a restart it compares with the saved one,
  so changes while HQ was closed are recorded once. A branch the code host did not answer for keeps its last state, so an
  outage is not a change. Done tickets are not watched. Runs are serialized; calls while one waits join it.
- When it runs: once at start (with the services); after the sessions or plans watcher fires (local only: sessions,
  sprints, fetch); after `git` changed (a scan or fetch finished) and on the 60 s tick when the last remote look is older
  than the git-fetch interval (15 min when auto-fetch is off), with the code host, CI and tracker. Not piggybacked on
  `boardView`: the `git` trigger covers the same moments.
- Not recorded (dropped from the table above): `session.working` / `session.idle` (noise), plan status and
  `question.answered` (dialog writes are `hq.*` events, edits by hand are in the workspace's git history).
- Unchanged for now: the page still polls `/api/attention` and `/api/prwatch` and notifies itself; step 4 switches it
  to events and removes those polls (and the routes if nothing else uses them). Review jobs stay polled by the page.
- Tests: `test/observe.test.mjs` (each rule, baselines, local-only looks); `services.test.mjs` (observer with fake ports:
  baseline, local vs remote look, code host outage, restart from `state.json`, done tickets ignored).

### Step 4: the page reads events (medium; changes behaviour) ✅

- `public/ws/sprint/events.js` (pure, tested in `shell.test.mjs`): which kinds pop up (`NOTIFY_KINDS`), with which tone
  and link (`notification(ev, ticketHref)`), and one summary for a batch (`awaySummary(events)`). Not notified: HQ's own
  `hq.*` writes, `ci.running`, `ci.passed`, `ci.stopped`, `pr.opened` (they are in the log and on Today).
- `public/ws/sprint/live.js`: notifies from `ctx.on('event')` and no longer polls `/api/attention` (20 s) and
  `/api/prwatch` (60 s) or compares fetch jobs and sprint lists itself. `localStorage['hq-events-seen']` holds the time
  this browser has seen up to (each event, and `pagehide`). On load the page asks
  `/api/events/recent?since=…&kinds=…` and shows what came in meanwhile as one toast ("3 things happened while you were
  away"). The very first visit only starts counting.
- `GET /api/events/recent` (route group `system`): `since` (ISO, 400 when not a date), `key`, `kinds` (comma list),
  `limit` (default 50, max 500) → `{ events }`, newest first. `read` stops at older month files once it has enough.
- Today: a "Last 24 hours" card (newest 8 events, `recent` in `/api/today`) instead of a separate "since you were away"
  card; the toast covers "while you were away".
- Sync: the "Notifications polls (this page)" card became "Event log" (when the last remote look ran, the last event).
- Removed: `/api/prwatch` (only the page used it). Kept: `/api/attention`, which the Today summary of the sprint
  workspace reads. A failed fetch is its own kind, `fetch.failed`, so the page can show it in red.
- Checked in the demo (`npm run demo`): the Today card, a failed fetch as a live red toast, the catch-up toast after a
  reload with an older "seen" time, and the Event log card.

### Step 5: Timeline and Standup read the log (small) ✅

- `timeline()` in `lib/services/ticket.mjs` adds the ticket's logged events through `timelineRow(ev)`: sessions that waited
  for you or needed an approval (`session`), every local build (`build`; the session's "last build" row is left out
  when the log has that session's builds), tracker status (`status`) and HQ's own writes (`hq`). The git, PR and CI
  rows stay as they were.
- Not taken from the log: PR events (the code host's activity already has them, with authors) and `ci.*` (the Jenkins
  build list already has them). So no duplicate removal by `kind + ref` was needed.
- Timeline page: filters "Plan & status" (`plan`, `status`) and "Done in HQ" (`hq`).
- Standup: `STANDUP_KINDS` in `lib/standup.mjs` (PR approved / changes requested / merged / declined, tracker status, CI
  failed); the route reads them since the day and passes them per ticket as `logged` (oldest first, each line once).
  A ticket with only logged lines counts as moved.
- Tests: `standup.test.mjs` (logged lines, dedupe, not quiet); `services.test.mjs` (timeline with a fake log: order,
  which kinds, no second row for the same build). Checked in the demo: a status set through HQ shows as an `hq` row.

### Step 6: ticket links service (medium) ✅

- `lib/services/links.mjs`: `createLinks({ ticketRepos, withRemotes, sessionsByKey, ci, notesFor })` →
  `linksOf(sprint, t, { full, remote })` →
  `{ key, plan: { path, testPlan, release }, repos: [{ name, branch, worktree, stage }], prs: [{ repo, id, state, url }], builds: [{ repo, job, state, url }], deploys: [{ repo, job }], sessions: [{ id, title, state }], notes: [{ id, title, list, href }] }`.
  `full` also asks for merged branches (ticket page); `remote: false` asks no outside service (Ctrl+K). No `pages`
  field until the wiki port exists.
- `notesFor(key, settings)` in `lib/ws/notes/routes.mjs`: entries in any list whose text mentions the key (`keysIn`);
  `[]` when Notes is off or has no data folder. `server.mjs` passes it in, so route groups still import nothing of Notes.
- `GET /api/links` (scope `ticket`). Ticket page: a strip under the plan path with the PRs, CI builds (with state),
  deploy jobs and notes; branches and sessions already have their own chips and tabs.
- Ctrl+K: `/api/palette` sends `aliases` (each ticket branch and linked session); typing a branch name or session title
  or id jumps to the ticket's Repos or Sessions tab. PR numbers are not in it: that would ask the code host on every
  menu refresh.
- **Not done, on purpose:** moving `ticketView`, `boardView`, `timeline`, the standup route and `cleanupItems` onto
  `linksOf`. They need the raw repo states, remotes and sessions for everything else they show, and none of them matches
  ticket keys itself any more (step 2), so routing them through `linksOf` would add a layer without removing code.
  `ticketOf({ branch, cwd, … })` was not needed either: the observer knows the ticket of everything it looks at, and the
  palette searches the aliases.
- Tests: `services.test.mjs` (links with fake ports, `remote: false`), `notes.test.mjs` (`notesFor`),
  `server.test.mjs` (`/api/links`, palette aliases). Checked in the demo: the strip on a ticket with four PRs, and
  Ctrl+K "bugfix/DEMO-4109" → that ticket's Repos tab.

### Step 7: ports, finish the pattern (small) and the recipe for new kinds ✅

- `TRACKER_PORT` (the method list) in `lib/tracker/index.mjs`, like `CODE_HOST_PORT` and `CI_PORT`, and
  `test/contracts/tracker.contract.mjs`: without credentials (not configured, `me()` is a 409, no requests) and with them
  (sprints, active sprint, issue, a missing issue as an error with a status, transitions, comments, adding a comment).
  `test/tracker.test.mjs` runs it against the fake Jira.
- [adding-an-adapter.md](adding-an-adapter.md): a new vendor of an existing kind (adapter, registry line, fake-server
  test + kit, how the container picks it today, its token), and a new kind with the wiki as the worked example (port,
  adapter, kit, container, feature switch, links, writes behind a dialog with `audit`).
- No `lib/wiki/`, `lib/chat/` or `lib/calendar/` yet: each comes with its first adapter. The `bitbucket` / `jenkins`
  wire names stay for architecture step 4.

## Order and size

| Step | Size | Depends on | Shows up for the user as |
|---|---|---|---|
| 1 Event store + HQ writes | S | none | nothing yet (audit file) |
| 2 keys.mjs | S | none | nothing (refactor) |
| 3 Server observer | M | 1, 2 | nothing yet (events recorded) |
| 4 Page reads events | M | 3 | notifications without an open tab, "since you were away" |
| 5 Timeline + Standup from log | S | 3 | session/CI/status history on Timeline, richer standup |
| 6 Ticket links | M | 2 (3 for keys on events) | "Linked" strip, Ctrl+K by branch/PR/session |
| 7 Tracker kit + adapter doc | S | none | nothing (contributors) |

Steps 1, 2 and 7 can run in parallel. 4, 5 and 6 can run in parallel after 3.

## Risks

- **Duplicate or missed events across restarts.** The snapshot is saved with the events and baselined on the first run.
  A test covers it.
- **More calls to outside services.** The observer only reuses data already fetched, plus one run per git-fetch interval.
  Adapter caches stay in front.
- **Private data in the log.** People's names and PR titles end up in `events/`. It is under the workspace, git-ignored,
  never committed. Origin URLs (user names) and anything from `.config/` never go into an event. The `data` field is
  checked in tests for token-like strings.
- **Notification change.** Step 4 changes when notifications appear (also for changes seen while the tab was closed).
  The summary toast keeps that from turning into a flood.

## Not in this plan

Metrics from the log (PR pickup time, cycle time), the unified inbox, and the wiki adapter itself. All of them read
the log or the links once these steps are in.
