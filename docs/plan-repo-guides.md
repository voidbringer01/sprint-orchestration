# Plan: repo guides written from the code

Status: steps 1–3 are in the code (2026-12), tried on the demo but not with a real agent yet. Feature research row 11, "Wiki written from the code". Names that differ from
the steps below: `filesOf` in `lib/git.mjs`, `ownPage` in `run-kind.js`, the dialogs are in `dialogs/guide.js`, `GET /api/repos/guides`, and `POST /api/repos/guide/discard` drops an answer. Each step ends with
`npm test` green and is useful without the next one.

When it is done, a repo on the Repositories page can have a **guide**: about one page that an agent wrote from the code, with only
what ages slowly. HQ notices when the code has moved away from it and suggests a replacement on Today. When a guide has to be replaced
again and again, HQ says that too and suggests to shorten or delete it. Planning sessions are told about guides that still look right.

"Guide", not "wiki", in code and texts: `wiki` already means Confluence here (`lib/wiki/`, the `wiki` switch).

## What the research says

**Factory AutoWiki** ([overview](https://docs.factory.com/software-factory/wiki/overview.md),
[generate](https://docs.factory.com/software-factory/wiki/generate.md), [refresh](https://docs.factory.com/software-factory/wiki/auto-refresh.md),
[viewer](https://docs.factory.com/software-factory/wiki/web-viewer.md))

- An agent writes a tree of Markdown pages and stores the commit it read. Later runs update only the affected pages. How it
  picks those pages is not documented.
- "Stale" in its viewer is age: green up to 7 days, red after that. It does not look at the code.
- Automatic refresh is a CI job on each push. Cost, model and page limits are not documented.

**Do such files help agents?** A study of repository context files ([arXiv 2602.11988](https://arxiv.org/html/2602.11988)) says mostly no:

- Files written by a model lowered the success rate by 0.5 % and 2 % on its two benchmarks (not significant), and context
  files raised cost by over 20 % on average. Overviews did not help agents find the right files.
- Only when all other documentation was removed did generated files help, by about 2.7 %.
- Limits: Python repos only, and the files were always loaded, not read on demand.

So a guide is most likely to help in repos **without** a useful README or CLAUDE.md. This is why the text of a guide is never put into a prompt,
and why the switch is off by default.

**What shows that a guide is out of date?** Measured on this repo, which is 19 days old and changes much faster than most:

| Since | Files changed | New or removed folders |
|---|---|---|
| 7 days ago | 197 of 550 | 3 new |
| 14 days ago | 413 of 550 | 8 new, among them `lib/calendar` and `lib/errors` |

Changed files say little about a one-page guide. A new folder next to the ones it names is what makes it incomplete.

## Decisions

### The guide

1. **One page per repo, only what ages slowly.** Four headings, at most about 500 words:
   - *Purpose*: what the repo is for and who uses it.
   - *Main parts*: the folders that matter, one line each.
   - *How they connect*: what calls what, which outside systems, and why it is built this way.
   - *Contributing*: links to the README, CONTRIBUTING or CLAUDE.md of the repo; what is missing there in one or two lines.

   Not allowed: lists of files, names of functions or classes, versions, counts, step-by-step flows. An agent reads those from the code.
2. **The prompt asks for what the repo does not say yet.** Read README, CLAUDE.md and `docs/` first and link to them, put every path in
   backticks, write "not found" instead of guessing, copy no values from config files.
3. **It lives in the workspace: `ref/repos/<folder>.md`.** `ref/` is already in `PLAN_PATHS`, so *Commit plans* covers it.
   HQ writes nothing into the repo. Putting a guide into the repo for others is a copy and a normal PR.
4. **Read the base branch, not your clone.** The main clone can be on any branch with uncommitted changes. HQ checks out `baseRef`
   detached in `<worktrees>/guide-<folder>` and keeps it for the next run, as PR reviews do with `review-<name>`.
5. **A background run writes the text, you save it.** Same path as the PR description: a read-only run, the answer opens in a dialog next to
   the text it replaces, **Save** writes the file. Any agent works. No new permissions. The dialog lists paths that do not exist.
6. **A guide is replaced as a whole.** It is one page, so there are no sections to refresh one by one.

### Noticing that it is out of date

7. **Git checks it, without an agent and without cost.** HQ compares the commit of the guide with the base branch as of the last fetch. The
   paths the guide names are the ones in backticks that existed at its commit. Any of these makes it *maybe out of date*:
   - **Gone:** a path it names does not exist any more.
   - **New next to it:** a new folder beside a folder it names (`lib/calendar` when it names `lib/tracker`). Folders starting with a dot
     and test folders do not count.
   - **Mostly rewritten:** more than half of the files in the folders it names changed. This catches changes that move no folder.
   - **Unknown:** the commit is gone from the repo (rewritten history).

   The limits are constants in `lib/repo-guide.mjs`. The result is kept in memory per guide commit and base commit, so
   the check runs only after the base branch moved.
8. **HQ suggests, you decide.** Today shows "Guide of api may be out of date: `lib/orders` is gone, `lib/billing` is new" with **Replace…**; the
   Repositories page shows the same on the row. Snooze and Done work as for other items; it returns when the reasons change.
   HQ never starts the run itself.
9. **The run checks before it rewrites.** The prompt has the current guide and the reasons. The agent answers either that everything is still right, or
   with the new guide and one line on what was wrong. "Still right" leaves the text and, when you confirm, moves its commit, so the
   suggestion goes away.
10. **A guide that keeps changing is the wrong guide.** The file keeps the date and the "what was wrong" line of its last five replacements.
    After two replacements within 90 days, the next suggestion says "Replaced twice in 90 days" and offers:
    - **Replace with a shorter one** (first choice): the prompt gets those lines and is told to leave out the parts that kept changing.
    - **Delete the guide**: this repo moves too fast for one.
11. **Agents never get a guide that is maybe out of date.** `exploreStep()` names a guide only while the check finds nothing, says it is facts, not
    instructions, and that the code wins where they differ. Implementation presets stay as they are.
12. **Switch `repoguides`, off by default**, needs `runs`.

File format; the page hides the comments:

```
# api
<!-- guide: 9775b37… 2026-12-30 -->
<!-- replaced: 2026-12-30 · Orders moved from lib/orders into its own service -->

## Purpose
…
```

## Step 1: write, read and delete a guide (M)

- `lib/repo-guide.mjs` (new, pure): `parseGuide(md)` → text, commit, date, replacements; `renderGuide()`; `namedPaths(md)`; `parseAnswer(text)` →
  `{ right: true }`, `{ guide, wrong }`, or null when a heading is missing.
- `lib/prompts.mjs`: `guidePrompt(repo, { current, reasons, shorter })`.
- `lib/services/repo-guides.mjs` (new): `view`, `draft`, `start`, `stop`, `save`, `remove`. The repo comes from `repoList()` by folder name, never as a path from
  the page. `draft` creates nothing; `start` creates or moves the worktree. `save` and `remove` compare the file with what the dialog showed and
  answer 409 when it changed.
- `standup` is the only run kind without a ticket today, and the name is checked in several places. Add `ownKind(kind)` next to `writes()` in
  `public/shell/run-kind.js` and use it in `headless.mjs` (`budget`, `draft`, `finish`) and `dialogs/runs.js` (path, budget text, stop).
  Add kind `guide` to `run-subjects.mjs` and to `READ`. Run key: `guide-<folder>`.
- `lib/services/jobs.mjs`: such a run links to `#/sprint/repos/<folder>`.
- `public/shell/features.js`: the switch, and "Claude model for repo guides". `server.mjs`: wire the service and the model.
- Routes in `lib/routes/repos.mjs`, all with `feature: 'repoguides'`: `GET`/`POST /api/repos/guide`, `POST /api/repos/guide/delete`, `GET`/`POST /api/repos/guide/run`,
  `POST /api/repos/guide/run/stop`. Writes are audited ("Saved the guide of api").
- `public/ws/sprint/pages.js`: a button per row, **Write guide** or **Guide**, which opens the text rendered with the existing `md()` (it already
  makes agent text safe and hides comments). The run, save and delete dialogs go into `dialogs/repos.js`.
- Demo: the fake agents answer the guide prompt; one demo repo starts with a guide.

## Step 2: notice and suggest (M)

- `lib/git.mjs`: `pathsAt(path, commit)` (files of a commit, null when it is unknown) and `changedBetween(path, from, to)`.
- `lib/repo-guide.mjs`: `outdated({ named, before, now, changed })` → the reasons of decision 7 (pure), and `keepsChanging(replacements, today)`.
- `repo-guides.mjs`: `due()` checks every guide and keeps the result as in decision 7. It reads only local Git, so it needs no scheduler job.
- `GET /api/repos/guides/due`; `summary()` in `lib/ws/sprint/routes.mjs` turns it into Today items, as it does for `/api/measures/due`. A failed check
  must not empty Today. The Repositories page shows a chip on the row.
- The run dialog shows the reasons, and for a guide that keeps changing the two choices of decision 10. The save dialog handles "still right".
- Demo: one guide that is maybe out of date, one that was replaced twice.

## Step 3: tell planning sessions (S)

- `exploreStep()` gets the guides without a reason and adds the sentence of decision 11. No such guide, no change to the prompt.

## Tests

- `test/repo-guide.test.mjs`: parse and render round trip, `-->` in a "what was wrong" line included; each reason alone; exactly half of the files is not a reason; dot and test
  folders do not count; a backticked word that is not a path is ignored; two replacements within 90 days and two further apart; "still right", a new guide, and an unreadable answer.
- `test/headless.test.mjs`: a guide run counts against no ticket, and an answer HQ cannot read fails the run.
- `test/server.test.mjs`: switch off → 409; unknown folder and `..` → 400; the run reads the base commit while the clone is dirty and on another branch, and
  leaves that clone as it was; save after an outside edit → 409; a removed folder on the base branch puts the guide on Today, "still right" takes it off;
  a commit that is gone.
- Prompt test: no guide, or one that is maybe out of date → the planning prompt is the same as today.
- `test/boundaries.test.mjs`: `lib/repo-guide.mjs` in `PURE`. Update `CLAUDE.md` (layout, pure list) and `docs/guide.md`; retake the Repositories screenshot.

## Risks

- **A change no check sees.** Git sees folders and files, not meaning: a new rule in an old file can make a sentence wrong. "Mostly rewritten" and
  the date on the guide help only partly.
- **Wrong text that reads well.** HQ can check paths, not claims. You read it before saving.
- **Too many suggestions** in a young repo such as this one. Decision 10 ends that: after two replacements HQ suggests a shorter guide or none.
- **Text from the repo steers the agent.** The run can only read, but the guide later reaches planning sessions as facts, not instructions.
- **Secrets in the text.** The answer goes through `redact()`, which knows only HQ's own tokens; the prompt forbids copying config values.
- **Disk space**: one more checkout per repo with a guide.

## Not in this plan

Starting a replacement automatically, publishing to Confluence, diagrams, a page tree, search over guides, an MCP tool (sessions in the HQ folder can
read the file), and questions about the codebase (row 12 of the research).
