# Plan: Claude usage per ticket, with an optional budget warning

Status: Step 1 done (2026-12), Step 2 in progress. Issue [#15](https://github.com/voidbringer01/sprint-orchestration/issues/15), size S. Starts from `origin/main` (after #34). Each step ends with `npm test` green and is useful without the next one.

When it is done, each ticket shows on its page and on the board how many tokens its Claude sessions used this sprint, and about what that costs at API list prices, background runs included. With a budget set in Settings, the ticket turns amber at 80% and red when over, and the Start Claude session dialog says so. Nothing is blocked.

## Decisions

### The open question

1. **Tokens and an estimated cost, from a price table in code, not in settings.** Tokens alone say little (most are cheap cache reads); a budget only makes sense in money. A settings table would be a 15-number form nobody maintains. The table lives in one pure file, `lib/prices.mjs`, with `PRICES_AS_OF`. Every dollar amount says "≈" and "at API list prices", like headless runs.
2. **Cost is worked out per message while the transcript is read.** `feed()` prices each assistant message with `message.model` and adds `usd` to the day's bucket: `{ day: { input, output, cacheWrite, cacheRead, usd } }`. Existing callers keep working.
   - No model → $0 (fixtures, `<synthetic>`).
   - Unknown model → newest Opus row. `shortcut: guess for a model newer than the table, update PRICES when one ships.`
   - Matching: `model.includes(prefix)`, longest prefix first (dated ids and `us.anthropic.` ids match).
   - Cache writes at 1.25× input. `shortcut: 1-hour cache writes cost 2×, split by usage.cache_creation if the estimate is visibly low.`
3. **Budget: `claude.ticketUsd` in the "Claude sessions" feature**, next to `runUsd` / `dayUsd`. Empty/0 = none. `near` at ≥ 80%, `over` above 100%. The server computes `level`.

### What the issue does not say

4. **Headless runs count toward the ticket** with their exact `costUsd` from `workspace/runs/<id>.json`; a running run (no cost yet) adds nothing. Runs add dollars only. Tooltip shows the runs' share.
5. **"Per ticket" means this sprint.** Sessions already count from `sprintDay(sprint)`; runs filtered with `Date.parse(r.startedAt) >= sprintSince(sprint)`.
6. **A session linked to two tickets counts for both** (same rule as the Usage page).
7. **Plain helpers for #9:** per session `usageTotal(sumUsage([s.usage], day)).usd`; per ticket `ticketUsage(sessions, runs, budgetUsd)` in `lib/services/sessions.mjs`.
8. **#10 shares `lib/sessions.mjs`.** Touch only the import, the usage block in `feed()`, `addUsage`, `usageTotal` — not `turn` / `sessionState`.

## The price table

`lib/prices.mjs`, pure (no imports), added to `PURE` in `test/boundaries.test.mjs`:

```js
export const PRICES_AS_OF = '2026-11';
// $ per million tokens: [match, input, output, cacheRead]; cache writes are 1.25 × input. Longest match first.
export const PRICES = [ ... ];
export function usdOf(model, { input = 0, output = 0, cacheWrite = 0, cacheRead = 0 }) { … }
```

The planner proposed rows for fable-5-2, fable-5, opus-5-5, opus-5, opus-4-5..4-8, opus-4, sonnet-5-5, sonnet-5, sonnet-4, haiku-5-5, haiku-4. **Its figures were partly assumed. Do not invent prices: look them up with the claude-api skill (or the official pricing page) and use those; mark any row you could not confirm in the commit body.**

## Steps

### Step 1: the cost and the budget on the server (S)

- `lib/prices.mjs` as above.
- `lib/sessions.mjs`: `feed()` passes `usd: usdOf(o.message.model, tokens)` to `addUsage`; `addUsage`: `if (u.usd) d.usd = (d.usd ?? 0) + u.usd;`; `usageTotal` also returns `usd: t.usd ?? 0` (`total` stays tokens only).
- `lib/services/sessions.mjs`: `export function ticketUsage(sessions, runs = [], budgetUsd = 0)` → `{ input, output, cacheWrite, cacheRead, total, usd, runsUsd, budgetUsd, level: null | 'near' | 'over' }`.
- `lib/services/ticket.mjs`: `createTicketViews` gets `runsOf = () => []` and `ticketBudget = () => 0` (defaults keep `test/services.test.mjs` as is). New `usageOf(t, sprint)`; `boardView` adds `usage` per ticket reusing its `ss`; `ticketView` adds `usage`; return `usageOf`.
- `server.mjs`: pass `runsOf: key => headless.list(key)` (closure, headless created later) and `ticketBudget` reading `loadSettings().workspaces.claude?.ticketUsd` (number > 0 else 0); add `ticketUsageOf` to `app`.
- `lib/routes/sessions.mjs`: `GET /api/session` also returns `usage: ticketUsageOf(t, sprint)`.
- `public/shell/features.js`: claude field `{ path: 'claude.ticketUsd', type: 'number', label: 'Budget per ticket ($)', placeholder: 'none', help: 'The ticket turns amber at 80 % and red above it; sessions still start. Estimated from tokens at API list prices, background runs included.' }`.
- `CLAUDE.md`: add `prices.mjs` to the layout and to the pure modules list.
- Tests:
  - `test/sessions.test.mjs` new "token usage: ≈ $ per message by its model": price of 1e6 input on a known row; dated and `us.anthropic.` ids match; older opus-4 row not confused with opus-4-5; unknown id priced like the fallback row; no model is 0; two messages with different models on one day sum; `usageTotal(...).usd` matches. Existing expected object at ~line 89 gains `usd: 0`.
  - `test/services.test.mjs` new "ticket usage: sessions plus finished runs; budget levels": sums, running run adds nothing, budget 0 → null, `near` at exactly 80%, `null` at 79%, `over` above 100%; through `createTicketViews` `boardView`/`ticketView` carry `usage` and a run before `sprintSince` is left out.
  - `test/server.test.mjs` "usage per ticket and session …": give the `s3` line a model, compare `usd` with a tolerance; POST settings `ticketUsd` small → `level === 'over'` on `/api/ticket`, `/api/sprint` board ticket, `/api/session`; a bit larger → `near`; `null` → `null`.

### Step 2: on the page (S)

- `public/ws/sprint/core.js`: `usageChip(u)` next to `tokChip`: nothing when no tokens and no usd; text `${fmtTok(u.total)} tokens · ≈ $${u.usd.toFixed(2)}` (+ ` of $${budget}`); tone `danger` for over, `attn` for near; icon `bot`; tooltip with breakdown, runs' $, "estimated at API list prices; a session linked to two tickets counts for both".
- `public/ws/sprint/ticket.js`: `usageChip(t.usage)` in header `.meta` after the build chip, linked to the Sessions tab.
- `public/ws/sprint/board.js`: in the sessions cell `.chips` below "n sessions"; also shown when count is 0 but runs cost something.
- `public/ws/sprint/dialogs.js` `sessionDialog`: when `s.usage?.level`, a warn chip above the prompt: "<key> has used about $X of its $Y budget" / "<key> is over its $Y budget: about $X". "The session starts anyway."
- Click through once with `HQ_WORKSPACE` on a scratch folder and a tiny budget.

## Risks

- Stale table (labelled as estimates). 5-minute cache-write rate underestimates 1-hour cache writes. `headless.list(key)` once per ticket per board render.

## Not in this plan

- Blocking over budget, a $ column on the Usage page, price overrides in settings, tokens of headless runs.
