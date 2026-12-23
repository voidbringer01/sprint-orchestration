# Contributing to Sprint HQ

Thanks for helping. Bug reports, fixes, new tracker adapters and docs are all welcome.

## Getting started

1. Fork the repo and clone your fork.
2. `npm install` (Node 22 or newer; Windows is the supported platform for now).
3. `npm run doctor` — checks the tools the full test suite needs: Node, Git, PowerShell 7 and the npm packages.
4. `npm test` — everything should pass before you change anything.
5. Run the app against a throwaway workspace so your own data stays out of it:

   ```powershell
   $env:HQ_WORKSPACE = "$env:TEMP\sprint-hq-dev"; $env:HQ_FETCH_MINUTES = '0'; npm start
   ```

   Open http://127.0.0.1:4777 — the setup wizard runs on the empty workspace.

6. Or click through a filled-in sprint: `npm run demo` (http://127.0.0.1:4790). The demo in `scripts/demo/` builds a
   workspace, repos and session transcripts from `test/fixtures/hq` and fakes Bitbucket, Jenkins, Jira, Confluence and
   the agents ([docs/guide.md](docs/guide.md#try-it-on-the-demo)). When a change shows on the screenshots in the README
   or the guide, retake only those, for example `npm run demo:screenshots -- board planning` (the names are the file
   names in `docs/screenshots/`), and commit them. Retake all of them only when the change shows on every page, such as
   the header. With several UI pull requests open, retake once, after the last one is merged.

## Making a change

- Open an issue first for anything bigger than a small fix, so we can agree on the approach.
- Keep pull requests focused: one feature or fix per PR.
- Add or update tests (`test/*.test.mjs`). Server API changes belong in `test/server.test.mjs`, which runs the real server
  on the fake workspace in `test/fixtures/hq`.
- Follow the rules and code style in [CLAUDE.md](CLAUDE.md) — they apply to people as much as to Claude Code sessions.
  In short: no new dependencies without a good reason, no comments that restate the code, LF line endings, match the
  style of the file you are in.
- Never put real company names, hosts, ticket keys, repos, people, emails or tokens in code, fixtures, screenshots or
  commit messages. Use `DEMO-123`, `example.com` and made-up names.

## Adding an API route

Routes are grouped by area in `lib/routes/` (`sprint`, `planning`, `sessions`, `repos`, `prs`, `tracker`, `settings`,
`system`). Add an entry `{ method, path, scope, handler }` to the group it belongs to, or a new group file registered in
`lib/routes/index.mjs`. The conventions (scopes, what a handler receives, how it reports errors) are in
[CLAUDE.md](CLAUDE.md#rules). Put the logic in a `lib/` module with its own test and keep the handler to a few lines.

## Adding an issue tracker

Trackers plug in through `lib/tracker/index.mjs`:

1. Create `lib/tracker/<vendor>.mjs` exporting `create<Vendor>({ url, user, token, board })` that returns an object with
   the methods listed at the top of `index.mjs` (`configured`, `browseUrl`, `me`, `sprints`, `activeSprint`, `issue`,
   `statusChoices`, `transition`, `comments`, `addComment`, …).
2. Register it in `TRACKERS` in `index.mjs`; it then shows up in the setup wizard and in Settings.
3. Add a test against a fake HTTP server, like `test/tracker.test.mjs` does for Jira.

A code host (GitHub, GitLab, …) or CI server (GitHub Actions, …) plugs in the same way through `lib/code-host/index.mjs`
or `lib/ci/index.mjs`. Its test also calls the conformance kit in `test/contracts/` with a fake server, as
`test/bitbucket.test.mjs` and `test/jenkins.test.mjs` do. The services in `lib/services/` need no change; for now
`lib/runtime/container.mjs` always builds Bitbucket and Jenkins, so a second one also needs a setting that picks it there.

## Pull requests

- Describe what changed and why, and how you tested it (tests, and what you clicked through in the app).
- `npm test` must pass.
- By submitting a pull request you agree that your contribution is licensed under the [MIT License](LICENSE).

## Reporting security issues

Please do not open a public issue for a security problem (for example a way to read tokens, or to make the local server
act on a request from another site). Report it privately through GitHub's security advisory form on the repository.
