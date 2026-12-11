# {{PROJECT}}-XXXX test plan: <title>

Plan: [{{PROJECT}}-XXXX.md]({{PROJECT}}-XXXX.md) · PRs: <repo #id, …> · Written after implementation, executed before the PR / Done.

Result legend: ✅ pass · ❌ fail · ⏳ not run yet · ➖ n/a

## Levels

| Level | Where | What it proves |
|---|---|---|
| L1 unit | each repo's test suite | logic per acceptance criterion |
| L2 local end-to-end | ticket worktree + local infra, stubs for other services | wiring, real queries/migrations, HTTP calls and payloads, logs |
| L3 config | configuration repos / deployment files vs the code | every setting the code reads is set per environment |
| L4 deployed | a shared test environment, after merge + deploy | the real services together (list the cases; run them after deploy) |

Drop the levels that do not apply and say why in one line.

## Setup

Infra, stubs (what they answer, how to switch failure modes), app start command and profiles, seed data.
Never point a destructive test at shared environments.

## Test cases

One table per area. Every acceptance criterion of the ticket and every plan step that changes behaviour has at
least one case; add the failure paths (404 / 500 / service down / invalid input / no permission) and regressions
the change could cause.

| # | Case | Level | Steps | Expected | Result |
|---|---|---|---|---|---|
| T1 |  |  |  |  | ⏳ |

## Results log

### <YYYY-MM-DD>: <which level, which commit per repo>
- Per case: what was run and what was seen (log line, response, row) when it is not obvious from the table.
- ❌ cases: cause, the fix (commit), and the rerun.

Not covered (and why), observations that need no code change.
