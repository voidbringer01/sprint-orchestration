# DEMO Sprint 57 — 2026-11-30 → 2026-12-14

Goal: "Ship the checkout rework, fix what the regression run finds and prepare the release."
Total 26 SP (+ bug).

| Ticket | Title | Type / SP | Repos | Status | Plan |
|---|---|---|---|---|---|
| DEMO-4109 | Order stuck after a second payment callback | bug | orders-service | done | [plan](DEMO-4109.md) |
| DEMO-4094 | Event consumers → events-lib 2.4 | task / 3 | orders-service, billing-service, inventory-service, notification-service | PR | [plan](DEMO-4094.md) |
| DEMO-4033 | Export a customer's data on request | story / 5 | customer-service, web-app, config-repo | planned — 3 open questions for Ada | [plan](DEMO-4033.md) |
| DEMO-4122 | Test simulators create their own customers | story / 3 | simulator-common, payment-simulator, shipping-simulator | planned | [plan](DEMO-4122.md) |
| DEMO-4123 | Edit and delete public holidays | story / 2 | calendar-service, web-app | planned | [plan](DEMO-4123.md) |
| DEMO-4061 | Distributed tracing for all services | story / 13 | 12 services + deploy-repo + config-repo | planned — blocked on collector info (Q1) | [plan](DEMO-4061.md) |

## Suggested order
1. **4109** — small fix + integration test, unblocks the regression run.
2. **4094** — mechanical, orders-service first.
3. **4033** and **4122** together — 4122 keeps the simulators working once customer data can be exported and erased.
4. **4123** — small, independent.
5. **4061** — biggest; start once Grace confirms the collector URL per environment.

## Cross-ticket notes
- People: Ada Lovelace (PO), Grace Hopper (DevOps, tracing), Alan Turing (QA, 4109).
