<p align="center">
  <img src="./public/favicon.svg" width="80" height="80" alt="Sprint HQ logo" />
</p>

<h1 align="center">Sprint HQ</h1>

<p align="center">Run a sprint with Claude Code, Codex and Copilot CLI: the plan, the repos, the sessions, the PRs and the builds of every ticket on one page.</p>

<p align="center">
  <strong><a href="#install">Install</a></strong> ·
  <a href="#try-it-on-the-demo">Try the demo</a> ·
  <a href="./docs/guide.md">Guide</a> ·
  <a href="./docs/architecture.md">Architecture</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="./docs/screenshots/board.png" width="100%" alt="The Sprint HQ board: the tickets in lanes by status, each with its status in Jira, each repo's stage from git, pull requests, Jenkins builds, the agent sessions working on it, and its open questions." />
</p>

Sprint HQ is a local web app for running a sprint with Claude Code, OpenAI Codex and GitHub Copilot CLI sessions side by side. Every ticket gets a
Markdown plan in your workspace; HQ reads the plans, git in every repo the ticket touches, Jira, Bitbucket, Jenkins,
Confluence and the transcripts of the agents, and shows what each ticket needs from you next.

It runs on 127.0.0.1, on Windows (Windows Terminal, PowerShell 7, DPAPI for tokens), with one dependency: `marked`.

## What you get

- **[Local repository tasks](./docs/guide.md#run-a-local-test-lint-or-build)** let you run npm scripts and Maven goals in a ticket worktree, follow output and stop a running task from the Repos tab.

- **One row per ticket**: the plan's status and Jira's, each repo's stage from git (planned → branch → commits →
  pushed → merged), PRs with their reviews, builds, agent sessions and open questions.
- **Sessions you don't lose track of**: which agent sessions are working, which wait for you and which sit on a
  permission prompt, live through hooks or from the transcripts.
- **Plans as the contract**: your agent plans the sprint with you, works from the plan and writes its questions into it; you
  answer them on the page.
- **Prompts that start from the facts**: fix a failing build, address PR comments, write the test plan or the PR
  description, with the failure, the comments and the linked wiki pages already gathered.
- **Background answers**: triage a failed build or suggest a fix for a review comment, read-only and with a cost limit.
- **PR work in one place**: create PRs with reviewers from `CODEOWNERS`, review with an agent, reply, approve, merge.
- **Your day at a glance**: a Today page with what waits on you, a standup report, and a work log suggested from
  your sessions and commits.

## Install

### Requirements

| You need | For |
| --- | --- |
| Windows 10 or 11 | DPAPI keeps your tokens encrypted |
| [Node.js](https://nodejs.org) 22 or newer | the app |
| Git | the state of your repos |
| [Claude Code](https://claude.com/claude-code), [OpenAI Codex](https://developers.openai.com/codex/cli/) or GitHub Copilot CLI | at least one: planning, ticket sessions, PR reviews and background runs |
| Windows Terminal and PowerShell 7 | opening each session in a new Windows Terminal window |
| A tracker MCP server in your agent (optional) | **Plan next sprint**, which reads the tickets through it |
| The ponytail plugin for Claude Code (optional) | with Claude Code, one of the two sessions of **Review with agent** (`/ponytail-review`) |

### Run it

```powershell
npm install
npm start
```

Contributors can run `npm run doctor` after `npm install` to check Node.js, Git, PowerShell 7 and the
packages needed for tests. If a tool is missing, install it and reopen PowerShell so it picks up PATH changes.
If a package is missing, run `npm ci --include=dev`, then rerun `npm run doctor`.
The app uses `marked` at runtime. Only development checks need `oxlint` and `@oxlint/plugins`.

Open http://127.0.0.1:4777. The first start opens a setup wizard: your project key, branch naming, the folder your
repos are cloned into, and the services you use. HQ keeps its data in `workspace/`, or the folder `HQ_WORKSPACE`
points at; ticket and review worktrees go into `<repos folder>\_worktrees` unless you pick another folder.

More than one project? Add the others in **Settings → Projects**: Today then shows what waits in all of them.

For a desktop shortcut named "Sprint HQ":

```powershell
pwsh -File scripts\install-shortcut.ps1
```

### Connect your services

Open **Settings → Services** for the issue tracker, wiki and code host. Configure Jenkins in **Builds** and coding tools in **Agents**. Each integration is optional.

| Service | What HQ does with it |
| --- | --- |
| GitHub Issues (GitHub.com) | pick issues, compare status, and optionally create issues, comment, close or reopen |
| Jira Cloud or Data Center | board vs sprint, status changes, comments, new tickets, work log, the next sprint's tickets |
| GitHub.com or GitHub Enterprise Server | PRs, reviews, status checks, comments and merges. Resolved review threads are left out when the token may ask GitHub’s GraphQL API. |
| Bitbucket Cloud | PRs per branch, reviews, comments and replies, creating and merging PRs |
| GitHub Actions | branch runs, failed jobs and steps, starting artifact and deploy workflows |
| Jenkins | branch builds, why a build failed, starting the artifact or deploy job |
| Confluence Cloud | pages linked to a ticket, publishing release info and test plans |
| Claude Code, Codex, GitHub Copilot CLI | planning, ticket sessions and resume, PR reviews, background runs, usage, search, HQ's tools over MCP |

In Settings → Services, enable **Code host** and select **Bitbucket** or **GitHub**. Set the Enterprise API URL first
(https://your-server/api/v3), or leave it empty for GitHub.com. Save a code-host token for that server.
The GitHub Issues tracker uses a separate token. Fork reviews fetch the PR ref and verify its commit.

Select **GitHub Actions** in Settings → Builds to reuse the GitHub code-host token. Grant Actions read access.
HQ uses each clone’s origin and checks the latest run per workflow on the branch head among 30 recent runs.
Choose a filename from `.github/workflows` to track just one workflow. Switching back preserves Jenkins settings.

To start artifact or deploy workflows from a ticket, grant Actions write access and set their filenames.
Use workflows with `workflow_dispatch` on the default branch and the target base branch. HQ dispatches
on the ticket’s base branch after confirmation. Optional inputs such as `{"target":"staging","source":"{branch}"}`
are stored in plain text. Keep secrets in GitHub.

Enable **GitHub Copilot CLI** in Settings → Agents after signing in locally. HQ finds `copilot` on PATH
or uses the full path to `copilot.exe` in `HQ_COPILOT`. Choose an agent on each ticket or set a default. No agent is required:
every dialog that starts one offers those that are turned on.

## Try it on the demo

```powershell
npm run demo
```

This builds a made-up `DEMO` project in `%TEMP%\hq-demo\4790` (repos, ticket branches, session transcripts) and starts
HQ on it: open http://127.0.0.1:4790. Jira, Bitbucket, Jenkins, Confluence, Sentry, Grafana and the agents are fakes inside the demo, so
nothing leaves your machine and your own tokens are not read. A control port next to it shows what HQ asked them to
do. More in the [guide](./docs/guide.md#try-it-on-the-demo).

## A look around

Open **DEMO-4033 → Repos** to inspect test history and compare approaches. Under **Tests**, review the
linked assertion. The demo leaves the coverage decision to you. To try quota recovery, start with
`npm run demo -- --quota` and open **DEMO-4094 → Changes → billing-service → Triage · Agent**.

<table>
  <tr>
    <td width="50%"><a href="./docs/guide.md#1-start-with-what-waits-on-you"><img src="./docs/screenshots/today.png" alt="Today: PRs to review, sessions waiting and open questions" /></a><br /><b>Today</b>: everything that waits on you</td>
    <td width="50%"><a href="./docs/guide.md#5-keep-an-eye-on-every-session"><img src="./docs/screenshots/agents.png" alt="Live agents: the sessions of the sprint, the one waiting first" /></a><br /><b>Agents</b>: the live sessions, the one waiting first, and every conversation to search</td>
  </tr>
  <tr>
    <td width="50%"><a href="./docs/guide.md#7-follow-prs-and-builds"><img src="./docs/screenshots/fix-build.png" alt="Starting a session to fix a failing build" /></a><br /><b>Fix failing build</b>: the failure is in the prompt</td>
    <td width="50%"><a href="./docs/guide.md#3-plan-the-sprint-with-an-agent"><img src="./docs/screenshots/plan-sprint.png" alt="Planning the next sprint from Jira" /></a><br /><b>Plan next sprint</b>: from Jira to a plan per ticket</td>
  </tr>
  <tr>
    <td width="50%"><a href="./docs/guide.md#8-review-other-peoples-prs"><img src="./docs/screenshots/prs.png" alt="Pull requests waiting on your review" /></a><br /><b>Pull requests</b>: what waits on your review</td>
    <td width="50%"><a href="./docs/guide.md#8-review-other-peoples-prs"><img src="./docs/screenshots/pr-review.png" alt="An agent's review of a pull request, per file" /></a><br /><b>PR review</b>: findings per file, worst first, with a fix each</td>
  </tr>
  <tr>
    <td width="50%"><a href="./docs/screenshots/planning.png"><img src="./docs/screenshots/planning.png" alt="Sprint planning" /></a><br /><b>Sprint planning</b> · See the WIP limit, prerequisite dates and review slots together.</td>
    <td width="50%"><a href="./docs/screenshots/approaches.png"><img src="./docs/screenshots/approaches.png" alt="Parallel work" /></a><br /><b>Parallel work</b> · Compare implementation ideas or split research between two agents.</td>
  </tr>
  <tr>
    <td width="50%"><a href="./docs/screenshots/task-history.png"><img src="./docs/screenshots/task-history.png" alt="Test history" /></a><br /><b>Test history</b> · Compare matching commands and spot incomplete TAP reports.</td>
    <td width="50%"><a href="./docs/screenshots/coverage.png"><img src="./docs/screenshots/coverage.png" alt="Coverage review" /></a><br /><b>Coverage review</b> · Check the cited assertion before marking a requirement as met.</td>
  </tr>
  <tr>
    <td width="50%"><a href="./docs/screenshots/approval.png"><img src="./docs/screenshots/approval.png" alt="PR approval" /></a><br /><b>PR approval</b> · Check the exact revision before approving.</td>
    <td width="50%"><a href="./docs/screenshots/agent-budget.png"><img src="./docs/screenshots/agent-budget.png" alt="Background runs" /></a><br /><b>Background runs</b> · Check recent costs and confirm a retry after a provider limit.</td>
  </tr>
</table>

## "Wait, what does it do without asking?"

Nothing that leaves your machine. Every write — a status change, an answer, a worktree, a Jenkins job, a new PR, a
review decision, a merge, a comment, a published page — opens a dialog that shows what it will write or run, and
happens only when you confirm. Tokens are encrypted with DPAPI and never reach the page, a log or a prompt.

Two things happen without a dialog, both inside your workspace: HQ keeps its own `sprint-hq` entry in the workspace's
`.mcp.json`, and an agent session may call HQ's tools, which the agent asks you about first; the only one that writes
adds an open question to a plan. Read-only runs time out after five minutes and
you can stop them earlier from the ticket's Sessions tab. The default limits are $10 per read-only run, $100 per ticket per sprint and $500 per day for background runs.
Use **More → Budgets** on a ticket to override the ticket total or individual step limits.

Claude Code writes default to $25 per run. New Claude Code pipelines default to automatic implementation, build repairs after triage and PR rework after suggestions. Approve the selected worktree in **Automate steps**. Changes stay uncommitted. To disable them, set **Limit per write run** to zero in Settings → Agents →
Background runs and budget. Start from Implement after approving the plan, or open a triage or suggested fix
and preview the follow-up. Write runs have 20 minutes by default and share ticket and daily budgets.
They have no shell. Review the changes, run tests, commit and push yourself. Review replies open as editable drafts.
For a build fix, Sessions shows the next branch result when Jenkins reports a later commit that Git can verify.

A background run starts by itself only for a ticket whose **pipeline** you turned on, in a dialog that shows the commands and
limits: a review of the branch, a PR description, the triage of a failed build, and the write runs above in the worktree you
approved there. Each runs once. Write runs leave uncommitted edits in that worktree; nothing is committed, pushed or posted
until you do it.

## Documentation

- [Guide](./docs/guide.md): every page, the demo, and the workspace layout
- [Architecture](./docs/architecture.md): how the server, the ports and the page fit together
- [Adding an adapter](./docs/adding-an-adapter.md): another issue tracker, code host, CI or wiki
- [The demo and its fakes](./docs/plan-demo-mocks.md), and the `verify-demo` skill in [`.claude/skills/`](./.claude/skills/verify-demo/SKILL.md)
- [CLAUDE.md](./CLAUDE.md): the rules for Claude sessions that change the app

## Contributing

Bug reports, fixes, new adapters and docs are welcome. Open an issue first for anything bigger than a small fix, keep a
pull request to one topic, and keep `npm test` green.

- [CONTRIBUTING.md](./CONTRIBUTING.md)
- [CLAUDE.md](./CLAUDE.md) for the layout and the rules
- `npm run demo:screenshots` refreshes the pictures in `docs/screenshots/`

## License

[MIT](./LICENSE). Made by [Dzemil Sejdija](https://dzemilsejdija.com).

### Developer shortcuts

- Tell the coding agent **Ship it** (Claude Code also supports `/ship`). See [the workflow](AGENTS.md) for the merge approval step.
- `npm run verify:ui` runs all demo screens in a temporary workspace. Use `npm run verify:ui -- board ticket` for a subset. Inspect the PNGs in the printed folder for layout issues. Empty or unfinished screens, failed interactions and browser errors fail verification. This does not compare pixels or update documentation screenshots.
- `npm run usage:weekly` summarizes the last 168 hours of local events by workflow. Pass an explicit directory with `npm run usage:weekly -- "C:\path\to\workspace"`. Set HQ_WORKSPACE in the review runner environment to the same workspace as the live server for scheduled reviews. Without an override the command uses HQ_DIR or this checkout's workspace. Missing records cannot establish inactivity.
