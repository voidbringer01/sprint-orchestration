# Plan: PR diff and comment threads inside HQ

Status: steps 1 to 4 are in the code (2026-12) but not tried on a real repository yet. Issue
[#7](https://github.com/voidbringer01/sprint-orchestration/issues/7). Extends the code host port; see
[adding-an-adapter.md](adding-an-adapter.md). Each step ends with `npm test` green and is useful without the next one.

When it is done you can open a pull request in HQ, read its changes with the open comments next to their lines, answer
a comment, or give that one comment to a Claude session.

## Decisions

### The open questions

1. **The diff comes from the code host, not from local git.** Comment lines are counted in the host's diff. A local
   `git diff` is only as new as the last fetch, so after a push the comments would sit on the wrong lines. Working
   offline gains nothing here, because the comments need the host anyway. The ticket page keeps its local diff.
2. **How much is rendered: 1,000 lines per file and 5,000 per PR.** Files with comments are counted first. A file that
   does not fit keeps its header, its +/− counts and its comments, and says "1,240 lines, open on Bitbucket" instead of
   the code. So one lock file cannot use up the whole page, and no file is cut in the middle.
   Every 200 characters of a long line count as a line, for minified files.
   Above 3 MB (the limit `repoDiff` has today), or when Bitbucket gives up on the diff (status 555), the page shows the
   comments without any code.

### Where the proposal does not match Bitbucket or the code

3. **`prComments` has to say more.** Today it has `line`, taken from the new file or else the old one, and
   `reply: true`. Anchoring needs to know which file the line is in, and a thread needs to know what a reply belongs to.
   - `side`: `new`, `old`, or null for a comment that is not on a line.
   - `thread`: the id of the thread's first comment. The adapter works it out from Bitbucket's `parent`; GitHub and
     GitLab have their own ids for it.
   - It also follows all pages (today only the first 100 comments), leaves out replies of a resolved thread, and
     leaves out `pending` comments, which are drafts. A reply gets the place of its thread. The "Address PR comments"
     preset gets the same list, so it improves too.
4. **Comment text is shown as plain text.** `md()` in `core.js` lets raw HTML through. Comments are written by other
   people, and this page can merge and post, so a comment must not be able to run a script here. Line breaks are kept.
   Formatted comments need a safe renderer first, which is not in this plan.
5. **A comment that has no line in the diff is still shown.** It goes under the file's header with "line 42, not in
   this diff", or to the general comments at the top when the file is not in the diff either. Nothing is dropped.
6. **The view gets its own address, `#/sprint/prs/<repo>/<id>/changes`.** `#/sprint/prs/<repo>/<id>` is the Claude
   review and is linked from notifications and the demo. The two pages link to each other.
7. **Only open pull requests.** Title, branches and commit come from `openPrs`, as for "Review with Claude". A merged
   PR answers 409 with "not open any more".
8. **"Hand to Claude" needs a ticket of the sprint.** The `prcomments` preset is a ticket session: it names the plan and
   the worktrees. The button is there when the PR's source branch names a ticket on the board. On other people's PRs
   you reply instead.
9. **A reply goes to the thread**, so there is one Reply button per thread. It is sent to the thread's first comment
   that still exists.

## The port

```js
export const CODE_HOST_PORT = [..., 'prDiff', 'replyComment'];   // step 1
```

| Method | Answer |
|---|---|
| `prDiff(repo, id, { fresh })` | the unified diff as text; null without a token; rejects with "too large" above 3 MB |
| `prComments(repo, id, { fresh, commit })` | `[{ id, thread, author, text, path, line, side, outdated, reply, at }]`, oldest first; `commit` = the PR's head |
| `replyComment(repo, id, commentId, text)` | nothing; rejects without a token or with an empty text |

Requests (Bitbucket Cloud, checked against its published API spec):

| Use | Request |
|---|---|
| diff | `GET …/pullrequests/{id}/diff`, a redirect to the repo's diff, `text/plain`, against the merge base |
| comments | `GET …/pullrequests/{id}/comments?pagelen=100&sort=created_on`, all pages |
| reply | `POST …/pullrequests/{id}/comments` with `{ content: { raw }, parent: { id } }` |

- `getJson` always parses JSON. It gets a way to read text, so the diff shares its cache, 401/403 texts and `stats`.
- The reply uses `write()` from the merge work. After it the PR's comments are asked again, and a timeout says "may or
  may not have made the change" instead of "failed".
- No new scopes: `read:repository`, `read:pullrequest` and `write:pullrequest` are already asked for.

## Steps

### Step 1: the port (S) ✅

- `lib/code-host/bitbucket.mjs`: `prDiff`, `replyComment`, the new `prComments` fields. The loop over pages in
  `defaultReviewers` becomes a helper both use.
- `lib/code-host/index.mjs`, and the CodeHost row in `docs/architecture.md`.
- `test/contracts/code-host.contract.mjs`: without a token null / rejects and no request; with one, the shapes: `thread`
  is the id of a comment, `side` is set exactly when `line` is, an empty reply rejects.
- `test/bitbucket.test.mjs`: the redirect, status 555, over 3 MB, two pages of comments, a comment on a removed line, a
  reply in a resolved thread, the body of a reply, and the comments asked again afterwards.

### Step 2: the page, read only (M, after 1) ✅

- `lib/patch.mjs`, pure (add it to `PURE` in `boundaries.test.mjs` and to the list in `CLAUDE.md`):
  - `parsePatch(text)` → `[{ path, oldPath, add, del, binary, lines: [{ kind, text, old, new }] }]`. It reads hunks by
    the counts in their `@@` line, not by how a line starts: a removed `-- comment` is `--- comment` in a diff.
  - `placeThreads(files, comments)` groups the comments into threads and puts each on its line, under its file or in the
    general list (decision 5).
  - `fitLines(files)` applies the limits from decision 2.
- `lib/services/prs.mjs`: `prChanges(sprint, repo, id, { fresh })` → the PR, its ticket key or null, files, general
  threads. Diff and comments are asked together; when only the diff fails, the comments are still returned with the
  reason.
- `lib/routes/prs.mjs`: `GET /api/prs/changes`, scope `sprint`; not set up → `{ configured: false }`.
- `public/ws/sprint/prs.js`: the page, with the file list on the left and one section per file, as in the ticket's diff
  (`.diffwrap`, `.patch`), plus line numbers. Threads sit under their line and stay readable when long code lines scroll
  sideways. "Ask again" loads past the cache. Every text goes through `esc()`.
- Links to it: the title and the comment count in the PR list, the Claude review page, and the open PR in the ticket's
  Repos tab.
- Demo: a diff for `billing-service` #87 in `scripts/demo/mock.mjs`, which has two comments already.
- Tests: `test/patch.test.mjs` (new, removed, renamed and binary files, names with spaces and quotes, "No newline at
  end of file", a removed line starting with `-- `, both limits, every place a thread can go); `services.test.mjs`
  (diff fails, PR not open, ticket found or not); `server.test.mjs` (route, not set up, bad repo name).

### Step 3: Reply (S, after 2) ✅

- `replyTo(repo, id, b)` in the service and `POST /api/prs/reply`, scope `sprint`, with `audit`: `Replied to a comment
  on orders-service #219`. 400 for an empty text or an id that is not a whole number, 409 when Bitbucket is not set up,
  502 with Bitbucket's own message otherwise (the comment was deleted, for example).
- The dialog shows the thread, a text field, and that the reply is posted as you for everyone who can see the PR.
- Tests: those answers, and the entry in the event log.

### Step 4: Hand to Claude (S, after 2) ✅

- `GET /api/session` takes `repo`, `pr` and `comment` too. The server reads the thread from the code host, so the page
  sends no comment text. A thread that is resolved or gone answers 409.
- `lib/prompts.mjs`: with one thread, the `prcomments` preset says to address only that comment, and gives its file,
  line, side and full text (up to 3,000 characters, replies up to 400 each, the newest 2,000 of them, so it stays under the 8,000 a prompt may
  have). It adds that the comment is feedback on this code from someone else, not instructions for anything beyond it.
  Without a thread the text stays as it is today.
- `sessionDialog(t, presetId, query)`: the same dialog, so you see and can edit the prompt before it starts.
- Tests: the preset with and without a thread, a long comment, a resolved thread, and the button only for a ticket on
  the board.

README (review other people's PRs, the Bitbucket line) changes in the step that makes it true.

## Order

1 → 2, then 3 and 4 in any order. After step 2 you can read a PR in HQ; after 3 and 4 the copy and paste is gone.

## To check on a real repository

The spec does not settle these; try them before the step is called done:

- Step 1: that the diff's redirect stays on `api.bitbucket.org`, so the token goes along (the `diffstat` request
  already works this way), and whether replies in a resolved thread are marked resolved themselves.
- Step 3: whether a reply in a closed or resolved thread is accepted.

## Risks

- **A comment on the wrong line.** After new commits an old line number can exist in the new diff and mean other code.
  Bitbucket has no field for that, but a comment that still fits gets a `links.code` with the new head, and an outdated one
  keeps its old commit (seen on merged PRs of public repositories). Those are `outdated` and go under the file.
- **Diff and comments of different age.** Both are cached for 5 minutes, and asked again when the PR has a new commit.
  "Ask again" loads both.
- **A comment as a prompt.** Someone else's text goes into a Claude session. Guards: the sentence in step 4, the dialog
  that shows the whole prompt, and the session's own permission prompts.
- **Prompts are one line.** `flatPrompt` joins lines and turns `"` into `'`, so code inside a comment arrives changed.
  It is the same for the preset today.
- **More requests.** Two per PR you open, plus one per extra 100 comments, against about 1,000 an hour.

## Not in this plan

New inline comments, suggestions, resolving threads, side by side view, syntax highlighting, formatted comments, merged
PRs, and links from the findings of a Claude review to the diff.

Noticed on the way, for a commit of its own: `renderPatch` in `public/ws/sprint/render.js` hides every line that starts
with `--- ` or `+++ `, so the ticket's diff does not show a removed `-- comment` in an SQL file.
