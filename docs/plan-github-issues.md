# GitHub Issues integration

## Goal

Develop Sprint HQ using the issues in `voidbringer01/sprint-orchestration` (the current Git remote). A fresh profile should be able to connect, pick an issue, plan work locally and follow the issue back to GitHub without configuring Jira, a GitHub Project, milestones or a separate code host. The repository is configurable.

Start with one GitHub.com repository per profile. GitHub owns the issue number, title, body, comments and open/closed state. HQ owns the local plan, sprint dates, board columns and work notes. Refreshing remote data must never rewrite a local plan or publish changes.

## Proposed GitHub issues

Each section below can ship as a separate issue. Complete 1–3 for a usable read-only release. Add writes in 4–5.

### 1. Connect a GitHub repository and read one issue

- Register `lib/tracker/github.mjs` in `lib/tracker/index.mjs`. Use the existing container and tracker routes. Keep Jira defaults for existing profiles.
- In setup and Settings, show repository URL and token for GitHub. Hide account email and board ID. Parse the owner and repository from a validated GitHub.com URL and send credentials only to the fixed GitHub API origin. Use the existing secret store. Require a new credential when changing providers so a saved Jira token cannot be sent to GitHub or vice versa.
- Test the connection against the signed-in user, repository and issue list. Explain invalid credentials, inaccessible repositories, disabled Issues and rate limits separately where the API allows. Start with a fine-grained token limited to the selected repository with Issues read access.
- Implement issue detail, Markdown description, browser links and paginated comments. Reject a pull request even when looked up by number. Cache reads per repository and account and honor fresh requests.
- Extend the tracker contract and service/UI capability checks for trackers without remote sprints or enabled writes. Preserve existing adapter behavior when flags are absent. Test with mocked HTTP responses.

**Done when** a read-only profile can open an existing local ticket and see the corresponding GitHub issue and comments. No sprint or write request is required.

### 2. Pick GitHub issues for a local board or sprint

- Add an optional repository issue list to the tracker interface and expose it through the tracker service and routes. Default to all open issues, including unassigned ones. Offer an assigned-to-me filter and direct lookup by number. Follow pagination and exclude entries with a `pull_request` field before displaying results.
- Add a picker to board intake and local sprint planning. Preview number, title, labels and assignee. Pass selected issues through the existing local ticket creation flow. Keep sprint dates local and hide the remote sprint selector when unsupported.
- Keep HQ's project-prefixed keys on disk. For example, with project key `HQ`, issue `#42` maps to `HQ-42`. Accept `#42`, `42` and matching issue URLs in the picker. Avoid interpreting arbitrary Markdown headings or cross-repository references as local tickets.
- Bind imported tickets to their source repository and number. Flag existing key collisions for explicit linking. Block silent remapping when the profile changes repositories.

**Done when** an unassigned issue on page two can be added once, reopened after restart and followed to the correct GitHub URL. Repeating the import creates no duplicate.

### 3. Compare tracked issues with the local board

- In `lib/services/tracker.mjs`, compare linked tickets directly by number in both board modes. Keep unselected backlog issues out of missing-ticket warnings. Retain the existing assigned-only Kanban contract for adapters that use it.
- Map open to an unknown progress category and closed to done. Report closed issues with unfinished local work and open issues marked done locally. Show the closure reason when available. An open issue alone says nothing about whether work has started.
- Reuse polling, cache and manual refresh. Bound concurrent requests, respect rate-limit retry times and surface partial failures as unavailable. Never treat a failed lookup as a closed or deleted issue.

**Done when** closing or reopening an issue on GitHub updates the comparison after refresh without moving a local card. An open issue in progress produces no false warning.

### 4. Post comments and close or reopen issues

- Enable writes explicitly with Issues read/write access. Reuse the audited comment and transition routes. Show the target repository and number before submitting. Support Markdown comments, including existing release and test summaries.
- Offer close and reopen only where applicable. Refresh state before submission, invalidate affected caches afterward and preserve drafts on failure. Avoid automatic retries of uncertain writes. Keep local board moves independent.

**Done when** the user can post one comment, close and reopen a linked issue. Read-only mode blocks writes on the server as well as in the UI.

### 5. Create an issue from HQ

- Use the optional tracker creation flow with a single generic Issue choice, title and Markdown body. Remove the contract test's assumption that every creator supports subtasks while retaining Jira coverage.
- Return the new number and URL, then offer local import. If local import fails, keep the remote link and retry only the import.

**Done when** creating an issue and importing it produces one remote issue and one linked local ticket.

## Release checks

Run the tracker contract, adapter boundary, server fixture and shell tests, then `npm test`. Include regression cases for Jira and profiles with no tracker. Verify token redaction, provider switching, pagination, PR exclusion, duplicate imports, repository changes, permission failures and rate limits. Update the guide and adapter documentation. Smoke-test writes only in a designated disposable repository.

Leave multi-repository boards, GitHub Projects, milestone mapping, automatic label changes, webhooks, mentions, worklogs and pull request integration for later.

## API references

Use the GitHub REST documentation for [issues](https://docs.github.com/en/rest/issues/issues), [comments](https://docs.github.com/en/rest/issues/comments) and [pagination](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api).
