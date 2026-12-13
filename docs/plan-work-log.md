# Plan: work log suggestions from sessions and commits

Status: both steps are in the code (2026-12), tried on the demo workspace but not on a real Jira or a real day yet. Issue [#8](https://github.com/voidbringer01/sprint-orchestration/issues/8). Starts from `main`
after #34. Each step is its own pull request and ends with `npm test` green.

When it is done, **Log work** on Today opens a dialog with one row per ticket you worked on that day: the time, taken from
your Claude sessions and commits, and a comment made of the commit subjects. You correct the rows, confirm once, and HQ
adds them to the tracker.

```
Log work                                             Day [2026-12-11]
[x] DEMO-101  Export invoices     09:10–12:40   [2.5 ] h   - Add the CSV writer
[x] DEMO-104  Fix the login loop  11:00–16:20   [1.75] h   - Keep the session cookie
[ ] DEMO-99   Update the hub      14:00–15:05   [0.5 ] h   0.5 h already logged
Not suggested: DEMO-77 (1.25 h, not on this board), DEMO-98 (6 min)
Total 4.25 h                                        [Cancel] [Log 2 entries]
```

## Decisions

### The open question: does session time count as work time?

Measured on 400 real transcripts. Total time compared with "gaps over 10 minutes cut, parallel sessions counted once":

| Rule | Total |
|---|---|
| First to last line of each session | 20.4 × |
| Gaps over 10 minutes cut, parallel sessions each counted in full | 1.21 × |
| Gaps over 5 / 10 / 15 / 30 minutes cut, parallel sessions counted once | 0.85 / 1 / 1.10 / 1.30 × |
| 10 minutes, and at most 30 minutes after your last prompt | 0.82 × |

1. **A minute counts when the session was active and you were around.** Active: the transcript has a line, or lies in a
   gap of at most 10 minutes. Around: your last prompt in that session is at most 30 minutes old; the summary that a
   compacted conversation starts with is not a prompt. `startedAt` and `lastAt`
   are useless here (20 times too much), and without the second rule a run that Claude does alone overnight becomes your
   work. Both numbers are constants in `lib/worklog.mjs`, not settings: the result is a suggestion that you edit.
2. **A minute is never counted twice.** When sessions of two tickets run at the same time, or one session belongs to two
   tickets, each ticket gets half of the minute. The issue only says "overlaps are merged"; that is right within a ticket,
   but across tickets it would log two hours for one.
3. **A commit counts for the 30 minutes before it.** This covers work without Claude. Minutes that a session of the same
   ticket already has are not added again. A commit on two tickets' branches (one cut from the other) counts for the
   ticket whose branch has the fewest commits over the base.
4. **Rounding:** each ticket's total to the nearest 15 minutes. What rounds to 0 is named under the rows, not suggested.

### What the issue does not say

5. **`addWorklog` does not exist yet, so this plan adds it.** It is the only part of #5 that is needed. The rest of #5 stays
   open.
6. **HQ reads what you have already logged.** Otherwise opening the dialog twice, or logging something in the tracker
   yourself, doubles the day. A ticket with entries of yours on that day starts unticked, shows the logged time and
   suggests only the rest, starting after the logged part. When the entries cannot be read, the row is unticked too and
   shows the tracker's error.
7. **One confirm, but one request per row.** The tracker has no "all or nothing". The page posts row by row and locks each
   row that is done. After an error the dialog stays open, names the ticket, and "Log" sends only what is left. Cancel
   stops before the next row.
8. **Sending a row again is safe.** The page sends the logged time it showed. Before it writes, HQ adds up your entries
   again. The same sum: it posts. More by exactly this row, with an entry of its start and length: the row is already
   there (a timeout after the tracker had saved it, or a second tab), and it is not posted again. Anything else: 409,
   open the dialog again. The start and length alone are not enough: an entry you made yourself can match them.
9. **Only your commits, by author date.** The branch may have commits of others, and a rebase gives old commits today's
   commit date. So `--author=<email from git config>`, `--no-mailmap` (a `.mailmap` rewrites the address it matches), and a
   filter on the author date. `commitsSince`, which the standup
   uses, does neither, so this uses `logEntries`.
10. **Commits of a branch merged on the same day still count.** `--not <base>` finds nothing after a merge. For the stage
    `merged`, HQ excludes the first parent of the merge commit instead.
11. **Only tickets on the board can be logged,** as for every other write to the tracker. Time on other tickets is named
    under the rows, so it does not get lost.
12. **Without commits the comment is empty.** A session title is not meant for the tracker, and it can say things you would
    not post there. Past 2,000 characters the last subjects become "… and N more".
13. **The day picks the sprint.** Today has no sprint picker, and the newest sprint folder is the next one as soon as it is
    planned. So the dialog uses the newest sprint that had started on that day.

## Checked

| Question | Result |
|---|---|
| Are transcript lines in time order? | No, 18,695 lines were older than one before them. So minutes are collected in a set, not as windows that grow. |
| `git log --author='<ada@example.com>' --fixed-strings` | finds only this address, not `notada@example.com` |
| Commits after a merge, `--not base` | none |
| Commits after a merge, `--not <merge>^1` | exactly the branch's own commits, also when the base had been merged into the branch before |
| `--first-parent` instead | wrong: also lists your own older commits on the base |

Jira (from its published API description, not tried on a real Jira):

| Use | Request |
|---|---|
| my entries of a day | `GET /rest/api/2/issue/{key}/worklog?startedAfter=<ms>&startedBefore=<ms>` |
| add | `POST /rest/api/2/issue/{key}/worklog` with `started`, `timeSpentSeconds`, `comment` |

- The adapter filters by author and time itself as well: the answer has everybody's entries, and Data Center may ignore
  the two parameters.
- `started` is sent as `2026-12-11T09:10:00.000+0000`, the form Jira itself answers with.
- Defaults of the request stay: the remaining estimate goes down by the logged time and watchers get an email, as when you
  log work in Jira. The dialog says both.
- With time tracking turned off, Jira answers 404. It also needs the "Work on issues" permission.

## Steps

### Step 1: work logs in the tracker port (S) ✅

- `lib/tracker/index.mjs`: two optional methods, described at the top next to `mentions`. An adapter that has them sets
  `capabilities.worklog: true`.

  ```js
  worklogs(key, from, to)                        // my entries started in [from, to), ISO times → [{ id, started, seconds }]
  addWorklog(key, { started, seconds, comment }) // started: ISO time; comment: Markdown, may be empty
  ```
- `jira.mjs`: both. "Mine" is the `accountId` or `name` of `myself()`, as in `recentMentions`. `worklogs` is not cached,
  because decision 8 depends on it. The comment goes through `markdownToWiki`.
- Tests: `tracker.contract.mjs` checks both when the capability is on. `tracker.test.mjs`: entries of someone else and of
  the day before are left out, the exact body of the POST, and the 404 without time tracking.
- `docs/adding-an-adapter.md` (optional methods) and the port table in `docs/architecture.md`.

### Step 2: the suggestion and the dialog (M, after 1) ✅

- `lib/sessions.mjs`: `feed` collects two sets per session, `minutes` (every line with a timestamp) and `prompts` (where it
  sets `lastPrompt` today), as whole minutes since 1970. They grow with the transcript like the rest of the parse.
- `lib/worklog.mjs`, pure, and in the `PURE` list of `boundaries.test.mjs`:
  - `workedMinutes({ minutes, prompts })`: decision 1.
  - `suggestWorklog({ from, to, sessions: [{ keys, minutes, prompts }], commits: [{ key, at, subject }], logged })` →
    `{ rows: [{ key, from, to, seconds, summary, logged }], small: [{ key, seconds, logged }] }`, sorted by start. `logged` is
    seconds per key.
- `lib/git.mjs`: `myCommits(path, state, from, to)` → `[{ date, subject }]`, decisions 9 and 10. `[]` when git has no
  `user.email`.
- `lib/services/worklog.mjs`: `createWorklog({ hq, sessionsSince, ticketRepos, tracker, trackerName, trackerConfigured, httpError })`:
  - `draft(sprint, day)`: the day in local time, sessions through `listSessions` and `sessionKeys`, commits of the board's
    tickets, then `worklogs` for the rows only. `sessionsSince` waits for `warmSessions` first; during HQ's first seconds
    `listSessions` leaves out what is not read yet, and the day would look too short.
  - `log(t, { started, seconds, comment })`: decision 8, then `addWorklog`. 400 unless `started` is a date that is not in
    the future, `seconds` is a whole number from 60 to 86,400 and the comment has at most 2,000 characters.
- `lib/routes/tracker.mjs`:
  - `GET /api/tracker/worklog?day=YYYY-MM-DD`, scope `sprint` → `{ n, configured, supported, name, day, rows, small, offBoard }`.
    `configured: false` or `supported: false` come back before any git or transcript work.
  - `POST /api/tracker/worklog`, scope `ticket`, with `audit` ("Logged 2.5 h in Jira for 2026-12-11"). That puts it on the
    ticket's timeline and under "Last 24 hours" without more code.
- `public/ws/today/worklog.js`: the dialog, on `ctx.confirm`. Hours are `<input type="number" step="0.25" min="0.25" max="24">`,
  the comment is a textarea, the day an `<input type="date">` up to today that loads the rows again. `index.js` gets the
  button "Log work", hidden when the Sprint workspace is off. Not set up → the dialog says where to set it up; nothing
  found → it says so.
- Around it: `server.mjs`, the layout in `CLAUDE.md`, the Today section in `README.md`.
- Tests:
  - `worklog.test.mjs`: a 10 and an 11 minute gap, a prompt 30 minutes old, a session without prompts, two tickets at the
    same time, one session with two tickets, a commit with and without a session, midnight, rounding, the rest after
    logged time, more logged than worked.
  - `sessions.test.mjs`: lines out of order; `sessions-incremental.test.mjs`: the sets after a transcript grew.
  - `git.test.mjs`: another author, a rebased commit, a merged branch.
  - `services.test.mjs` with a fake tracker: the draft, a row sent twice ends as one entry, wrong input. `server.test.mjs`: a
    ticket that is not on the board, tracker off.

## To check on a real day

- Compare three days of suggestions with what you would have logged. If they are regularly off in one direction, change
  the two constants of decision 1 before the step is called done.
- One entry on a real Jira: the start time in your time zone, and the remaining estimate.

## Risks

- **Too little time.** Meetings, reviews in the browser and reading code leave no trace here. The dialog says that it
  counts sessions and commits only.
- **Sessions without a ticket are missing.** A session counts through its title, first prompt, branch, folder or edited
  files. A planning session that only mentions tickets belongs to none, as on the board.
- **Squash merge and deleted branch.** The branch's commits are gone, so only its sessions count.
- **The comment is public to everyone who can see the ticket.** Commit subjects are shown in the dialog before they are sent.

## Not in this plan

- Comments written by Claude, and Tempo or other time-tracking plugins (both from the issue).
- Editing or deleting entries, or logging on tickets that are not on the board.
- A reminder at the end of the day, or a weekly view.
- Calendar meetings as rows; that needs #17.
