# Plan: create and merge pull requests from HQ

Status: steps 1–4 are in the code (2026-12) but not tried on a real repository yet. Extends the code host port; see [adding-an-adapter.md](adding-an-adapter.md). Each step ends with `npm test` green and is useful without the
next one.

When it is done you can open a ticket's pull request from its Repos tab, with the description Claude wrote and the
reviewers filled in, and merge it there once the code host says nothing blocks it.

## Decisions

### The open questions

1. **The description comes from the file.** The `pr` preset already writes `sprint-57/DEMO-123-pr.md` (title and
   description, "one section per repo if several"); nothing reads it yet. A session's last message is chat text around
   the description, changes with every turn, and says nothing about which repo it is for. What is missing is a fixed
   format, so the preset gets one: a heading `# <repo folder>: <title>` per repo, and everything up to the next such
   heading is that repo's description.
   - Only a heading that names a repo of the ticket starts a section, so `# …` lines in code blocks do no harm.
   - A file without such headings (written before this change) is used whole for every repo; its first
     `# ` heading is the title, or `DEMO-123 <ticket title>` when it has none.
   - No file → empty description, and the dialog offers "Write PR description" (the preset).
2. **Merge is offered, as the last step, with limits.** HQ can already decline a PR, and merging is the one thing left
   that sends you to the code host. The limits:
   - The dialog lists the code host's own merge checks. Something blocks → the Merge button is disabled and
     the reasons are shown. A check that failed but is not enforced → amber text and a red button.
   - The merge is refused when the PR got new commits after the dialog was opened (decision 4).
   - One PR at a time, and never the default action of a page. No auto-merge, no "merge all repos of the ticket".

   Step 4 can be dropped or postponed without touching steps 1–3.

### Where the proposal does not match Bitbucket or the code

3. **HQ has to send the reviewers itself.** Bitbucket adds default reviewers and code owners to PRs opened in its web
   page; according to Atlassian's community answers it does not for PRs created through the API (open request
   BCLOUD-23871). It also answers 400 when the author is one of the reviewers, so HQ leaves out the token's own user.
   That needs the `read:user:bitbucket` scope, as "requested from me" does today. Without it, the dialog shows
   Bitbucket's error and you untick yourself.
4. **Bitbucket Cloud has no version on a PR.** The merge request takes a message, a strategy and "close source branch",
   nothing to say which state you approved. So `version` is the source commit and the target branch the dialog showed. `mergePr` reads the PR
   again and answers 409 when either is another one. A push in the moment between that read and the merge
   is not caught, except when Bitbucket notices it itself. The argument stays opaque for the page: GitHub and GitLab
   accept the same commit in the merge request and close that gap.
5. **`defaultReviewers(repo)`, without `from` and `to`.** Bitbucket Cloud's list has no branch in it. Add the arguments
   with the first adapter that uses them.
6. **One more port method: `mergeState(repo, id)`.** The merge dialog needs the checks, the allowed strategies and the
   `version`, and only the adapter can ask for them. Bitbucket has an endpoint that simulates the merge checks, so HQ
   does not guess from approvals and builds.
7. **CODEOWNERS can name people that HQ cannot look up.** An owner is an email, `@name`, a workspace group or a team from
   `.bitbucket/teams.yaml`. Bitbucket only finds an email for workspace admins. So:
   - `@name` is matched against the nicknames of the people HQ already gets: default reviewers, and authors and reviewers
     of the repo's open PRs. Exactly one match → ticked. Nicknames are not unique, so two matches count as none.
   - Everything else (emails, groups, teams) is listed as text: "Also owners of these files: …". Nobody is dropped
     silently. The same people are offered as checkboxes, so you can tick the right one yourself.
8. **HQ does not push.** A branch that is not on origin has no "Create PR" button. With unpushed commits or uncommitted
   changes the dialog says how many are not in the PR.

## The port

```js
export const CODE_HOST_PORT = [..., 'defaultReviewers', 'createPr',   // step 1
  'mergeState', 'mergePr'];                                           // step 4
```

| Method | Answer |
|---|---|
| `defaultReviewers(repo)` | `[{ uuid, name, nick }]`; null without a token |
| `createPr({ repo, from, to, title, description, reviewers })` | `{ id, url }`; `reviewers` are uuids |
| `mergeState(repo, id)` | `{ version, state, title, url, source, destination, commit, strategies: [{ id, label }], strategy, checks: [{ text, state, blocking }] }`; `state` of a check is `passed`, `failed`, `pending` or `unknown`; null without a token |
| `mergePr(repo, id, version, { strategy, message })` | `{ state: 'MERGED' }` or `{ state: 'QUEUED' }`; another `version` is a 409 |

`openPrs` gets `nick` on the author and reviewers. Without a token the two writes reject, as `decidePr` does.

Requests (Bitbucket Cloud):

| Use | Request |
|---|---|
| default reviewers | `GET …/effective-default-reviewers` (the repo's and the project's), all pages |
| create | `POST …/pullrequests` with `source`, `destination`, `title`, `description`, `reviewers: [{ uuid }]` |
| merge state | `GET …/pullrequests/{id}` with `fields=+destination.branch.merge_strategies,+destination.branch.default_merge_strategy`, and `GET …/pullrequests/{id}/mergeability/checks` |
| merge | `POST …/pullrequests/{id}/merge` with `merge_strategy`, `message`, `close_source_branch: false` |

- `close_source_branch` is always sent: left out, Bitbucket uses what was set on the PR and may delete the branch.
  "Clean up" also needs the branch on origin to delete the local one safely.
- 202 means queued (a merge queue, or a slow merge). HQ does not wait for it; the PR poll shows the result.
- All writes need both `read:` and `write:pullrequest:bitbucket`. Settings and the setup wizard name both since
  step 1; approving already needed the write one.

## Steps

### Step 1: create in the port (S) ✅

- `lib/code-host/bitbucket.mjs`: `defaultReviewers`, `createPr`, `nick`. The request part of `decidePr` (auth, timeout,
  403 text, Bitbucket's message, forgetting the cached PRs) becomes one `write()` both use. The cache is also cleared
  when the request times out: the PR may exist then.
- `lib/code-host/index.mjs`, and the CodeHost row in `docs/architecture.md`.
- `test/contracts/code-host.contract.mjs`: without a token null / rejects and no request; with one, the shapes, and
  `createPr` without a title rejects. `test/bitbucket.test.mjs`: the body that is sent, all pages of reviewers, the
  list asked again after creating, Bitbucket's 400 text. The fake server has to read request bodies for this.
- `features.js` and `setup.js`: the scopes.

### Step 2: the "Create PR" dialog (M, after 1) ✅

- `lib/prompts.mjs`: the format from decision 1 in the `pr` preset, with the repo folder names. `prPath` next to
  `releasePath` in `readSprint()`, used by the preset and the dialog.
- `lib/parse.mjs`: `parsePrText(md, folders)` → `{ [folder]: { title, description } }`.
- `lib/services/prs.mjs`: `prDraft(t, repoIdx)` and `createPr(t, b)`. Creating asks the code host first, past the
  cache, and answers 409 when the branch already has an open PR; this also covers a second click after a timeout. It
  answers 409 when the branch is no longer the one the dialog showed, and 400 when the target is not a branch on origin.
  Then `changed('remote')`, so open pages and the event log see the PR.
- `lib/routes/prs.mjs`, scope `ticket`: `GET /api/prs/create` (not set up → `{ configured: false }`) and
  `POST /api/prs/create` with `audit`: `Created orders-service #224 (feature/DEMO-123 → develop)`.
- `public/ws/sprint/`: a "Create PR" button in the Repos tab for a repo that is pushed, not merged and has no open PR.
  The dialog: target branch (the repo's base, can be changed), title, description, reviewers as checkboxes, what is not
  pushed. The POST carries what the dialog showed, so what you approved is what is sent. The link to the code host's own
  page stays.
- Demo: `bitbucket()` in `scripts/demo/mock.mjs` ignores the method today and would answer a create with the PR list.
- Tests: `parse.test.mjs` (several repos, old file, `#` in a code block), `services.test.mjs` (existing PR, changed
  branch, unknown target, own user left out), `server.test.mjs` (routes, not set up, event log, preset text).

### Step 3: CODEOWNERS (S, after 2) ✅

- `lib/codeowners.mjs`, pure (add it to `PURE` in `boundaries.test.mjs`): `parseCodeowners(text)` and
  `ownersOf(rules, files)`. Per file the last matching rule wins; the owners of all files are put together. Patterns as
  in `.gitignore`, without `!`, `[ ]` and `\#`, which Bitbucket does not support either. `:random(2)` and the like are
  cut off and the owner is kept.
- The file is read from the target branch, as Bitbucket does: `git show origin/<target>:<path>`, the first that exists of
  `.bitbucket/CODEOWNERS`, `.github/CODEOWNERS`, `CODEOWNERS`, `docs/CODEOWNERS`. Changed files:
  `git diff --name-only origin/<target>...origin/<branch>`. Another target in the dialog asks again: `prDraft(t, repoIdx,
  to)`. A moved file counts with its old path too.
- In the dialog each person shows why they are there ("default", "owns src/api/"), and the owners HQ could not match.
- Tests: `test/codeowners.test.mjs` (last rule wins, folders, `*` and `**`, comments, groups), and one service test with
  a real temp repo.

### Step 4: merge (M, after 1) ✅

- `mergeState` and `mergePr` in the port, the adapter and the kit. The kit checks that another `version` rejects with
  409; the Bitbucket test also checks that no merge request was sent then.
- Check texts are made in the adapter from `check.kind`, `requirement` and `observed` ("2 approvals needed, 1 given"). An
  unknown kind shows its name.
- `lib/services/prs.mjs`: `mergeInfo(repo, id)` and `merge(repo, id, b)`; a check that blocks is a 409 on the server too,
  and so is a check that is open now but was not in the dialog.
  Routes `GET` and `POST /api/prs/merge`, scope `sprint`, with `audit`: `Merged orders-service #219 into develop (squash)`.
- The dialog: title, source → target, the checks, approvals and builds, the strategy (the branch's default first), and
  an optional commit message. The checks could not be read → it says so, with
  the button disabled (the kit's dialog always has one).
- The button: Repos tab for the ticket's open PR, and the Pull requests page only for your own PRs (`mine`).
- Demo and tests as in step 2: blocked, not enforced, new commits, queued.

README (ticket page, the Bitbucket line, "Nothing leaves without you") changes in the step that makes it true.

## Order

1 → 2 → 3, and 4 whenever you want merging. After step 2 the trip to the code host to open a PR is gone.

## To check on a real repository

The docs do not settle these; try them on a scratch repo before the step is called done:

- Step 1: that default reviewers are really not added, and what Bitbucket does with a second PR for the same branches.
- Step 4: that the `fields` request returns the strategies, that the merge request accepts its `type`, and what the merge checks look like on a plan where they are
  only a warning.

## Risks

- **The wrong thing gets merged.** This is the riskiest write in HQ. Guards: the checks, the commit comparison, the
  dialog, and the code host's own rules, which HQ never bypasses. What stays is the short gap in decision 4.
- **A timeout is not a "no".** After 15 seconds (60 for a merge) without an answer HQ does not know if the PR was created or merged. The
  message says so instead of "failed", and the next look at the PR shows which it was.
- **64 KB request limit.** `readJson` refuses larger bodies. A description that long is a mistake; the dialog shows the
  error.
- **Private text.** The description is published to everyone who can see the repo. The dialog shows all of it.

## Not in this plan

Auto-merge, deleting the branch after the merge, draft PRs, editing an existing PR, pushing from HQ, setting the ticket
to "PR" after creating, `teams.yaml` and workspace groups, looking up emails, Bitbucket Data Center.
