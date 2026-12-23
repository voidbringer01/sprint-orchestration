# Plan: background runs that change code, and a review before you commit

Status: Implement, Fix build and Rework implemented. The optional shell step remains deferred until #22
and a command confinement check. The demo enables writes at $0.30 per run. Real workspaces default to
$25 per run since #258, which also lets a ticket's pipeline start these runs in a worktree you approved.
The build poll checks the last 30 Jenkins builds for Git revisions and leaves a verdict pending without evidence.
The worktree policy was checked with Claude Code 2.1.337 and a local mock API. An in-folder write succeeded,
an outside write was refused, and an outside edit left the file unchanged. Checked again with 2.1.353 and the real API
(2026-12-23): writes by absolute and relative path and a read outside the folder were refused. The CLI also needs explicit
`--allowedTools Edit,Write` in dontAsk mode. Plan and context text are embedded because outside reads are blocked.

Original proposal (2026-12-18). Issues [#108](https://github.com/voidbringer01/sprint-orchestration/issues/108) (step 1 and 2),
[#109](https://github.com/voidbringer01/sprint-orchestration/issues/109) (step 3) and [#110](https://github.com/voidbringer01/sprint-orchestration/issues/110) (step 4). Starts after #51, #42 and #22. Builds on [plan-headless-runs.md](plan-headless-runs.md) (#34, #79, #80).
Each step ends with `npm test` green and is useful without the next one.

Background runs can read code today. They cannot change it, so getting from an approved plan to a pull request still
needs you in a terminal. This plan lets a capped run change a ticket's worktree. Everything after that stays with you:
you read the diff, commit, push and open the PR. HQ still never pushes, merges or posts without a dialog.

The idea comes from uzi (an issue-to-PR "software factory"), cut down to one person, one worktree and a fixed budget.
uzi's agent crew, schedules, review-and-fix loop and autopilot are left out on purpose ([Not in this plan](#not-in-this-plan)).

## Decisions

1. **The run edits files but runs no shell.** `--tools Read,Grep,Glob,Edit,Write`, with the other flags as in
   `cliArgs` today (`--restricted`, `--strict-mcp-config`, `--permission-mode dontAsk`, `--no-session-persistence`,
   `--max-budget-usd`). The run has no `git`, no network and no build. It cannot commit or push, and a comment or log
   that says "push this" has no tool to do it. Step 2 adds the repo's own test command as the one exception.
2. **The worktree must be clean before the run, and HQ doesn't commit afterwards.** `dirty === 0` when the run starts,
   so everything uncommitted afterwards came from the run. The result points you to the Changes tab (`/api/diff`). You
   commit, or throw the changes away with `git checkout .`, in your own terminal or session. HQ adds no commit or discard
   button.
3. **Only after the plan is approved.** The `plan` step of `lib/workflow.mjs` must be done, meaning the status is no
   longer `planned`. That's the same gate as **Approve: set in progress** on the workflow card. HQ has no separate
   approval of its own.
4. **One writer per worktree.** The run is refused when `agents.conflict()` sees a live session in that folder, or
   another run is writing there. An interactive session started in a folder where a run is writing shows the same
   warning as for a second session.
5. **Its own run limit, off by default; the ticket budget is #51's.** New fields of the "Claude sessions" feature:
   `claude.writeRunUsd` (empty means 0, so off), `claude.writeMinutes` (20) and `claude.implementModel`. A write run
   counts against the one ticket budget from #51 and the day limit, so it adds no ticket limit of its own. A limit of 0
   turns write runs off, but leaves read runs alone.
6. **The prompt is the implement preset, not new text.** `sessionPresets(t, …)` already writes the `implement` prompt
   with the context file (`contextPack.write`). The run gets the same text plus the run rules: no shell, leave the
   changes uncommitted, end with a summary and what wasn't checked. The prompt goes in through stdin, as today.
7. **No loop.** A run that fails or stops at its limit stays failed. HQ never starts it again; you can, with a click.

## A run

The record in `runs/<id>.json` doesn't change shape. `kind` gains `'implement'` (step 1) and `'fixbuild'` (step 3).
Write runs add `{ changed: [paths], before: <sha> }`: what `git status` showed after the run, and the commit the
worktree was on before it.

## Steps

### Step 1: "Implement in the background" (M, #108)

- `lib/services/headless.mjs`: `SUBJECTS.implement(t, { repo })` → the worktree (`inWorktree`), with 409 errors when
  the worktree is dirty, the plan isn't approved, or the folder has a writer. `cliArgs` takes the tool list and the
  limit for each kind. Write runs use `writeMinutes`; read runs keep 5 minutes. `finish` reads `git status --porcelain`
  in the worktree and stores `changed`.
- `budget(key, 'implement')` reads `writeRunUsd`, and `blocked` names that field when it's 0.
- `lib/prompts.mjs`: `implementRunPrompt(presetText)` is pure and adds the run rules from decision 6.
- `lib/workflow.mjs`: a new action type `run: 'implement'` on the `implement` step, shown only when write runs are on.
  The page opens the existing `runDialog` for it. The dialog says in one line that the run changes files in this
  folder, and shows the limit, the time and the tools.
- The result dialog: the summary, the changed files, the cost, and **See the changes** (Changes tab).
- Settings: the three fields, with help text in the style of the read-run fields.
- Demo: the fake Claude (#65) writes one file in the worktree when the tools include `Write`, so the result and the
  Changes tab show something. No `[mock] unanswered`.
- Tests (`headless.test.mjs`, fake CLI):
  - Refused when the worktree is dirty, when the plan isn't approved, when a live session is in the folder, and when
    `writeRunUsd` is 0.
  - The exact arguments for both kinds.
  - `changed` after the fake CLI writes a file.
  - Write runs count towards the day total.
  - The workflow action appears only when write runs are on.

### Step 2: let the run run the repo's tests (S, #108, after 1 and #22)

- The test command of the repo from #22, written in `REPOS.md`, for example `npm test`. When it's there, the run also gets
  `--allowedTools "Bash(<that command>)"` and nothing else from the shell. The prompt tells the run to run it before it
  finishes, and to report a failure instead of hiding it.
- **To check with the CLI first:** that a rule like `Bash(npm test)` refuses `npm test && git push` and other chained
  commands in `dontAsk` mode, and that it holds under `--restricted`. If it doesn't hold, drop this step. The tests then
  run in your own session, as today.
- The command is what you wrote in `REPOS.md`, never text from a ticket or a comment.
- Tests: the argument appears only with a command set, and a command with quotes or `&` is refused.

### Step 3: apply a triage as a fix, and see whether the build turns green (M, #109, after 1)

- The result dialog of a `triage` run gets **Fix it in the background**. It starts a `fixbuild` run whose prompt is
  the triage answer plus the failed build (`failedBuild`), with the same rules as `implement`. The plan gate doesn't
  apply, because the ticket is already past implementation when its build fails.
- After you push, `services/polls.mjs` sees the next build of that branch. When it is the first build on a commit after
  the run's `before`, HQ adds `verdict: 'green' | 'red'` to the run and logs `claude.run.verified` or
  `claude.run.unverified`. This reuses the build poll; it adds no new timer.
- Tests: the verdict from a fake build sequence, no verdict for a build of an older commit, and the demo's Jenkins mock
  answers a second build.

### Step 4: rework a review comment (S, #110, after 1)

- The result dialog of a `suggest` run gets **Apply in the background**, a write run on the PR's branch. It may only
  change files. The suggested reply text goes into the existing reply dialog (`/api/prs/reply`) for that one thread,
  not into a post. You send it.
- Tests: refused when the worktree isn't on the PR's source branch (the check already in `openComment`), and the reply
  dialog is filled for the thread the run was about and no other.

### Later: start "Implement" by itself (in #43)

Done in #258, on by default for new pipelines. The original note: not a step of this plan. Starting Implement by itself is noted as a possible v2 of #43, the ticket pipeline, once
write runs have shown what they cost. If it comes: off by default, once per ticket, and it turns itself off after a
failed run.

## To check on a real ticket

First trial, 2026-12-23: a test-only ticket on a clone of this repository, started by the pipeline with Sonnet and a $3 limit.
It took 51 seconds and $0.20, changed 4 files, and its diff passed `npm test` without edits. The pipeline waited for the
commit and then went on to the test plan. One small ticket does not answer the questions below for larger ones.

- Whether $2–3 and 20 minutes get a small ticket's plan done with Sonnet. If they don't, a run should only implement the
  plan's first milestone, which needs a change to the prompt and not to the code.
- Whether the diff is good enough to commit after a read. If you rewrite most of it, the interactive session stays the
  better button, and steps 3–5 aren't worth building.

## Risks

- **Edits outside the worktree.** `--restricted` refuses them (checked with 2.1.337 and 2.1.353, see the status above).
  Check it again when the CLI changes how it confines file tools.
- **Secrets.** A run can read an uncommitted `.env` and repeat it in its summary or in a file. The worktree must be clean
  before the run, which shrinks this, but git-ignored files are still there.
- **HQ stops during a run.** As with read runs: the CLI still stops at its cost limit, but not at the time limit, and
  the files it changed stay in the worktree.

## Not in this plan

- Pushing, committing or opening the PR for you. HQ has never pushed. You push, then use **Create PR** as today.
- A reviewer, auditor or tester crew after the run, or a loop back to the coder. A read-only `review` run on the diff
  could come later as one more kind, started by you.
- Schedules, a self-improve loop, autopilot, a run judge, Slack, workers or more than one user
  (HQ stays a local app for one person).
- Codex as the agent for background runs. Interactive Codex sessions stay as they are (#88).
