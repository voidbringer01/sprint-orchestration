# {{PROJECT}}-XXXX: <title>

- **Ticket:** <link to the ticket in the tracker>
- **Type / SP / Priority:**
- **Status:** planned
- **Branch:** {{FEATURE}}{{PROJECT}}-XXXX

## Goal
<one paragraph, in our words>

## Repositories
| Repo | Path | Base branch | What changes | Planned files |
|---|---|---|---|---|

List files you expect to edit as comma-separated repository-relative paths. Leave unknown files blank.

## Findings (current code)
<what exists today, with file:line references>

## Plan
1.
<!-- the last two steps of every plan: -->
N-1. Test plan: once implemented, write `sprint-<N>/{{PROJECT}}-XXXX-test-plan.md` from `templates/test-plan.md`
   (every acceptance criterion and behaviour change → cases, with failure paths and levels).
N. Execute the test plan: run every case that can run before merge, record ✅/❌ per case and the results log,
   fix failures and rerun; cases that need a deployed environment stay ⏳ until deployed. Only then PR (or Done).

## Testing
<!-- At analysis time only what must be covered and at which level; the full test plan is written after implementation. -->
-

## Open questions
- [ ] Q1 — who to ask:

## Risks / notes
-
