# Run local repository tasks from a ticket

Proposal for [#22](https://github.com/voidbringer01/sprint-orchestration/issues/22). No prerequisite issues.

## User flow

1. Open a ticket's **Repos** tab. Each repository has **Run task** and a short status for its current or last local run. Keep Jenkins jobs and agent sessions separate. If the ticket lacks a usable worktree, explain why and point to the existing worktree action.
2. Choose **Test**, **Lint** or **Build**. Show the exact command, absolute working folder, branch, source of the command and any uncommitted changes. Show the script text for npm. Explain that repository code runs with the user's permissions and can write files. Nothing starts until the user confirms **Run**.
3. Follow stdout and stderr in a collapsible console below the repository table. Show elapsed time, a **Stop** action and a way to jump to the latest output. Pause following when the user scrolls up. On completion, show the exit code and duration, or explain a launch failure, stop or timeout.
4. Switching tabs or reloading does not stop the process. Returning to Repos restores the active run or the latest result for this ticket and repository while HQ is running. Keep the previous result until the next run starts.

## Command selection

Use detection for suggestions and explicit per-repo overrides for exceptions. Detection only reads files at the root of the selected worktree. It never runs a package manager or installs tools. A user can see and decline every proposed command.

| Project | Test | Lint | Build |
| --- | --- | --- | --- |
| Java or Spring Boot with a root `pom.xml` | `mvn -B test` | Only if configured | `mvn -B package` |
| TypeScript, Angular, React, Fastify or another npm project | `npm run test` | `npm run lint` | `npm run build` |

- Offer npm tasks only for existing nonempty scripts. Prefer a configured one-shot script such as `test:ci` for watch-based frameworks. Do not guess framework flags or call `npx`. Show a hint when a test script may wait for input. Maven package can run tests again.
- Prefer a checked-in Maven wrapper on Windows when available. Show the actual launcher in the preview. For a mixed root with two candidates for one task, require a selection or an explicit override. A missing tool, malformed manifest or absent script should affect only the relevant options.
- Extend the existing table in `workspace-template/REPOS.md` with optional **Test**, **Lint** and **Build** columns. Match rows by resolved repository path. Existing four-column files and discovered repos keep detection. A blank cell means detect, a dash disables the task, and an explicit cell takes precedence. Invalid overrides show a diagnostic and never fall back silently.

| Repo | Path | Base | What it is | Test | Lint | Build |
| --- | --- | --- | --- | --- | --- | --- |
| web | `C:\code\web` | main | Angular app | `npm run test:ci` | | `npm run build:prod` |
| orders | `C:\code\orders` | main | Spring Boot service | | `mvn -B checkstyle:check` | `mvn -B verify` |

For the first release, support named npm scripts and Maven phases or plugin goals with a small set of fixed flags. Parse these into a launcher and argument list. Reject shell operators, arbitrary executables, extra paths, environment assignments and free-form arguments. Show the accepted forms in the template. Defer Gradle, yarn, pnpm, nested project selection and a general-purpose command editor.

## Server and process lifecycle

1. Extend `parseReposMd` in `lib/parse.mjs` without introducing file I/O. Keep discovery and path resolution in `lib/services/repos.mjs`. Add `lib/services/tasks.mjs` and wire it through `server.mjs`. Reuse `ticketRepos(t)` to locate the checkout. Verify its real path, Git common directory and current branch against the selected ticket. Reject main clones, detached, missing or mismatched worktrees. Never change branches or create a worktree as a side effect.
2. Add ticket-scoped routes in `lib/routes/repos.mjs`. A GET to `/api/tasks` returns options, previews and the latest state. POST `/api/tasks/run` accepts the repo index, task ID and a preview fingerprint. Recompute the command, manifest or wrapper identity, repo, branch, HEAD and folder before starting. If they changed, return a conflict and ask for a new preview. Never accept a command, working directory or PID from the browser.
3. Reserve the repository before spawning. Key the lock by canonical Git common directory so two tickets or tabs cannot start competing tasks in sibling worktrees. Reject a second start with the owning ticket and task. Keep one latest result per ticket and repository. No queue, batch launch or parallel task controls. Block worktree cleanup while a task owns that checkout, including a cleanup confirmed from a stale preview.
4. Use Node's process APIs with an explicit working directory, hidden window and closed stdin. Resolve trusted launchers outside the worktree except for the displayed wrapper. Handle Windows command shims with a dedicated, tested launcher and validated arguments. Do not interpolate ticket, path or script text into a shell command. Pass a minimal build environment without HQ credentials. Repository scripts, lifecycle hooks, build plugins and wrappers can execute arbitrary code, so treat this as a trusted local build, not a sandbox.
5. POST `/api/tasks/stop` targets an opaque run ID verified against the ticket and repository. Confirm the target before stopping. Reuse the process-tree termination approach from `lib/services/headless.mjs` for Stop, timeout and orderly shutdown. Propose a 30-minute limit. Report termination failures and retain the lock until exit is confirmed. Handle spawn errors, repeated Stop and late exit events without releasing another run's lock.

## Live output and recovery

- Use a dedicated transient message on the existing `/api/events` stream. Send the ticket key, repository, run ID and latest sequence number when output or status changes. Coalesce updates to avoid a refresh per line. Keep raw output out of the shared event stream and persistent timeline. Audit start and stop with task, ticket and repo only.
- In `public/shell/shell.js`, dispatch task notifications separately from general refreshes. On the selected ticket, fetch new chunks from a ticket-scoped `GET /api/tasks/output` with run ID and cursor. This adds a small local request per batch and avoids broadcasting build logs to every tab. On reconnect or missed sequences, resume from the cursor or replace the console with the retained tail. Ignore stale runs and responses after navigation.
- Keep a bounded in-memory tail, proposed at 256 KiB per run with a global cap and eviction of completed logs first. Mark truncated output. Decode split UTF-8 safely, strip terminal controls, redact known credentials before exposure and render as plain text. Never include console output in audit logs, prompts or errors. Keep no run history on disk.
- Add the action and console in `public/ws/sprint/ticket.js`, confirmation in `dialogs.js` and event handling in `live.js`. Update just the console and status while output arrives. Preserve scroll position and the current run across normal Git refreshes. Local results must not change Jenkins status or automatically complete a workflow step.

## Delivery and verification

1. **Discovery and preview.** Test old and extended tables, discovered repos, Maven wrappers, npm scripts, mixed roots, missing tools and invalid overrides. Confirm previewing starts no process.
2. **Runner and routes.** Use fake launchers and temporary Git worktrees. Cover stale previews, wrong checkouts, paths with spaces, concurrent starts, cleanup races, nonzero exits, cancellation of descendants, timeout, failed launch and wrong-ticket stop attempts. Check route auditing and credential exclusion.
3. **Ticket UI and streaming.** Test split output, redaction across chunks, truncation, reconnect, stale events and escaped markup. In the isolated demo, run a passing task, a failing task and a long task that can be stopped. Reload mid-run and check a second tab. Verify both Scrum and Kanban.
4. **Ship.** Document configuration and limitations, capture the Repos view in the demo, run focused tests and `npm test`. Keep test-report parsing, dependency alerts (#23) and combined-branch testing (#48) for their own issues.
