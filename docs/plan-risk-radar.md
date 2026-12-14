# Plan: Risk radar, why a ticket is stuck and what unblocks it

Status: done (2026-12), Steps 1 and 2. Issue [#44](https://github.com/voidbringer01/sprint-orchestration/issues/44), size M. Starts from `main` after `05ea40f` (`factsOf` takes the local build). Each step ends with `npm test` green and is useful without the next one.

When it is done, the board has a **Stuck** filter. It shows only tickets that have a reason to be stuck, the longest wait first. Each reason says since when and links to the ticket tab that has the button that unblocks it. Nothing new is fetched: the radar uses what the board already loads, plus one read of the event log.

## Decisions

### The open questions

1. **Fixed limits in code, counted in working days.** `lib/risk.mjs` exports `RISK_LIMITS = { review: 2, idle: 3, sprintEnd: 2 }`. Settings come later, and only if these limits turn out wrong. Days are Mon–Fri. Calendar days would flag every PR opened on a Friday as stuck on Monday. Holidays do not count. `shortcut: weekends only, no holidays; add a holiday list if Mondays after a holiday flag false alarms.`
2. **"Since" is the time HQ knows, or nothing.** When HQ has a time (a PR's `created`, the last commit, a session's `lastAt`, an event in the log), the reason shows "4 d". When it has none, the reason shows no time. HQ cannot say "at least N days" honestly: it logs events only while it runs, so a gap in the log does not mean that nothing changed. Tickets sort by their oldest known `since`. Tickets with no known time come after them.

### What the issue does not say

3. **The facts come from `factsOf`, with two more fields.** The repo row gets `lastCommit` (`r.state.lastCommit?.date ?? null`). The PR gets `created` (`p.created ?? null`; Bitbucket and the demo mock already send it). #27 (flow metrics) needs the same fields, so both features use `factsOf`. Nobody needs a second facts shape.
4. **One read of the event log per board.** `events.read({ since: sprint.start, kinds: RISK_KINDS, limit: 2000 })`, grouped by key. It does not read the log once per ticket. Kinds: `ticket.status`, `hq.ticket.status`, `hq.tracker.transition`, `ci.failed`, `pr.changes`.
5. **The next action is a link to a ticket tab**, `{ label, tab }`. The buttons that unblock a ticket (fix the build, fix the PR comments, answer questions) are already on the workflow card of the ticket page. Starting a session from the board would mean a second copy of the session dialog wiring.
6. **The radar does not change Today.** It lives on the board. Today stays the list of what waits for you.
7. **Done tickets have no reasons.**

## The rules

`lib/risk.mjs`, pure. It is added to `PURE` in `test/boundaries.test.mjs` and to the pure modules list in `CLAUDE.md`.

```js
export const RISK_LIMITS = { review: 2, idle: 3, sprintEnd: 2 };
export const RISK_KINDS = [...];
export function workdays(from, to) { … }               // whole Mon–Fri days between two times
export function risksOf(facts, { now, events = [], sessionsLastAt = null, sprintEnd = null, limits = RISK_LIMITS }) → [{ reason, text, since, next }]
```

`events` is the list for this ticket, newest first. A rule takes the newest matching event (for its repo, where the event has one) as `since`.

| reason | when | since | next |
|---|---|---|---|
| `blocked` | `status === 'blocked'` | newest status event | Questions when any are open, else Plan |
| `ci` | a repo's CI is `FAILED`/`STOPPED` | newest `ci.failed` for that repo | Repos, "Fix the build" |
| `changes` | an open PR has changes requested | newest `pr.changes` for that repo | Repos, "Answer the review" |
| `review` | an open PR has 0 approvals, 0 changes, 0 comments, and `workdays(created, now) >= review` | `pr.created` | Repos, "Ask for a review" |
| `question` | `openQuestions > 0` | none | Questions |
| `idle` | status `in progress`, and the newest of the repos' `lastCommit` and `sessionsLastAt` is `idle` or more working days old (or there is none) | that newest time | Plan, "Continue the work" |
| `sprintEnd` | `sprintEnd` is set, `workdays(now, sprintEnd) <= sprintEnd`, and no repo has an open or merged PR | none | Repos, "Open the PRs" |

There is one row per repo for `ci`, `changes` and `review`, and the text names the repo.

## Steps

### Step 1: the reasons on the server (S)

- `lib/risk.mjs` as above.
- `lib/workflow.mjs` `factsOf`: add `lastCommit` to the repo row and `created` to the PR. Nothing else changes.
- `server.mjs` sprint loader: read both dates from the title, `const [start, end] = board.title.match(/\d{4}-\d{2}-\d{2}/g) ?? []`, and return `end`. The fixture title is `… — 2026-11-30 → 2026-12-14`.
- `lib/services/ticket.mjs` `boardView`: read the log once (decision 4). Per ticket, compute `factsOf(t, repos, remotes, ciState, lastBuild(ss))` from the `remotes` it already has, and add `risks: risksOf(facts, { now: new Date(), events: byKey.get(t.key), sessionsLastAt: ss[0]?.lastAt, sprintEnd: sprint.end })`. `ticketView` does not change.
- `CLAUDE.md`: add `risk.mjs` to the layout with one line: why a ticket is stuck → reasons, since, next (pure).
- Tests:
  - `test/risk.test.mjs`: each rule on and off. Limits checked on both sides of the edge (1 vs 2 working days). `workdays` from a Friday to a Monday is 1. `since` comes from the newest matching event, for the right repo. A done ticket has no reasons. With no events, `since` is null.
  - `test/workflow.test.mjs`: `factsOf` carries `lastCommit` and `created`.
  - `test/services.test.mjs`: `boardView` with a fake `events.read` returns `risks`, and calls `read` once for the whole board.
  - `test/server.test.mjs`: `/api/sprint` on the fixture. `DEMO-4061` ("planned — blocked on collector info (Q1)") has `question` when its plan has an open question. Set one fixture ticket to `blocked` through `POST /api/ticket/status`: the next `/api/sprint` gives it `blocked`, with `since` from the `hq.ticket.status` event.

### Step 2: the Stuck view on the board (S)

- `public/ws/sprint/board.js`:
  - `STATUS_FILTERS` gets `stuck: 'Stuck'`, shown when its count is above 0 (like the other filters).
  - `rows()`: under `stuck`, keep only tickets with `risks.length`, sorted by the oldest `since` of their reasons (none last; worked out on the page, which cannot import `lib/risk.mjs`).
  - Under `stuck` only, each row shows its reasons as chips, `text · 4d` when `since` is known, and one link per ticket tab (`<a class="k-btn sm" href="${tHref(key, next.tab)}">`, the label of the first reason for that tab). The other filters stay as they were: their columns already show CI, PRs and questions.
  - A KPI `n tickets stuck` that switches to the filter.
- A reason's text never repeats its age ("PR not reviewed yet", "No commit or session lately"); the page adds it.
- `docs/guide.md`: one paragraph on the Stuck filter, its rules, and why some reasons have no time.
- Demo: notification-service PR #41 (DEMO-4094) opens 4 days before the demo starts, not 29 hours, so it waits for a review on any weekday. On the demo, Stuck lists DEMO-4094 (CI, changes, review · 4d) first, then three tickets with open questions. There were no writes and no unanswered calls.

## Risks

- The board reads the event log on every render. The month files are small. Reading only from the sprint start keeps the read to one or two files.
- `since` is missing for facts older than the time HQ started watching. That is shown honestly, and those tickets sort last. A ticket that has been blocked for weeks can rank below one that has waited for a review for two days.
- Only the first PR of a repo is looked at, like everywhere else on the board.

## Not in this plan

- Settings for the limits, holidays, a health score, dependencies between tickets (the tracker port does not read issue links), session buttons on the board, Stuck on Today.
