# Thread A review guide

[Queue #217](https://github.com/voidbringer01/sprint-orchestration/issues/217) · local implementation on `codex/thread-a-217`. Review in the draft PR. No issue closure, release or approval is implied.

## What to verify first

1. Start with a clean ticket worktree. Run a required task, link a test receipt to an acceptance criterion and advance HEAD. Verify the receipt becomes stale. Repeat with local edits and confirm uncertainty remains visible.
2. Prepare local diff comments, edit the file and try launching. The old diff should be rejected. On a PR save the reviewed commit, then change a guide and recheck the new revision.
3. In a disposable workspace try a failed background repair, interruption and a second launch. Check the original process and ticket manually. Do not enable automatic dispatch.
4. In a test profile with dedicated Jenkins jobs verify receipt mapping, a newer failed deployment and smoke confirmation. Do not point a test at a shared environment.

## Coverage by queue position

| Items | What is available locally | Scope still to validate |
| --- | --- | --- |
| A01–A06 | Pending test warnings, durable task receipts, revision checks, acceptance links, evidence comparisons and required checks | The server reads exact named TAP results and respects recorded exclusions. Unmatched, ambiguous or stale results stay unknown. Human review still determines whether a test covers the promise. |
| A07–A10 | Diff notes tied to a diff fingerprint, PR checkpoints, repeated failure warning and one repair per source run | A warning advises a pause. A confirmed recheck links the original failed local command to the repair. CI stays separate. Checkpoint comparisons require usable local Git ancestry. |
| A11–A15 | Paired review, review bundles, file grouping, schema watch and compatibility matrix | Review separation is in the UI. A static field check complements an opt-in [Docker comparison](local-preview.md) for two service and two client bundles. Validate real client adapters before rollout. |
| A16–A20 | Bitbucket reports, manual npm audit, TAP inconsistencies, suggested tests and offline comparison of two response captures | A chronological backtest measures missed failures. Six disposable containers exercised synthetic adapters. No live builds were run. Audit contacts the configured registry only when started. |
| A21–A25 | Review disagreement records, expiring path claims, provisional write receipts, cost estimates and quota signal handling | Claims cannot block external editors. Recovery compares tracker status, plan and branch against run history and requires confirmation. Estimates use recent successful Claude receipts. The CLI stream retains the final answer and quota signal only. Missing quota stays unknown. Validate CLI output in a real account before relying on pauses. |
| A26–A30 | Resume summary, prompt clipping preview, handoff review, narrow viewport and local walkthrough | Commit history is bounded to 20 recent subjects per repository. Browser-local records depend on this profile. The walkthrough stores selected identifiers and a reported SHA. See [preview instructions](local-preview.md). |
| A31–A34 | Sprint matrix and ticket receipts for dedicated Jenkins jobs, confirmed smoke dispatch, recovery draft and rollout preview | The primary job supports dispatch. Additional jobs are read-only. Job history cannot confirm runtime. Tracking resumes matching queue IDs across restarts for up to two hours. Validate provider permissions, queue metadata and job mapping before live use. |
| A35–A36 | Local incident import, owner and recent changes by service | Sanitized Sentry issue exports and generic records work locally. No provider credentials or live incident feed were used. The latest successful pair of jobs bounds up to 30 local commits. Candidates do not establish causation. |
| A37–A38 | Disposable clone rehearsal and guide-change warnings | The CLI displays both commit lists and diff3 context, proposes independent JSON edits and checks ancestry. Humans resolve conflicts, select a trusted test and remove the clone. The documentation check uses paths and commit identity. |
| A39 | Manual comparison of clean task timings, repeated additions and measured CI or manual steps | Uses the merged findings inbox from [PR #219](https://github.com/voidbringer01/sprint-orchestration/pull/219). Duplicate saves were tested against its service. Scheduling belongs to Thread B. |
| A40–A47 | [Decisions and simulated failures](thread-a-evaluations.md) | B13 #151 and worker recovery remain prerequisites for delegation. No live automation. |
| A48 | Existing queue, Kanban, Git worktree, failed build and PR text fixtures | The additional waiting-ticket case covers a missing local checkout and access to the PR draft. Successful worktrees are covered separately by demo and Git fixtures. |

## Integration notes

Merged main through #223. Review session dialogs, settings, features and server composition together before merging. Keep separate terminal sessions and review every external write.

## Verification

See #217 for final automated checks. A separate headless Chrome fixture checked clipping at 360 versus 768 CSS pixels and verified walkthrough redaction, reload and deletion. An isolated demo traversed Today → DEMO-4122 worktree → local PR text and loaded Test plan, Repos, Changes and the deployment overview in Chrome. Live provider testing remains outstanding.

## Operator walkthroughs

- **Sprint deployments** — In Settings → Builds choose a dedicated Jenkins deployment job and environment. For read-only comparisons set additional mappings such as `dev=job/orders-dev;prod=job/orders-prod`. Each job must represent one environment on the same Jenkins server. Repositories → Check sprint deployments shows the last success in the 30 most recent builds. Missing SHAs stay unknown. Squash merges can break ancestry even when a fix shipped. Configure a smoke job only if it targets the primary environment. Confirm the displayed job manually.
- **Incident intake** — In Release, paste a sanitized array of issue summaries or [Sentry issue exports](https://docs.sentry.io/api/events/retrieve-an-issue/) with a first release. Map the project to the ticket repository. Counts span the issue lifetime. Only summary fields are stored in the browser. Comparing against deployments is a separate read.
- **Maintenance** — With Review tools, Local task history and Findings inbox enabled, expand Maintenance scan in Changes. Check timing samples against the same environment. Only save reviewed suggestions. Duplicate review belongs to Findings. The scan does not run on a schedule.
- **Provider limits** — Claude background runs use [streaming CLI output](https://code.claude.com/docs/en/cli-reference) and [structured provider events](https://code.claude.com/docs/en/agent-sdk/typescript). A rejected limit without a known reset blocks automated starts. Check your account before trying manually. Local budget reservations remain separate.
- **Historical test selection** — In Changes, paste `{"samples":[{"changed":["query.js"],"coverage":{"query.js":["filter"]},"tests":[{"name":"filter","passed":true},{"name":"auth","passed":false}]}]}`. This example misses one failure. Keep full CI mandatory.
