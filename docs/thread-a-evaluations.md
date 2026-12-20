# Thread A decisions for #217

The lower priority experiments use disposable repositories and synthetic data. No decision here enables unattended actions. See `test/rehearse.test.mjs` and `test/thread-a-evaluations.test.mjs`.

| Item | Decision | Evidence and next check |
| --- | --- | --- |
| A40 #198 | Build a manual rehearsal | For input 3, 1, 2 the ordering branch sorted correctly and the page branch took two rows. Git combined them cleanly. Paging before sorting returned 1, 3 instead of 1, 2. The combined smoke check caught it. Use the local rehearsal in the guide for trusted pairs. |
| A41 #199 | Defer competing agent runs | The two CSV fixtures emitted identical text. One materialized 1,000 input rows, the other iterated them. Both retained the output. That says nothing about comparative agent spend or reviewer time. Before automating, blind the two patches, use identical fixtures and track total human minutes and reported spend per accepted patch. Leave missing costs unknown. |
| A42 #200 | Defer pending B13 #151 | This branch lacks the shared dependency graph and cycle checks. For an API and UI investigation, limit the pilot to two read-only reports with explicit inputs and a human contract choice before granting any writer access. Compare rework to a single session. |
| A43 #201 | Defer pending A42 | A simulated lead admitted the API worker, rejected a competing API claim, retained a failed UI reservation and refused another job at the cap. A single worker is cheaper when one shared file serializes the edits and reconciliation adds review time. Launch no team until recovery can reconcile actual workers. |
| A44 #203 | Drop unattended staging merges for this scope | The dry run holds on each missing condition independently, including a stale approval, red check, missing rollback, revoked access, repeated trigger and lost connection. Even the green case goes to a person. A local Git result cannot establish remote branch protection. |
| A45 #205 | Defer canary recommendations | With identical 10% large and 1% small export timeout rates, a 90% large pilot shows 9.1% overall versus 1.9% in a 10% large control. Equalize the mix and both show 5.5%. Require comparable cohorts and adequate counts before recommending a change. |
| A46 #207 | Defer a dedicated retirement queue | A release note can already name the legacy CSV owner, review date and remaining tenants. At the review date record renewal if a tenant is still migrating. Once all migrate, request a reviewed removal change. Count renewals and removals each sprint before investing in a queue. |
| A47 #209 | Defer historical reconstruction | A Monday exporter job followed by an untracked manual deployment leaves the exporter version unknown during a later failed download. A UI job alone also leaves runtime unknown. A31 only has recent build receipts. Require timestamped runtime inventories and gap detection before reconstructing historical states. |

## Integration gaps

A39 #193 uses the merged findings service from Thread B PR #219. The timing scanner is available only where the findings feature exists, local diff notes are enabled and task history is available. Findings owns duplicate review. Three matching clean timings of 10, 80 and 90 seconds suggest investigating up to 70 seconds per run. That is an optimistic bound. No changes are applied. The scan also compares repeated added blocks in the diff and accepts measured CI or manual step timings. Schedule work remains with B46.

For B47 #210, A23 persists a provisional background write receipt and blocks a silent retry. The operator still needs to confirm the old process is gone and reconcile the ticket. Automated recovery across machines remains out of scope.
