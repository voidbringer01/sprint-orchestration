# Plan: Agents page, every Claude session at a glance

Status: steps 1 and 2 done (2026-12), on top of #10 and #15 merged into the branch. Issue [#9](https://github.com/voidbringer01/sprint-orchestration/issues/9) (M). Built on #10 (hooks bridge, PR #53) and #15 (usage per ticket, PR #55). Each step ends with `npm test` green and is useful without the next one.

When it is done, **Sprint → Agents** shows one card per live Claude session on a sprint ticket. The session waiting for you is at the top. Each card has its ticket, branch, pull request and CI state, the last local build, tokens today, the last reply, and the buttons **Resume**, **Copy command** and **Open ticket**. The page repaints on the same server events as the board. It changes nothing by itself; Resume goes through the dialog that already exists.

## Decisions

### The open question

1. **Only sessions tied to a ticket on this sprint's board, and that ticket is not done.** Other sessions are not cards. A footer line counts the ones among them that need you and links to the Sessions page.
   - Every part of a card except the reply comes from the ticket: pull request, CI, the ticket link. A session with no ticket would be an empty card.
   - "Every session under the sprint's repos" would need new matching from session folder to repo. Today the link is `sessionKeys` in `lib/sessions.mjs`. Planning sessions in the HQ folder would also fill the page.
   - The Sessions page already lists every session with filters. The Agents page is the short list.
   - Done tickets drop out, like on the board.

### What the issue does not say

2. **No new route: two existing GETs in parallel.**
   - `/api/sessions` (`allSessions`) gives per session: `state`, `pendingTool`, `keys[{key, onBoard, done}]`, `gitBranch`, `cwd`, `lastBuild`, `lastText`, `lastPrompt`, `lastAt` and `usage` by day.
   - `/api/sprint` (`boardView`) gives per ticket: `title` and `repos[{prs, ci, review}]` from the cached remote state.
   - Joined on the ticket key in the page: 2 requests for any number of sessions.
3. **"Live" = `state !== 'idle'` or tokens today > 0.**
4. **Order: waiting, then approval, then working, then idle.** Waiting and approval: oldest `lastAt` first; others newest first. Sort runs in the page.
5. **PR state and CI are per ticket, not per session.** The card shows `remoteChips(t.repos)` from `render.js` and `buildChip(s.lastBuild)`.
6. **Tokens today** = `usageOf(s.usage, today)` with `today = new Date().toLocaleDateString('sv-SE')`, same day key as `addUsage`. `usageOf` moves from `pages.js` to `core.js` (export), rendered with `tokChip`.
7. **Actions:**
   - **Resume** uses existing `data-act="resume-any"` (`resumeAnyDialog` → `POST /api/sessions/resume`), hidden while working. The page sets `state.sessions`, which `live.js` reads for that action.
   - **Copy command** copies `cd "<cwd>"; claude --resume <id>` through `data-copy`, like the Sessions page.
   - **Open ticket** links to `tHref(key, 'sessions')`.
   - **Focus terminal is not in v1** (`openTerminal` always opens `wt -w new`; nothing knows which window holds a session).
8. **Refresh:** in `live.js` `liveUpdate`, repaint on SSE refresh kinds `sessions`, `git`, `remote`, deferred via existing `busy()` / `livePending`. **#10 hook-in point, as done:** #10 pushes no kind of its own; a hook event calls `changed('sessions', 0)`, which sends the existing `sessions` kind at once, so the `v.name === 'agents'` line (`sessions`, `git`, `remote`) needs nothing more. `sessionChip` already says "needs approval: <tool>" when the session is `live`. A new state value only needs an entry in `RANK`; unknown states sort last.
9. **#15 cost hook-in point, as done:** #15 computes cost on the server: every per-day bucket in `usage` carries `usd` (API list prices), so `allSessions` needed no change. `usageOf` (now in `core.js`) also sums `usd`, and the card's token chip reads "182k tokens · ≈ $1.23 today", the same "≈ $X.XX" format as #15's `usageChip`.
10. **Menu, rail, board:** "Agents" first in the Sprint menu's Claude items behind the `claude` feature switch. No count badge. The rail's Claude icon (`public/shell/shell.js` `BOTTOM`) and the board's "sessions waiting for you" KPI (`board.js` `kpis`) point to `#/sprint/agents`.
11. **Claude off or no sprint:** `/api/sessions` → `[]`, `/api/sprint` → `{ noSprint }`; page shows the empty card, menu entry hidden.

## Page layout

```
Agents                                    3 need you · 2 working
┌──────────────────────────────────────────────────────────────┐
│ [waiting for you] for 14 min   DEMO-4122  Export orders as CSV│
│ [branch feature/DEMO-4122-csv] [1 PR open] [Jenkins: 1 failed]│
│ [local build failed 20 min ago] [182k tokens today]            │
│ "Tests fail in OrderExportTest, see above. Shall I …"         │
│ [Resume] [Copy command] [Open ticket]   also: DEMO-4118        │
└──────────────────────────────────────────────────────────────┘
2 other sessions need you (not on this sprint's board) — Sessions page
```

- Card head: `sessionChip(s)`, then "for <dur>" when it needs you. Ticket from the first `onBoard && !done` key, linked with the board title; `sessionTitle(s)` muted below.
- Last reply: `<div class="quote sq">` with `esc(s.lastText ?? s.lastPrompt ?? '')`.
- Other keys: small muted links "also: …".

## Steps

### Step 1: the Agents page (M)

- `public/ws/sprint/core.js`: export `usageOf` (moved from `pages.js`).
- `public/ws/sprint/agents.js`, new:
  - Pure `agentCards(sessions, tickets, day)` → `{ cards: [{ s, t, key, other, today }], others }`, with `RANK = { waiting: 0, approval: 1, working: 2, idle: 3 }`.
  - `agentsPage = page('agents', async el => …)`: `Promise.all([get('/api/sessions'), get('/api/sprint')])`, `state.sessions = sessions`, render with existing kit helpers; `emptyCard('No Claude session on a sprint ticket is running or waiting.')` when none.
- `public/ws/sprint/index.js`: register page + title, menu entry before Sessions.
- `public/ws/sprint/live.js`: add the agents line to `liveUpdate`.
- `public/shell/shell.js` and `public/ws/sprint/board.js`: links to `#/sprint/agents`.
- `public/ws/sprint/sprint.css`: card grid only.
- `README.md`: add **Agents** to the page list.
- Tests: `test/shell.test.mjs` for `agentCards` (order, live filter, done/not-on-board → others, ticket from first live key, today's usage only); `test/server.test.mjs` extend the sessions test to assert `usage[<today>]` and `/api/sprint` tickets have `repos[].prs` / `repos[].ci`.

### Step 2: cost today (XS, after #15)

- One line in the card's token row with #15's estimate (decision 9). Test it.

## Not in this plan

- Focus terminal, starting/stopping sessions from HQ, cards for sessions not on a sprint ticket, a menu count badge.
