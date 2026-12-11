# Sprint HQ

A local web app for running a sprint with Claude Code: one plan per ticket in markdown, the state of every repo the
ticket touches, the Claude sessions working on it, pull requests and builds — on one page per ticket. Windows only
for now (Windows Terminal, PowerShell 7, DPAPI for tokens).

```
npm install        # once (marked)
npm start          # http://127.0.0.1:4777 — the first start opens the setup wizard
npm test
```

## Workspace

Everything the app writes lives in `workspace/` inside the app folder (git-ignored here; `HQ_WORKSPACE` points
elsewhere). The setup wizard asks for your project key, branch naming, the folder your repos are cloned into, the issue
tracker and Jenkins, then creates:

```
workspace/
  CLAUDE.md, REPOS.md, templates/   working rules and plan / test plan / release info templates (from workspace-template/)
  sprint-<N>/                       README.md board + <KEY>-<n>.md plan per ticket (+ -test-plan.md, -release.md)
  notes/, reviews/
  .config/                          settings.json, secrets.bin, vault.bin (DPAPI-encrypted; git-ignored in the workspace too)
```

The workspace can be its own local git repository (the wizard offers it): plan history, standup "then → now" and
**Commit plans** use it. Nothing is ever pushed.

## Features

- **Board**: the latest `sprint-<N>/README.md`. Per ticket: stage per repo from git (planned → branch → commits →
  pushed → merged), plan checks, linked Claude sessions (working / waiting for you), last build, open questions.
- **Ticket**: Plan · Timeline · Repos · Changes · Test plan · Sessions · Questions · Checks · History · Release.
- **Write actions**, each behind a dialog: set status, answer a question, create / clean up worktrees, fetch all,
  commit plans, start or resume a Claude session with task presets (implement, test plan, review, PR description, fix
  build, PR comments, release info, refresh from the tracker), plan the next sprint, add tickets to a sprint.
- **Issue tracker** (Settings → Services): Jira Cloud or Data Center. Board vs the active sprint, ticket status and
  transitions, posting RELEASE INFO and test results as comments, and the next sprint's tickets in **Plan next sprint**.
  Trackers plug in through `lib/tracker/index.mjs` (one adapter per vendor).
- **Bitbucket**: PRs per ticket branch, review state, approve / request changes / decline, PR list with reviews.
- **Jenkins**: per repo (Settings → Jenkins jobs per repo) a CI job (multibranch or one job), an artifact job (or "CI
  builds the artifact") and a deploy job, with parameters (`{branch}` = base branch). Branch build results, why a build
  failed, and starting the artifact or deploy job from the ticket's Repos tab.
- **Standup**, **Sprint review**, **Questions** by person, **Repos**, **Sessions**, **Claude usage**, **Sync**.
- **Notes**: lists, topics, learning and reviews, Quick add (Ctrl Shift A); ticket keys in an entry link to the ticket.
  **Vault**: DPAPI-encrypted logins and tokens with an audit log.
- **Settings**: instance (project key, folders, branch naming), profiles with a switch per workspace and service, tokens
  stored encrypted and never sent back to the page.

Desktop shortcut: `pwsh -File scripts\install-shortcut.ps1` creates "Sprint HQ", which runs `scripts\start-hq.ps1`.

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md); sessions working on the app read [CLAUDE.md](CLAUDE.md).
Released under the [MIT License](LICENSE).
