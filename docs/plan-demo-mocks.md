# Plan: a demo that can verify every feature

Goal: `npm run demo` starts HQ against fakes of every outside system (code host, CI, tracker, wiki, git remotes, the
Claude CLI and its hooks), so a person or Claude can try a new feature end to end, check what it wrote, and trigger its
error paths. Nothing leaves the machine, nothing costs tokens, nothing runs by itself.

Checked against main at `ceaef4f` (#60).

## Where it stands

`scripts/demo/mock.mjs` is loaded with `node --import` and patches `globalThis.fetch` for four made-up hosts. It answers
most reads well, and since #58 it answers the Jira work log and `myself.accountId`. What is missing:

- **It is not safe.**
  - Unknown hosts go to the real network (`return realFetch(...)`).
  - Demo repos have `origin = https://bitbucket.org/acme/...`, so Fetch and the PR review fetch (and any push from a
    session) try the internet.
  - The demo root defaults to `C:\code`; `hq`, `demo` and `claude` under it are wiped on every start.
  - `run.mjs` only probes `/api/sprints` before posting the demo tokens, so on a taken port it writes them into another
    HQ instance.
  - The launch prompt file goes to `os.tmpdir()` (`server.mjs:152`), outside the workspace.
  - Settings > Import runs `reg delete` on real HKCU values even with `HQ_LEGACY_ENV=off` (`lib/runtime/container.mjs:40`).
- **Writes do not stick and are not recorded.** Approve, decline, Jira transitions and comments return 200 and change
  nothing. Jenkins "run job" queues nothing. Wiki pages keep no storage body apart from the view. Nothing can assert
  "exactly one POST /transitions with id 31".
- **Unanswered tracker calls.** Create ticket (`createmeta/<project>/issuetypes`, `POST /issue`) and the inbox
  mentions search (`board/<id>/issue`) fall through to 404. Issues have no `description`, so the ticket context file
  (#52) has nothing to show.
- **No error paths.** 401, 5xx, timeouts, version conflicts and "queued" merges cannot be triggered.
- **No Claude.**
  - `HQ_CLAUDE` points at a program that does not exist, so background runs (triage, suggest a fix) and session
    launches cannot be tried. No demo worktree exists for `feature/DEMO-4094`, so triage and suggest-fix have no target.
  - Nothing posts Claude Code hooks (#53), so no session on the Sessions or Agents page (#56) is ever live.
  - Demo session ids are `<name>-<timestamp>`, but Resume only accepts a UUID (`lib/routes/sessions.mjs:47`), so Resume
    and Copy command fail.
  - Demo transcripts have `usage` but no `message.model`, so the ticket cost (#55) is always $0 and the budget colours
    never show.
- **Drift.** The four conformance kits (`test/contracts/`) do not run against the mock. Run by hand, 6 of 8 pass; the
  Jira kit stops at comments and hides three more gaps (mentions, create, a work log in its window).

Works already and needs nothing new: the hook config and `.mcp.json` are written inside the demo workspace, the MCP
tools (#59) answer against the demo, and `hq-hook.mjs` / `mcp.mjs` only call HQ on loopback.

## Design

Keep the in-process fetch patch: it is small, it already works, and the adapters need no new settings. Make it
complete, stateful and observable, and add a control port.

```
scripts/demo/
  mock.mjs            --import entry: fetch patch, fault table, write log, control listener
  mock/<port>.mjs     one stateful fake per vendor: create(seed) -> { handle(url, init), state, reset() }
                      (split out only once mock.mjs grows past ~400 lines)
  fake-claude.mjs     based on the fake in test/headless.test.mjs, shared by the test and the demo
  mcp-call.mjs        ~30 lines: spawns the sprint-hq entry from .mcp.json and calls one tool over stdio
.claude/launch.json   "demo" -> node scripts/demo/run.mjs, port 4790 (so preview_start works)
.claude/skills/verify-demo/SKILL.md   the verify routine below
```

**Offline guard.** The patched fetch lets loopback (HQ itself) through and refuses every other host it does not fake.
Child processes (`mcp.mjs`, `hq-hook.mjs`) do not load the patch, but they only call HQ on loopback.

**Git remotes.** `build.mjs` makes a bare repo per demo repo under `<root>/demo/_remote/acme/<repo>.git` and sets a repo-local
`url.<that folder>/.insteadOf` and `.pushInsteadOf` for `https://bitbucket.org/acme/` (a global pushInsteadOf would
otherwise win for pushes). HQ reads the raw `remote.origin.url` (`git.mjs`
`originUrl()`), so it still sees `acme/<repo>`, while fetch and push go to the bare repo (checked on git 2.47).
Real `git push` (dated with the pushed commit) replaces `update-ref`, which also gives the timeline real "pushed" reflogs. `build.mjs` records the
head sha of each pushed PR branch and the mock answers `source.commit.hash` with it, so the #60 "outdated" check works.

**Control port** (`HQ_MOCK_PORT`, set by `run.mjs` to PORT+1; not started in tests), loopback only:

| Call | What it does |
|---|---|
| `GET /__mock/writes?since=<seq>` | every non-GET the fakes got: seq, method, path, parsed body. No auth header. Also `<root>/mock-writes.jsonl` |
| `GET /__mock/state` | current fake state, for read-after-write checks |
| `GET /__mock/unanswered` | requests no fake handled; must be empty after a check |
| `POST /__mock/reset` | fakes back to the seed, `writeSessions()` again (fresh session ids, so old hook state matches nothing), then HQ `POST /api/refresh` |
| `POST`/`DELETE /__mock/fault` | `{ host, method?, path?, answer: status \| 'down' \| 'timeout' \| 'html' }`; `path` is a prefix of the pathname, never the query; `timeout` honours the abort signal |
| `POST /__mock/hook` | `{ session: 'demo-4122' \| uuid, event, notification_type?, message? }`: runs the real `node scripts/hq-hook.mjs <ws>` with the event on stdin (the per-start secret never leaves the process), answers with the session's state from `/api/sessions` |

Reset covers the fakes and the sessions only. A clean workspace (`runs/`, `context/`, presets, plan questions) means
restarting `npm run demo`. Named scenarios ("jenkins down", "wiki conflict") are saved fault lists; add them when a
feature needs one twice.

**Fake Claude.** `build.mjs` writes `<root>/fake-claude.cmd` with `CLAUDE_PROJECTS` and the output folder baked in (a
Windows Terminal that is already running may not pass the server's environment to a new tab); `run.mjs` points
`HQ_CLAUDE` at it in both modes, screenshots included. The fake never writes outside `<root>` and logs every call to
`<root>/calls.jsonl`.

- *Headless* (`-p`): prints the final JSON line `headless.mjs` parses. Outcomes: ok, over budget, not logged in, old
  CLI (`error: unknown option`, never started, costs $0), crash (costs `runUsd`), hang. The outcome comes from a
  `[demo:x]` marker in the prompt or `<root>/claude.json`, which the control port sets.
- *Interactive* (positional prompt, `--resume <id>`, `--permission-mode`, `--settings <file>`): appends transcript lines
  with `message.model` and `usage` under `<CLAUDE_PROJECTS>/<slug(cwd)>/<uuid>.jsonl` (resume reuses the id). For each
  event that has a command in the `--settings` file, it runs that command with the event JSON on stdin, writing each
  transcript line before its hook: `UserPromptSubmit`, then for `[demo:approval]` a `Notification` permission_prompt
  and wait for Enter, then `Stop`; `SessionEnd` on EOF.

Windows Terminal opens for real (it runs the fake); an `HQ_TERMINAL` seam only if that gets annoying.

**Drift guard.** `test/demo.test.mjs` runs all four conformance kits against the mock (reset between kits) and asserts
nothing went unanswered. An adapter endpoint without a mock answer then fails `npm test`.

**Rule** (CLAUDE.md and `docs/adding-an-adapter.md`): a feature that calls an outside system or starts a process brings
its mock answer (and seed data for the new state) in the same PR. `[mock] unanswered` in the demo is a bug.

## The verify routine (the skill)

1. `preview_start demo`; `POST /__mock/reset`; note the last write seq.
2. From the diff, list the expected writes, e.g. "Set status on DEMO-4094: one POST `/issue/DEMO-4094/transitions`
   with id 31; the chip shows In Review; `/api/events` has the audit line".
3. Drive the page with `read_page`/`find` (screenshots only for visual changes). Check the dialog shows what it will
   write, then confirm.
4. Assert `/__mock/writes?since=`, `/__mock/state` and `/api/events`. A feature that writes only local files
   (`context/<KEY>.md`, `templates/presets/<id>.md`, a plan question from MCP) is checked by reading the file or
   `git -C <root>/hq diff`, and `/__mock/writes` must stay empty.
5. For each new error branch: set one fault, repeat, check the page shows the adapter's message and nothing was
   written. Clear the fault.
6. If the feature has a switch: turn it off, check the `configured: false` hint (or the file the switch writes:
   `.mcp.json` for mcp, `claude-hooks.json` for hooks), turn it back on.
7. Session features: `POST /__mock/hook` and check the card within 2 minutes (approval state is quiet after that).
   MCP tools: `node scripts/demo/mcp-call.mjs <ws> <tool> [json]`. Work log: pass `?day=` of the build day.
8. `/__mock/unanswered` is empty; `preview_stop`. Report pass/fail per check.

It runs only when asked or listed as a step of a feature plan.

## Steps (one PR each, based on `main`)

1. **Offline and safe** (~½ day). Done in `feature/demo-offline`.
   - The fetch guard: only HQ's own loopback port passes; unknown hosts are refused.
   - Bare remotes + `insteadOf` + real pushes.
   - `run.mjs`: the root defaults to `%TEMP%\hq-demo\<port>` (screenshots keep `C:\code`, the paths the pictures
     show); the copied plans list the demo's own repo paths; it checks the port is free before the build and again before
     spawning, so the demo tokens never go to another instance.
   - The launch prompt file goes under the workspace, not `os.tmpdir()`; `.mcp.json` joins `IGNORED` in `lib/setup.mjs`
     (it holds machine paths).
   - `container.mjs:40` removes only names the legacy env actually holds.
   - Tests: the remote resolves locally, fetch works offline, the prompt file lands in the workspace, the import guard.
2. **Drift guard and seed** (~½ day).
   - Mock answers: `board/7/issue` (comments, one mentioning `[~accountid:me]`), `createmeta/DEMO/issuetypes`,
     `POST /rest/api/2/issue` (match these before the issue regex).
   - Seed: a Jira comment; a Bitbucket reply (a comment with `parent`) on billing-service #87; a work log of mine
     inside the kit's window and a teammate's today (the draft must ignore it); the DEMO-4033 work log built from local
     time; Jira-markup descriptions on DEMO-4033 and DEMO-4094 (one over 6000 characters, for the context cut note);
     real head shas.
   - Run the four kits in `demo.test.mjs`; unanswered must be 0.
3. **Verify loop** (~1 day). Write log, state, reset, fault and hook on the control port; `mcp-call.mjs`;
   `.claude/launch.json`; the `verify-demo` skill. Dry run it on "Set status".
4. **Stateful fakes** (~1 day, one port at a time, as features need them). Jira transitions and comments stick;
   Bitbucket approve/decline/merge change state and activity, createPr keeps the target, one PR with conflicts;
   Jenkins run job adds a running build that the control port finishes; Confluence keeps storage and view apart.
   One read-after-write test per port.
5. **Fake Claude** (~1 day).
   - `fake-claude.mjs`: the test's fake plus an output-dir env var (never write next to the script). The test keeps its
     temp `.cmd` wrapper in a folder with a space, and its keywords map to the `[demo:x]` markers.
   - Interactive mode with hooks as above; `<root>/fake-claude.cmd` from `build.mjs`.
   - Demo transcripts: `randomUUID()` as file name and `sessionId` (a new one on each write keeps the forced re-read);
     `writeSessions()` returns name → uuid for the control port; `message.model: 'claude-opus-5-5'` on assistant
     lines; `claude: { ticketUsd: 1 }` in the demo profile, so tickets show no colour, amber and red.
   - A worktree for `feature/DEMO-4094` in billing-service, so Triage (build #18) and Suggest fix (#87) have a target.
   - `server.mjs` passes `timeoutMs: Number(process.env.HQ_RUN_TIMEOUT_MS) || undefined` to `createHeadless`;
     `run.mjs` sets it to 30 s or more (the dialog rounds to minutes).

After steps 2 and 5 the seed changes: re-shoot `docs/screenshots`, and add an `agents` shot to `shoot.mjs`.

Not planned:
- Real HTTP fake servers per vendor. Only needed if a child process must reach a fake over HTTP; the
  `handle(url, init)` shape keeps that move mechanical.
- Review and post a PR (`review-pr.ps1`). It is a separate pwsh process the fetch patch cannot reach, and the demo
  workspace has no such script, so Review answers 409 there. It stays covered by unit tests.
- Pokes for "a teammate pushed / approved", notes seeding, pagination and 302 edge cases (adapter unit tests).

Watch: keep `npm test` near two minutes.
