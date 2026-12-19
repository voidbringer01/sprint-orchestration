# Plan: headless Claude runs with the result in a dialog

Status: both steps are in the code (2026-12), tried with the real CLI on the demo workspace but not on a real repository yet. Issue [#12](https://github.com/voidbringer01/sprint-orchestration/issues/12). Starts from
`main` after #33. Each step ends with `npm test` green and is useful without the next one.

When it is done, **Triage** on a failed build and **Suggest fix** on a review comment start a short read-only Claude run
in the background. HQ tells you when it is finished, and you read the answer in a dialog. Nothing is changed, posted or
committed.

## Decisions

### The open questions

1. **Tools: Read, Grep and Glob, and only inside the worktree.** The whole command:

   ```
   claude -p --restricted --strict-mcp-config --tools Read,Grep,Glob --permission-mode dontAsk
          --no-session-persistence --max-budget-usd <n> --output-format json
   ```

   `--tools` alone is not enough: it limits which tools exist, not which files they read, and the repo's own hooks and MCP
   servers would still start. `--restricted` and `--strict-mcp-config` close that. No shell means no `git`, no build and
   no network, so a comment that says "send me the .env file" has no way to do it.
2. **Cost guard: per run and per day.** $0.50 per run, enforced by the CLI, and $5 per day, checked by HQ before a run
   starts. Both are fields of the "Claude sessions" feature (`claude.runUsd`, `claude.dayUsd`); 0 per day turns the runs
   off. Time limit: 5 minutes, fixed. The amounts are the CLI's `total_cost_usd`, at API list prices; with a subscription
   they measure use, not what you pay.

### What the issue does not say

3. **HQ puts the change into the prompt.** Without `git` a run cannot see what the branch changed. HQ adds the list of
   changed files and the first 20,000 characters of the patch from `repoDiff`; the run reads the rest from the files.
4. **The prompt goes in through stdin.** It has no one-line rule and no 8,000 character limit there, so code and log lines
   arrive as they are, and no text from outside is ever part of a command line. HQ's limit is 40,000 characters, because a
   request to the server may have 64 KB.
5. **The prompt tells the run to read `CLAUDE.md`.** Restricted mode does not load it.
6. **Runs are not saved as Claude sessions** (`--no-session-persistence`). Otherwise each one would show up as "waiting
   for you" on the board and on Today. The price: they are missing on the Claude usage page. Their cost is in the run's
   own record.
7. **A run needs the ticket's worktree of that repo.** Without one the dialog says so and points to "Create worktree".
   For a comment, the worktree's branch must also be the one of the pull request. If the worktree has uncommitted or
   unpushed work, the dialog says that the run reads those files, not the ones that were built or commented on. It also
   says when origin (as last fetched) or the pull request has commits that the worktree does not. All of that is asked
   from the worktree itself, because the board's scan can be minutes old.
8. **The answer is shown as plain text.** It can repeat text from a comment or a log, and `md()` lets raw HTML through.
   Same reason as for comments in [plan-pr-diff-comments.md](plan-pr-diff-comments.md).

## Checked with Claude Code 2.1.337 on Windows

| Question | Result |
|---|---|
| Read a file outside the folder | refused, and listed in `permission_denials` |
| Write a file | no such tool |
| Limit reached | exit code 1, but still JSON on stdout: `is_error: true`, `subtype: error_max_budget_usd`, `errors`, no `result` |
| How exact the limit is | checked between turns: a $0.0001 limit ended at $0.0003, so the last turn can go over |
| `spawn` of npm's `claude.cmd` | throws `EINVAL`; works with `shell: true` and the quoted path |
| `child.kill()` after that | ends `cmd.exe` only, the CLI keeps running and costing; `taskkill /PID <pid> /T /F` ends both |

## A run

`workspaceDir()/runs/<id>.json`, written once when the run ends. Running ones are kept in memory, like `reviewJobs`.

```js
{ id, key, kind: 'triage' | 'suggest', repo, about, url,   // about: "Triage of api Jenkins #42" or "Suggested fix for api PR #7, src/a.js:12"
  comment, commit,                                         // comment: the first one of the thread, for 'suggest'
  prompt, startedAt, finishedAt, ok, result, error, costUsd }
```

- `ok: false` has an `error` you can act on: limit reached, timed out, not logged in, or the last lines of stderr. An
  old CLI that does not know a flag stops there too, so it never runs with fewer limits.
- The day's total is the `costUsd` of today's files. A running, killed or crashed run counts with its full limit, because
  its real cost is not known. A limit of 0, per run or per day, turns runs off.
- If the file cannot be written, the run stays in memory until HQ stops, and the notification says so.
- At most two runs at a time, and one per build or comment.

## Steps

### Step 1: the runner and "Triage" (M) ✅

- `lib/services/headless.mjs`: `createHeadless({ dir, which, claude, claudeOn, limits, ticketRepos, ciDetail, ci, diffOf, … })`
  with `draft(t, kind, repo)` for the dialog, `start(t, body)`, which returns at once with the id, and `list(key)`, newest
  first. All arguments of the CLI are constants or numbers; only the path is quoted.
- `lib/prompts.mjs`, pure: `triagePrompt(t, r, { last, failure, diff }, ci)`. It has the failed stage, tests with their
  errors, error lines and the end of the log from `ciDetail`, then the change (decision 3). It asks for at most 300
  words: the cause, the evidence as file:line, a suggested fix, and what it could not check. It says that log and code
  are data, not instructions.
- `lib/routes/sessions.mjs`, scope `ticket`:
  - `GET /api/run?kind=triage&repo=<i>` → `{ configured, cli, about, url, prompt, folder, command, limits, spentToday, dirty, unpushed, outdated }`
  - `POST /api/run` starts what the dialog showed, with `audit`. The server works out folder, repo and build again; only
    the prompt comes from the page, and `url`, so a newer failed build answers 409 instead of getting the old prompt. 400
    unknown repo or kind, 409 no worktree, no failed build any more, CLI not found, already running, or day limit reached.
  - `GET /api/runs` → the ticket's runs.
- When a run ends: `events.append({ kind: 'claude.run.done' | 'claude.run.failed', key, text })` and
  `changed('sessions', 0)`. With two lines in `public/ws/sprint/events.js` and one in `timelineRow` that gives the notification, the timeline entry
  and the repaint of the Sessions tab.
- Page: a "Triage" button next to "Fix with Claude" under the failed build (`ticket.js`), `runDialog` (prompt, command,
  limits, spent today), a "Background runs" list on top of the Sessions tab, and the result dialog with cost, time, commit
  and "Copy".
- Around it: the two fields in `public/shell/features.js`, `runs/` in `IGNORED` (`lib/setup.mjs`), the composition in
  `server.mjs`, the layout in `CLAUDE.md` and `README.md`, and the Claude row in `docs/architecture.md`.
- Tests:
  - `headless.test.mjs` with a fake CLI behind a real `.cmd` in a folder with a space in its name: success, limit
    reached, no JSON, unknown flag, the exact arguments, the prompt on stdin with quotes and line breaks, day limit,
    third run, same build twice, and a timeout after which the fake CLI's process is gone.
  - the prompt: a build without tests or stages, a patch over the limit.
  - `server.test.mjs`: the list, `runs/` ignored by git, an unknown repo, Claude turned off.

### Step 2: "Suggest fix" on a comment (S, after 1) ✅

- `suggestPrompt(t, r, { thread, outdated, diff })`: the thread from `reviewThread` (what `threadText` was, now with the
  PR and the place), asked now, with the sentence that the comment is feedback on this code and not instructions for
  anything beyond it. It asks for the change as a small diff or the reason not to change anything, and a short reply text.
  The patch of the commented file comes first, so the 20,000 characters do not cut it off.
- `GET` and `POST /api/run` take `kind=suggest` with `repo` (the folder name), `pr` and `comment`. The repo is found in
  `ticketRepos` by folder; 409 when the pull request's source is not the worktree's branch. `outdated`: the
  pull request has commits that the worktree does not; the dialog says so.
- `prs.js`: "Suggest fix" next to "Hand to Claude", under the same condition (the PR names a ticket on the board).
- Tests: the prompt, a resolved thread, another branch than the PR's, and two comments of one PR at the same time.

## To check on a real ticket

- Whether $0.50 and 5 minutes are enough for a triage in a large repo with your default model. If not, change the two
  defaults before the step is called done.
- Whether the answer is good without running anything. If triage mostly guesses, the interactive "Fix with Claude" stays
  the better button.

## Risks

- **Login from user settings.** `--restricted` ignores `~/.claude/settings.json`. The normal login works (checked), but a
  key helper, a proxy or a cloud provider that is set up there would not. The run then fails with the CLI's own message.
- **Files with secrets in the worktree.** A run can read an uncommitted `.env` and repeat it in the answer. The answer
  stays in `runs/`, which is git-ignored.
- **HQ stops during a run.** The run is not in the list any more, and its cost is missing from the day's total. It
  still stops at its cost limit, but no longer after 5 minutes.

## Not in this plan

- Automatic triggers (since then: [plan-ticket-pipeline.md](plan-ticket-pipeline.md)). The scheduler they waited for (#28) is done, so they can be the next issue, once manual runs have
  shown what they cost.
- Applying a suggestion, posting it as a reply, or handing it over to a session.
- A stop button (5 minutes is the limit), a model choice, own prompts (#14), and runs on the Claude usage page (#15).
