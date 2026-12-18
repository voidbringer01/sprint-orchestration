# One Sessions page with Live and History

Plan for [#85](https://github.com/voidbringer01/sprint-orchestration/issues/85). Shipped inside the Agents workspace (#113): its menu entries **Live agents** and **All sessions** are the Live and History views, so the page has no tabs of its own.

## What changes for the user

Open **Sessions** from the Sprint menu, the rail, Today or the board's waiting count. The page opens on **Live**. Two links beneath the heading switch views and mark the current view with `aria-current="page"`. Both views share the same navigation entry.

| View | Question | What appears |
| --- | --- | --- |
| Live | What needs me now? | Cards for sessions waiting for input, awaiting approval or working on open board tickets. Show counts for attention and work in progress. |
| History | Where is that conversation? | The existing searchable table for the sprint or Kanban time window, including active sessions. Keep the agent, state, scope and Hide done filters. |

Live keeps the current priority order, ticket links, branch, PR and build indicators, today's usage, last reply and available resume and copy actions. A session linked to multiple open tickets gets one card. Idle and closed sessions move to History even if they used tokens today. This changes the current Agents rule so Live can be empty when work has stopped.

If sessions outside open board tickets need attention, show a count and a **Review in History** link even when Live is empty. Open History with Needs you, all scopes, all agents, done tickets visible and no search text. An empty Live view also offers **Browse history**.

## Navigation and compatibility

| Hash | Destination |
| --- | --- |
| `#/agents` | Live |
| `#/agents/sessions` | History with the user's filters |
| `#/agents/sessions/view/needs` | History with the attention filters for this visit |
| `#/agents/sessions/<text>` | History filtered by the decoded search text or session ID across all agents and tickets |
| `#/sprint/agents`, `#/sprint/sessions/…` | Redirect to the `#/agents` pages, replacing the old history entry |

Global search already uses a single segment after `sessions`. Use two segments for view routes so IDs such as `history` or `view` still work. Keep normal History filters while switching views. Apply link overrides once per visit so refreshes preserve edits and leaving restores the prior filters. Keep ticket-level Sessions tabs and notification links unchanged.

## Implementation sequence

1. Add routing and card-selection tests in `test/shell.test.mjs`. Cover the old Agents bookmark, search IDs, view links and the change to idle and closed cards. Keep existing usage and ordering checks.
2. Give `public/ws/sprint/sessions.js` ownership of the page, view selection and shared heading. Move the table from `pages.js` and reuse the card renderer and selection helpers in `agents.js`. Remove the separate Agents page registration. Fetch `/api/sessions` once per render and keep `state.sessions` available to resume actions. Fetch `/api/sprint` in parallel only for Live.
3. Update the Sprint registry, shell rail, legacy routing and board waiting link. Preserve the checkout's agent feature switches and workspace restrictions. Check Today and global search against the routes above. No new API, storage or dependencies.
4. Update the guide, README references and `scripts/demo/shoot.mjs` to show both views. Refresh affected screenshots using the demo.

## Verification before merge

- Run `node --test test/shell.test.mjs test/server.test.mjs`, then `npm test`.
- In the demo, verify one Sessions entry per navigation surface, keyboard switching, browser Back and Forward, reload and old bookmarks. Check narrow and wide layouts.
- Verify a waiting session becomes working, then idle, without losing its History entry. Check empty Live, off-board attention, done tickets and a session linked to two tickets.
- Open a global search result with a conflicting agent filter already selected. Verify the session appears, filters survive a soft refresh and resume targets the same session. Check the ticket's Sessions tab independently.
