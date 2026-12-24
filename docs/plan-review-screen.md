# Plan: the review screen

Status: approved 2026-12-23. All six steps are in the code. The look and the flow are in
[review-screen-prototype.html](review-screen-prototype.html): open it in a browser and click through it once. This plan
says how it becomes the ticket's **Changes** tab, and later the pull request page. Each step ends with `npm test` green
and is useful without the next one.

Agents write code faster than it can be read. When the plan is done, a change is read one file at a time in a useful
order, notes go back to the agent together, and the next round shows only what changed since then.

## The plan on one page

| Step | What it gives | Size |
|---|---|---|
| 1. Snapshots | New files are part of the diff. One way to compare "all", "not committed" and "since my review" | M |
| 2. The screen | One file at a time, guided order, side by side, changed words, folded lines, keys | L |
| 3. Read marks and notes | Both survive a reload. A file that changes becomes unread again | M |
| 4. The review loop | Send notes to an agent, then see only what it changed, with a status on each note | M |
| 5. Evidence | Findings next to their line; criteria and commits above the code | M |
| 6. Pull requests | The PR page uses the same screen | L |

Steps 1 to 4 are the product. Steps 5 and 6 can wait or swap places. There is no new dependency and no new service.

## What was agreed, and what is proposed

Agreed with the prototype: one file at a time, the guided order with a "Skim" group, notes on lines, the prompt shown
before it is sent, and "New since my review" after a round.

Everything below is a proposal. These four differ from the prototype and deserve a look:

1. **"Agent's reason" becomes "Commits".** No agent records a reason per file today. The header shows the subjects of
   the commits that touched the file, which is real data. A written reason is in [Later](#later).
2. **"Must be true" shows only linked criteria.** HQ knows which test proves a criterion only when it was linked under
   Acceptance evidence. An unlinked criterion is "unknown" on the ticket's list, never a guess on a file.
3. **A note is never marked as solved by HQ.** HQ can see that the line changed, not that the change is right. Only
   **Resolve** closes a note.
4. **Notes open a new session.** Background write runs refuse a worktree with uncommitted changes, which is the normal
   state during a review. Continuing the session that wrote the code is the first item in [Later](#later).

## Approaches

| Approach | For | Against |
|---|---|---|
| **A. A new screen on Git snapshots (proposed)** | New files, rounds and read marks all come from one mechanism. Loads one file at a time, so large changes stay fast | Replaces the Changes tab, not only its look |
| B. Improve the two viewers that exist | Smallest first change | Keeps two renderers, and "since my review" is still not possible for uncommitted work |
| C. Embed a diff library or editor | Syntax colours for many languages at once | A dependency (the repo has one), a look that is not HQ's, and none of the loop |

## Decisions

### Comparing

1. **A snapshot is a Git tree of the worktree as it is now.** HQ copies the worktree's index file to a folder of its
   own, runs `git add -A` there and `git write-tree`, with `GIT_INDEX_FILE` and `GIT_OBJECT_DIRECTORY` pointing to that
   folder. `repairTree` in `lib/services/headless.mjs` does almost the same. Three comparisons follow:

   | On the page | From | To |
   |---|---|---|
   | All changes | merge base with the base branch | snapshot |
   | Not committed | `HEAD` | snapshot |
   | New since my review | the snapshot kept at the last round | snapshot |

   A branch without a worktree uses its last commit as "to", and has no "Not committed".
2. **Looking leaves nothing behind.** The folder of a snapshot is deleted after the answer, as in `repairTree`. Only
   the snapshot of a round is kept, one per ticket and repo, in `workspace/local-reviews/`.
3. **Large new files are left out.** An untracked file over 1 MB is excluded from the snapshot and listed as "too large
   to show". Files ignored by Git never enter it.
4. **The page loads the list first, then one file.** The list has names, counts and states. The file comes with its full
   context, so "Show 12 unchanged lines" needs no further request. A file over 5,000 lines or 1 MB comes with three
   lines of context and no unfolding. The 3 MB cut in the middle of a patch goes away.

### Reading

5. **The order is rules, not a model.** `Read closely`: code, files with findings first, worst first. `Then check`:
   tests and configuration. `Skim`: generated, vendored and lock files, pure renames, and files where only indentation
   changed. **By path** is one click away. Nothing is hidden: a Skim file says why it is there and opens with a button.
6. **Indentation is a real change in some languages.** Python, YAML, Makefiles and similar files never go to Skim for it.
7. **Syntax colours are a small tokenizer**: comments, strings and keywords. It does not know every language, and a
   wrong colour never changes the text. A library is worth its cost only if this proves too weak in daily use.
8. **The page never repaints under the reader.** When the files change, a line above the code says so, with
   **Show the new version**. HQ asks again when a session reports activity, when Git state changes and when the window
   gets focus. There is no new timer.

### Marks, notes and rounds

9. **A read mark belongs to the content.** HQ stores the file's blob id with the mark. Another blob id means unread. A
   commit or a rebase that leaves the file as it was keeps the mark.
10. **Notes and marks are kept in the workspace, not in the browser:** `workspace/local-reviews/<KEY>.json`. That is
    where the agent's context file can read them.
11. **A round ends when notes are sent, or when the last unread file is marked read.** HQ keeps the snapshot that was on
    the screen. If the files changed in the meantime, it answers 409 and the page shows the new version. Notes stay.
12. **Notes reach the agent through the context file.** `context/<KEY>.md` gets a **Review notes** section with file,
    line, the code and the note in full. The prompt names that section. A prompt alone is not enough: `flatPrompt` joins
    its lines and replaces `"` and `%`, which damages code, and it is limited to 8,000 characters.
13. **A sent note shows one of three states**, from the Git diff between the round's snapshot and now: "Changed here",
    "Changed nearby" (within five lines) or "Not changed". A deleted file counts as "Changed here".
14. **Read marks, notes and rounds stay behind the `diffnotes` switch** (Review tools, on by default). Without it the
    screen only reads.

## Data

```js
// workspace/local-reviews/<KEY>.json, written like measures: a .tmp file, then a rename
{ repos: { 'orders-service': {
  round: { tree: '<sha>', at: '2026-12-23T10:00:00Z' } | null,   // objects in local-reviews/<KEY>/<repo>/
  read: { 'src/main/…/PaymentClient.java': '<blob>' },
  dismissed: ['<run id>:<index>'],                               // step 5
  // near: for a removed line, the line of the new version after it. A resolved note is deleted.
  notes: [{ id, path, side: 'new' | 'old', line, end, code, body, state: 'draft' | 'sent', at, sentAt, near, change }],
} } }
```

`local-reviews/` goes into the list of `ensureIgnored` in `lib/setup.mjs`: a snapshot holds copies of source files. The
folder is not under `reviews/`, because the watcher there reports every `.json` as a finished PR review.

| Route (scope `ticket`) | Answer |
|---|---|
| `GET /api/changes?repo&scope` | `{ tree, round, files: [{ path, oldPath, status, add, del, blob, group, skim, local, read, notes }], left }` |
| `GET /api/changes/file?repo&scope&path` | `{ tree, file, notes, findings }`: one parsed file, with everything already placed on its lines |
| `POST /api/changes/read` | `{ repo, path, blob, read }`, the blob the page showed |
| `POST /api/changes/note` | add, change, resolve or remove a note |
| `POST /api/changes/dismiss` | `{ repo, finding }`, hides a finding of the agent review |
| `POST /api/session` with `review: { repo, tree }` | today's route; `review` replaces `diffAnchor` |

A `path` is accepted only when it is in the list of changed files, and goes to Git as `:(literal)<path>` after `--`.
No route reads the worktree by a path from the page. The marks and notes write only HQ's own folder, so they need no
dialog. Starting the session keeps its dialog.

## Steps

### Step 1: snapshots (M) ✅

- `lib/services/review.mjs` (new): `snapshot(worktree, dir)`, the comparisons, the file list and one file. `repairTree` stays
  as it is: it starts from `HEAD` on purpose, because a copied index hides files marked "assume unchanged".
- `lib/patch.mjs`, pure: `parseRaw` for the list with its blob ids, and `groupOf(file)` for decision 5, taking over
  `category()` of `review-bundle.js`.
- `lib/routes/repos.mjs`: the two GET routes. `/api/diff` stays until step 2.
- Tests on a real temporary repo: a new file with its content, a rename, a deleted file, a binary file, names with
  spaces and umlauts, a linked worktree, an ignored file, a 2 MB untracked file, a branch without a worktree, a path that
  is not in the list. The user's index, status and object count are the same before and after. `patch.test.mjs`: every
  group, and indentation in Java against YAML.

### Step 2: the screen, read only (L, after 1) ✅

- `public/ws/sprint/review/` (new): `view.js` (header, file list, one file), `code.js` (rows, folds, side by side, changed
  words, colours; pure and tested). Styles go to `sprint.css` with the existing tokens. The prototype is the reference;
  its code is not copied as it is.
- The address becomes `#/sprint/t/<KEY>/changes/<repo>/<file>`. Existing links to `changes` and `changes/<repo>` still work.
- Keys: `j` and `k` for the next and previous file, `s` for side by side; not while typing. Each has a visible button.
- What the tab has today stays. The repo picker with **Review** and **PR description**, and the failed build, stay on
  top. Review together, schema changes, test selection and the maintenance scout move into one fold below the code.
- **Start at …** in the file list goes away: every file is one click away in the list.
- `/api/diff` goes away once nothing calls it. The triage, review and description runs keep `repoDiff`.
- Demo: `DEMO-4122` gets an uncommitted change, a new file and a file with only new indentation. (Planned for `DEMO-4033`,
  but its task receipts and write runs need a clean worktree.)
- Tests: pairing of changed lines, changed words, folds, colours that never drop or change a character, every text
  escaped. `demo.test.mjs`: the page opens on the first file. Retake the screenshots that show Changes.

### Step 3: read marks and notes (M, after 2) ✅

- `lib/services/review.mjs`: loading, saving, marks and notes. A file that does not parse answers 409 with its path, as in
  `measures.mjs`, and is not overwritten.
- The page: **Mark read**, which goes on to the next unread file, the progress line, `v`, "changed again", and a note under its line. A second line
  number with Shift selects a range, which replaces today's "Through line" field.
- The notes of a draft follow their code by text when the file changes. When the code is gone, the note goes to the top
  of the file with "was on line 42". No note is dropped.
- `public/ws/sprint/diff-notes.js` goes away.
- Tests: a mark after a commit, after an edit and after an edit that is undone; notes after a reload; a broken JSON file;
  two repos of one ticket.

### Step 4: the review loop (M, after 3) ✅

- `lib/context.mjs`: the **Review notes** section with its limits (50 notes, 1,000 characters each), and `review_notes` as
  a part of the MCP read tool. `workspace-template/templates/presets/reviewnotes.md`: the preset, editable like the others.
- **Send 2 notes…** opens the session dialog with that preset, the notes as they will be sent, and the worktree
  selected. On start HQ keeps the snapshot first, then starts the session, then marks the notes as sent. If the start
  fails, the round before it stays.
- **New since my review**, the states of decision 13, **Resolve** and **Ask again**.
- When the snapshot of a round is gone, the page says so and shows all changes. The Cleanup dialog removes the folder
  together with the worktree and lists it.
- The preset is offered only when the dialog opens from Changes. The context file gets the notes of that repo and that batch;
  a session opened for something else gets none. `review_notes` answers with the notes last sent.
- Tests: the round trip on a real repo with every note state; 409 when the files changed before sending; a start that
  fails; quotes, `%` and line breaks in a note arrive unchanged in the context file. The demo's fake agent changes one of
  two noted files, so both outcomes show.

### Step 5: evidence (M, after 2) ✅

- Findings of the newest `review` run of this branch sit under their line, with **Add to my notes** and **Dismiss**. The
  run stores the text of each line when it ends, so a finding follows its code. One whose line changed is shown at the
  top of the file as "on an older version".
- The header shows the commits that touched the file, and the criteria whose linked test is in it, with `met`, `unmet`
  or `unknown` from `lib/services/evidence.mjs`.
- "Every file is read" also counts open notes and undecided findings.
- **Add to my notes** settles a finding when its note is sent and resolved. Removing the note before that brings the finding back.
- A review that ends while the page is open is offered like a new version, because its findings move the code.
- Tests: a finding on a moved line, on a changed line and without a line; a dismissed one stays away after a reload and
  comes back with a new run.

### Step 6: pull requests (L, after 5) ✅

- `#/sprint/prs/<repo>/<id>/changes` uses the same view. The diff and the threads still come from the code host
  ([plan-pr-diff-comments.md](plan-pr-diff-comments.md), decision 1); **Reply**, **Suggest fix**, **Start session** and
  reminders stay as they are. The list has no lines: `/api/prs/changes/file` sends one file, as for a ticket.
- `fillLines` in `lib/patch.mjs` puts the unchanged lines between the hunks of the host's diff, from the file in the PR's
  commit. So folded lines need only that one commit in the clone. When the text does not fit the diff, the hunks show.
- A read mark is a hash of the file's part of the diff, without line numbers. The blob ids of the hosts are shortened: 12
  characters on GitHub, 9 on Bitbucket, each checked on one public PR on 2026-12-23.
- The checkpoint is a round in `local-reviews/<repo>-PR<id>.json`: `{ commit, at }`, set when the last file is marked read. It
  replaces **Save reviewed commit**. A checkpoint saved in a browser before is not taken over.
- **New since my review** is the Git diff between the two commits, without files that only came in with a merge of the
  target branch.
- The findings of the PR review sit under their lines while the PR is at the commit the agent read. They have no **Add to my notes**
  or **Dismiss**: a PR has no notes. `review-decisions.js` keeps its notes until they have a place here.
- Tests: `test/pr-review.test.mjs`, on a real clone: marks after a merge that moves the lines, a finished round, a rewritten
  branch, a commit that is not in the clone, findings, broken marks and the switch.

## Checked before writing this

Tried on 2026-12-23 with Git 2.53 on Windows, in throwaway repositories:

- A snapshot of a worktree with 20,000 files took 0.2 s with a copied index and 4 s with `read-tree HEAD`.
- New files, a staged rename and a path with a space were in the tree. An ignored file and an excluded large file were not.
- The user's index and object store were the same afterwards, in a normal checkout and in a linked worktree.
- Two snapshots in separate folders can be compared with both in `GIT_ALTERNATE_OBJECT_DIRECTORIES`.

Not checked: sparse checkouts, submodules, Git LFS, and repositories much larger than that.

## Risks

- **Read marks can give false safety.** They say that a file was opened and ticked, nothing more. The page says "read",
  never "approved".
- **The guided order can put something important under Skim.** The rules are plain and tested, the reason is shown, and
  Skim files count as unread like all others.
- **Copies of source code in the workspace.** One snapshot per ticket and repo, ignored by Git, removed by Cleanup. It
  holds only files that Git would accept with `git add -A`; a secret in a file that is not ignored would be in it.
- **An agent that edits while its change is read.** Decisions 8 and 11: the screen stays still, and a round can only be
  kept from the version that was on it.
- **Step 2 replaces a tab with many small panels.** They move, and their tests stay, before anything is removed.

## Later

- Continue the session that wrote the code with the notes, instead of opening a new one.
- A reason per file, written by the agent review: its answer gets a `files` list, shown as "The agent review says".
- New line comments on a PR, which needs a new method in the code host port.
- Accept or discard a single hunk. HQ writes no code changes of its own today.
- One round across the repos of a ticket, moved-code detection, image previews, "show all files on one page".
