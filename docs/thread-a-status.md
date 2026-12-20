# Thread A review guide

[Queue #217](https://github.com/voidbringer01/sprint-orchestration/issues/217) · local implementation on `codex/thread-a-217`. These are review notes. No issue closure, release, or approval is implied.

## What to verify first

1. Start with a clean ticket worktree. Run a required task, link a test receipt to an acceptance criterion and advance HEAD. Verify the receipt becomes stale. Repeat with local edits and confirm uncertainty remains visible.
2. Prepare local diff comments, edit the file and try launching. The old diff should be rejected. On a PR save the reviewed commit, then change a guide and recheck the new revision.
3. In a disposable workspace try a failed background repair, interruption and a second launch. Check the original process and ticket manually. Do not enable automatic dispatch.
4. In a test profile with dedicated Jenkins jobs verify receipt mapping, a newer failed deployment and smoke confirmation. Do not point a test at a shared environment.

## Coverage by queue position

| Items | What is available locally | Scope still to validate |
| --- | --- | --- |
| A01–A06 | Pending test warnings, durable task receipts, revision checks, acceptance links, evidence comparisons and required checks | The comparison uses human-entered observations. It does not independently inspect screenshots or run another reviewer. Dirty revisions remain uncertain. |
| A07–A10 | Diff notes tied to a diff fingerprint, PR checkpoints, repeated failure warning and one repair per source run | A warning advises a pause. Verification still requires an operator. Checkpoint comparisons require usable local Git ancestry. |
| A11–A15 | Paired review, review bundles, file grouping, schema watch and compatibility matrix | Review separation is in the UI. The matrix checks top-level fields with manually identified consumers. It cannot certify deployed clients. |
| A16–A20 | Bitbucket reports, manual npm audit, TAP inconsistencies, suggested tests and offline comparison of two response captures | Use synthetic coverage and sanitized captures. No live builds were run. Audit contacts the configured registry only when started. |
| A21–A25 | Review disagreement records, expiring path claims, provisional write receipts, cost estimates and quota signal handling | Claims cannot block external editors. Interrupted writes require human reconciliation. Estimates use recent successful Claude receipts. Quota stays unknown without a structured event. Validate CLI output in a real account before relying on pauses. |
| A26–A30 | Resume summary, prompt clipping preview, handoff review, narrow viewport and local walkthrough | Branch tip changes are summaries. Browser-local records depend on this profile. The walkthrough stores selected identifiers and a reported SHA. See [preview instructions](local-preview.md). |
| A31–A34 | Dedicated Jenkins environment per repo, confirmed smoke dispatch, recovery draft and rollout preview | Ticket-level table only. Job history cannot confirm runtime. Tracking uses queue IDs for up to two hours while HQ runs. Validate provider permissions, queue metadata and job mapping before live use. |
| A35–A36 | Local incident import, owner and recent changes by service | No error provider was identified. Use sanitized summaries. The latest successful pair of jobs bounds up to 30 local commits. Candidates do not establish causation. |
| A37–A38 | Disposable clone rehearsal and guide-change warnings | The CLI displays both commit lists and diff3 context. Humans resolve conflicts, select a trusted test and remove the clone. The documentation check uses paths and commit identity. |
| A39 | Manual comparison of clean task timings | Requires Thread B’s findings inbox. Integration with [PR #219](https://github.com/voidbringer01/sprint-orchestration/pull/219) remains unverified. |
| A40–A47 | [Decisions and simulated failures](thread-a-evaluations.md) | B13 #151 and worker recovery remain prerequisites for delegation. No live automation. |
| A48 | Existing queue, Kanban, Git worktree, failed build and PR text fixtures | The additional waiting-ticket case covers a missing local checkout and access to the PR draft. Successful worktrees are covered separately by demo and Git fixtures. |

## Integration notes

Thread B also touches session dialogs, settings, features and server composition. Review those files together before merging. Check the findings route and settings switch against B01, then run the full suite in the combined tree. Keep separate terminal sessions and review every external write.

## Verification

The Thread A branch passed 611 Node tests with no skips, `npm run lint` and `git diff --check origin/main`. A separate headless Chrome fixture checked clipping at 360 versus 768 CSS pixels and verified walkthrough redaction, reload and deletion. It exercised the preview component with a test page. A full interactive review of all HQ screens and live provider testing remain outstanding.
