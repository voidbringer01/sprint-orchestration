# Thread A decisions for #217

The lower priority experiments use disposable repositories and synthetic data. No decision here enables unattended actions. See `test/rehearse.test.mjs` and `test/thread-a-evaluations.test.mjs`.

| Item | Decision | Evidence and next check |
| --- | --- | --- |
| A40 #198 | Build a manual rehearsal | For input 3, 1, 2 the ordering branch sorted correctly and the page branch took two rows. Git combined them cleanly. Paging before sorting returned 1, 3 instead of 1, 2. The combined smoke check caught it. Use the local rehearsal in the guide for trusted pairs. |
| A41 #199 | Build [manual competitive implementation](competitive-implementation.md). Keep automatic dispatch off. | Both passed identical CSV checks. The reviewer chose B (streaming), which peaked at one outstanding row versus 50,000 for collecting. Provider savings and review time remain unmeasured for that trial. |
| A42 #200 | Build [manual delegated research](delegated-work.md) | Two read-only reports require a human decision. The dependency graph flags cycles. Eight and six simulated minutes save at most six minutes before coordination. Keep automatic dispatch off. |
| A43 #201 | Build [optional coordinated workers](delegated-work.md) after sign-off | Three workers share budget limits and separate paths. Failure holds the group for human recovery. Use one worker when tasks share files or reconciliation consumes the time saved. No automatic retries. |
| A44 #203 | Drop automatic staging merges | A dry run holds on stale approval, a red check, missing rollback, revoked access, a repeated trigger, lost connection or an unprotected branch. Even the green case goes to a person. Local receipts cannot prove current remote protections. |
| A45 #205 | Build a descriptive pilot comparison | The same 10% large and 1% small timeout rates give 9.1% in the pilot versus 1.9% in control. Matching segment weights removes that gap. A separate fixture catches a real 10 percentage point increase within a segment. |
| A46 #207 | Build release-note reviews and Today reminders | A flag can outlive its sprint. An owner, explicit review date and removal condition keep it visible until renewed or confirmed removed. No runtime switch is connected. |
| A47 #209 | Build manual history replay. Defer automatic reconstruction. | The Monday fixture reports the UI version and an unknown exporter after a manual deployment. A later independent runtime observation restores coverage. CI history alone cannot reconstruct runtime. |

## Try the tools

Enable **Feature flags to remove** in **Settings → Automation**, and **Compare a trial group** or **Look up running versions** in **Settings → Experimental**. All default to off. For Kanban, Sprint review is called Delivered.

- **Flag reviews**. On the ticket’s Release tab create release notes first. Register `legacy.csv`, its owner, a review date and the condition “All tenants migrated”. Confirm the append to the local release file. Today lists the flag on or after that date, including in later sprints. Open Sprint review to renew the date or record a removal that has already happened. Updating a review appends a dated line. Each release sprint counts extensions and removals. Dismissing in Today only hides a reminder. The notes remain the source of truth.
- **Cohorts**. Open Compare a trial group with everyone else under Sprint tools → Experimental. Load the example or import an aggregate JSON file. Each segment pairs pilot and control triples of attempts, completions and timeouts over the same window. Outcomes must be disjoint. The adjustment uses control segment shares for both groups. The warnings are conservative screening rules. The tool cannot detect hidden differences within a segment or establish causality.
- **History**. Open Which versions were running at a given time? there and load the example. Replay Monday at 08:30, 10:00 and 12:00 UTC. Use a trusted, immutable export with unique receipt IDs, one environment and explicit UTC coverage intervals. A gap revokes earlier coverage. Import the original file and enter the SHA-256 obtained independently from the archive. HQ checks the file bytes and refuses a mismatch. Edited or pasted JSON cannot carry that check forward. A matching checksum does not authenticate the source or detect missing events. Both analysis tools read local JSON only.
- **Blind review**. Run `node scripts/export-trial.mjs --review` for a fresh randomized comparison. The reviewer sees two unlabeled implementations before choosing A, B or neither. The tool measures elapsed review time and prints a rate for this single decision. Do not extrapolate from one review. The fixed trial has a zero provider budget, launches no agents and merges nothing. Missing spend stays unknown. The peak metric counts outstanding rows, not bytes of heap.

## Reproduce

Run `node --import ./test/setup.mjs --test test/delegation.test.mjs test/thread-a-evaluations.test.mjs test/release-evidence.test.mjs test/shell.test.mjs test/server.test.mjs`. The delegation tests use real Git and npm with a fake agent. The decision fixtures use simulations. No trial connects to a shared environment.

## Integration gaps

A39 #193 uses the merged findings service from Thread B PR #219. The timing scanner is available only where the findings feature exists, local diff notes are enabled and task history is available. Findings owns duplicate review. Three matching clean timings of 10, 80 and 90 seconds suggest investigating up to 70 seconds per run. That is an optimistic bound. No changes are applied. The scan also compares repeated added blocks in the diff and accepts measured CI or manual step timings. Schedule work remains with B46.

For B47 #210, A23 persists a provisional background write receipt and blocks a silent retry. The operator still needs to confirm the old process is gone and reconcile the ticket. Automated recovery across machines remains out of scope.
