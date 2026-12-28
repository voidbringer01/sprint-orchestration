# Sprint HQ · Research and implementation register

19 December 2026 snapshot · Companion to [the visual guide](./hq-priorities.html)

## How to use this register

GitHub work queues — [A · Verification, agent runs and releases](https://github.com/voidbringer01/sprint-orchestration/issues/217) and [B · Product, planning and discovery](https://github.com/voidbringer01/sprint-orchestration/issues/218). Each F number appears once. The queues also include the five other open work items from the previous roadmap. The original tracker [#29](https://github.com/voidbringer01/sprint-orchestration/issues/29) stays separate.

The 19 decisions contain 96 entries. F1–F64 retain the atlas order, descriptions, pilot, measure, constraint and fictional example. F65–F96 synthesize the PDF and prior research, including one existing-capability baseline. These are overlapping design options, not 96 missing features. The group pilot and evaluation apply to its entries. Reproduce a gap on the intended branch before implementation. No interviews or telemetry underpin the ordering.

Rank by direct cost of a wrong decision, frequency in normal ticket work, reuse of available data and incremental operational burden. Resolve ties in favor of reversible local changes. Priority 1 covers evidence and near-term decisions, 2 requires extra integration or validation, 3 requires changed operating assumptions or is already covered. Scope S uses existing data, M adds a workflow, L adds significant capability. The atlas supplied these relative sizes only for F1–64.

## Baselines and corrections

- The supplied feature-atlas.html used dacf386. Its three suggested paths were proof and outcome (25 → 26 → 49), agent coordination (17 → 18 → 22) and release safety (33 → 39 → 43). The source1-comparision.pdf used ticket-pipeline. Local checkout e13cdcf precedes [merged PR 124](https://github.com/voidbringer01/sprint-orchestration/pull/124). The PDF’s suggested merge is obsolete.
- [Current guide](https://github.com/voidbringer01/sprint-orchestration/blob/main/docs/guide.md) and the PR describe opt-in Claude edits in one clean worktree, a build fix with descendant Jenkins result and a single review rework with editable reply. Users test, commit, push and send. Do not duplicate #108, #109 or #110. [#45](https://github.com/voidbringer01/sprint-orchestration/issues/45) was open at review. Check [#49](https://github.com/voidbringer01/sprint-orchestration/issues/49) and [#19](https://github.com/voidbringer01/sprint-orchestration/issues/19) before release work.
- [Workflow](https://github.com/voidbringer01/sprint-orchestration/blob/main/lib/workflow.mjs) counts pending marks but test-plan completion checks existence and zero failures. [Pipeline](https://github.com/voidbringer01/sprint-orchestration/blob/main/lib/pipeline.mjs) identifies a review by step and repository. Later commits can leave a completed review with a warning. These are checks against local and remote source, not runtime tests.
- Proposed evidence model for F25–28 and F65: store criterion ID, plan revision, repository, commit, dirty state, check, outcome, timestamp and artifact reference. Separate written, pending, passed, failed, unknown, stale and explicitly deferred. An independent reader may abstain. Keep an explicit override with a reason. Do not assume a second prompt provides isolation for hidden cases.
- Proposed F66 record: source type and link, ticket, repository, revision, observed behavior, expected behavior, reproduction, confidence, duplicate key and disposition. Consider report_finding next to the question workflow, subject to checking the MCP interface. Save locally first. Human review precedes tracker publication. Remove private logs. Retain dismissal reasons.
- Earlier research ranked recurring discovery first. A missing check can affect every ticket, while scheduled idea volume is a weak demand signal. Prioritize observed findings and manual scans before recurring jobs. Dependency visualization and suggested starts can ship independently of automatic dispatch.

## Source crosswalk

### PDF pages 1–2 · All 30 tiles

The six projects were Agent Orchestrator, Vibe Kanban, Symphony, AI Software Factory, DevIntern and Optio. The PDF is an image capture. Inactive detail panels and underlying links are unavailable. Do not infer the project behind an unlabeled tile. Status is the PDF’s historical judgment. Choice means omitted by design. The totals are 6 covered, 7 partial, 9 gaps and 8 choices.

Stage | Capability | PDF status | Related entries
---|---|---|---
Intake | Tracker status starts work | Choice | [Automatic dispatch](#f91)
Intake | File unrelated findings | Gap | [Findings inbox](#f66)
Intake | Split releases into linked issues | Partial | [Plan depth and design](#f79)
Intake | Pick ready Jira tickets | Choice | [Dependency queue](#f74) · [Automatic dispatch](#f91)
Intake | Turn Sentry errors into fixes | Gap | [Incident intake](#f89)
Intake | 15 trigger types | Choice | [Automatic dispatch](#f91)
Plan | Kanban planning | Covered | [Existing HQ tools](#f95)
Plan | Editable workflow file | Covered | [Workflow file](#f78)
Plan | Forbidden outcomes | Gap | [Explicit exclusions](#f72)
Plan | Ask about vague tickets | Partial | [Clarify before coding](#f71)
Build | Lead agent splits work | Choice | [Worker teams](#f92)
Build | Worktree per task | Covered | [Existing HQ tools](#f95)
Build | Pause at usage limits | Gap | [Provider limits](#f75)
Build | Scheduled jobs | Choice | [Scheduled discovery](#f90)
Check | Browser per agent | Gap | [Browser evidence](#f87)
Check | Built-in preview | Gap | [Preview and inspect](#f80)
Check | Proof including walkthroughs | Partial | [Acceptance evidence](#f26) · [Browser evidence](#f87)
Check | Hidden scenarios | Gap | [Reviewer independence](#f73)
Check | Fix failed check from PR list | Covered | [Bounded rework](#f70) · [Existing HQ tools](#f95)
Review | Return CI and reviews to agent | Partial | [Bounded rework](#f70)
Review | Send diff comments to agent | Gap | [Local diff comments](#f67)
Review | Two independent reviewers | Partial | [Reviewer independence](#f73)
Merge | AI PR descriptions | Covered | [Existing HQ tools](#f95)
Merge | Automatic merge to staging | Choice | [Automatic staging merge](#f93)
Merge | Resolve conflicts | Partial | [Conflict assistance](#f88)
Oversee | Attention board | Covered | [Existing HQ tools](#f95)
Oversee | Phone app | Choice | [Mobile clients](#f94)
Oversee | Detect and retry stalls | Partial | [Safe recovery](#f76)
Oversee | Provider limits on overview | Gap | [Provider limits](#f75)
Oversee | iOS and Android | Choice | [Mobile clients](#f94)

Pages 2–3 ranked independent acceptance (AI Software Factory and Symphony), findings (Symphony and Uzi), local diff comments (Vibe Kanban), outcomes (#45 and Uzi), then provider usage (Optio and DevIntern). Visibility of CLI quotas remains unverified. The PDF would exclude autopilot, agent crews, cloud workers, phones, schedules and automatic merges. Our ranking preserves those as conditional options.

### Earlier comparison · Five features per project

**[AutoMaker](https://github.com/AutoMaker-Org/automaker)** — AI suggestions → [F83](#f83) · Dependency graph → [F9](#f9) · Execution order → [F74](#f74) · Planning depth → [F79](#f79) · Live steering → [F86](#f86)

**[Issue-Orchestrator](https://github.com/issue-orchestrator/issue-orchestrator)** — Exact revision → [F27](#f27) · Quality contracts → [F69](#f69) · Bounded fixes → [F70](#f70) · Recovery → [F76](#f76) · Session replay → [F28](#f28)

**[Symphony](https://github.com/openai/symphony)** — Tracker dispatch → [F91](#f91) · Workflow file → [F78](#f78) · Concurrency → [F12](#f12) · Reconciliation → [F76](#f76) · Backoff → [F76](#f76)

**[Chipping Orchestrator](https://github.com/chippingway/chipping-orchestrator)** — Child issues → [F79](#f79) · Design discussion → [F79](#f79) · Approval evidence → [F26](#f26) · Reviewer loop → [F70](#f70) · Documentation → [F82](#f82)

**[Vibe Kanban](https://github.com/BloopAI/vibe-kanban)** — Preview → [F80](#f80) · Device inspection → [F80](#f80) · Inline feedback → [F67](#f67) · Workspace → [F86](#f86) · Agent switching → [F86](#f86)

See also [Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md). The reference to replay in F28 is a starting point. Full session replay would require redaction, explicit retention and event ordering beyond a task receipt. A board with editable plans does not yet enforce a repository-owned workflow. These comparisons are based on published material, without running the peers.

The earlier ten recommendations map to F83/90, F66, F69/70, F9/74, PR 124, F68/77, F79, F78, F80 and F82 respectively. Earlier suggested cadences were weekly for features, workflow, CI and reviews, twice monthly for refactors, monthly for competitors, per run for retrospectives and continuous for incidental observations. Treat these as hypotheses. Keep scheduled outputs separate from eligible work.

### Uzi · Evidence and limitations

The earlier [issue sample](https://github.com/vtmocanu/uzi/issues) found 95 owner, 3 Uzi account and 2 external among the newest 100 across states, and 93 owner plus 7 Uzi account among the newest 100 open. These samples overlap. Of 95 owner issues, 84 referenced a numbered issue or PR and 23 mentioned deferred work, incidental findings or CodeRabbit. Seven issues #5205–5211 appeared in 44 seconds. Of the latest 50 automation issues 38 carried agent-found. Account, workflow and original author are distinct. Timing is compatible with batch filing and cannot identify an AI author.

PDF pages 4–6 report 2,366 issues overall and classify the newest 2,000 from Aug 19 to Dec 19, 2026. This is a secondary analysis, not a new count. Owner 1,892, Uzi account 53, ten other people 36, Actions 19. The PDF reports 1,404 reviewed, median 16 hours to close among closed issues, peak 25 in a minute and at most 28 explicit AI author mentions. Eight feature-bingo proposals equal 0.4% of the sample. A reviewed label is not proof of quality.

Owner source | Count
---|---:
Unclear | 519
Earlier work | 461
Live use | 435
Review remainder | 341
Judge or incidental | 72
Flaky tests or CI | 62
User report | 2

First-match keyword classification is approximate. Follow-up, live use and review combine to 1,237 / 1,892 (65.4%). Avoid attributing every cross-link to a follow-up. The two user reports concern owner-filed issues only. The exact counts take precedence over rounded PDF percentages.

Weekly counts beginning Monday Aug 17, partial endpoints: 95, 81, 118, 82, 64, 142, 189, 221, 141, 162, 99, 142, 121, 98, 112, 78, 21, 34. Topic tallies: runtime 354, recovery 304, interfaces 247, quality 230, platform 118, security 58, forge 36, tooling 31, release 25. These do not exhaust all issues. Common headings: Problem 1,086, Acceptance 1,044, Out of scope 519, Fix 465.

The PDF describes an agent filing process involving prior-work search, claim checks, area and priority labels, second review and separate Claude/Codex checks for high priority. It also reports peer study of no-mistakes, a suggestion recurring across 50 runs, and outside requests for Asana and YouTrack. These details are reported by that source. Its further reading included Awesome Software Factories, Multica and Gas Town. Team-scale deployment costs make issue volume a weak product roadmap.

- [Feature Bingo](https://github.com/vtmocanu/uzi/blob/main/api/internal/schedtmpl/catalog/feature-bingo.md) proposes at most one grounded feature, Tuesday 03:00 UTC by default. [Refactor Scout](https://github.com/vtmocanu/uzi/blob/main/api/internal/schedtmpl/catalog/refactor-scout.md) checks duplication, cohesion, dead code, inconsistent patterns and prior declines on the 1st and 15th. [Schedules](https://github.com/vtmocanu/uzi/blob/main/docs/scheduling.md) explain issue vs MR output and the proposal label that prevents automatic pickup.
- [Incidental findings](https://github.com/vtmocanu/uzi/blob/main/docs/findings.md) capture off-task bugs for triage. [Run judge](https://github.com/vtmocanu/uzi/blob/main/docs/judge.md) is opt-in retrospective advice. [Agent guidance](https://github.com/vtmocanu/uzi/blob/main/AGENTS.md) distinguishes mandatory fixes from deferred review scope.
- Examples: [browser alerts 5156](https://github.com/vtmocanu/uzi/issues/5156) · [priority sweep 5069](https://github.com/vtmocanu/uzi/issues/5069) · [shared test setup 5158](https://github.com/vtmocanu/uzi/issues/5158) · [CI timing 4102](https://github.com/vtmocanu/uzi/issues/4102) · [agent discovery 4998](https://github.com/vtmocanu/uzi/issues/4998) · [deferred review 5082](https://github.com/vtmocanu/uzi/issues/5082) · [evaluation corpus 5226](https://github.com/vtmocanu/uzi/issues/5226) · [review prompt 5227](https://github.com/vtmocanu/uzi/issues/5227) · [coverage study 3165](https://github.com/vtmocanu/uzi/issues/3165) · [Spec Kit 5167](https://github.com/vtmocanu/uzi/issues/5167) · [token switch 5065](https://github.com/vtmocanu/uzi/issues/5065).

## Atlas context by theme

**Product discovery · Product manager** — Product already keeps raw requests, success criteria and drafts locally. Readiness checks catch missing fields, but a complete story can still describe the wrong behavior. (lib/ready.mjs • docs/guide.md)

**Planning & flow · Delivery lead** — Flow measures working time, review pickup and review duration. Risk highlights aging tickets. These signals can help a lead decide what to change before starting more work. (lib/flow.mjs • lib/risk.mjs)

**Agent coordination · Engineer** — HQ can launch several coding tools and assemble ticket context. The next problem is deciding who can change what and what evidence survives a switch between tools. (docs/guide.md • lib/context.mjs • lib/handover.mjs)

**Verification · QA lead** — The workflow counts passed, pending and failing marks. A test plan with no failures can satisfy the step even when tests are pending. Local task results also disappear on restart. (lib/workflow.mjs • lib/services/tasks.mjs • docs/guide.md)

**Code & review · Reviewer** — HQ already detects merge conflicts, places review threads on diffs and suggests reviewers. Clean merges can still combine incompatible behavior across repositories. (lib/git.mjs • lib/patch.mjs • lib/codeowners.mjs)

**Release operations · Release lead** — HQ can prepare release information and launch Jenkins jobs. A team still needs to know which revision reached which environment and what to do if a partial rollout fails. (docs/guide.md • lib/workflow.mjs • lib/observe.mjs)

**Customer outcomes · Product lead** — The idea file records the problem, success and evidence. Ticket status can show delivery, but a manager may still have to fix a downloaded file by hand. (test/fixtures/hq/product/ideas/export-orders.md • docs/guide.md)

**Knowledge & trust · Workspace owner** — Decisions, learned notes, context files and handovers already live in the workspace. They can carry stale assumptions or private evidence into new tasks. (lib/decisions.mjs • lib/context.mjs • lib/handover.mjs)

## 1 — Important

### 1. Can we trust “done”?

Two tests pass, but nobody ran the all-pages case. HQ can still mark the test plan done. Show the gap before adding another agent. Start with a pending warning. Then attach a verdict to each promise on the tested revision.

**Evaluation** — Replay empty, pending, failed and passing plans. No untested promise should appear verified.

<a id="f25"></a>

#### F25 · Pending test warning

[A01 · #125](https://github.com/voidbringer01/sprint-orchestration/issues/125)

Atlas 25 · Verification · S

Separate a written test plan from a verified result and make unrun cases visible at handoff.

- **Pilot** — Add an advisory state for pending or unrecognized cases beside the existing step.
- **Measure** — Replay pending-only, empty, mixed and passing plans. Count false all-clear states.
- **Constraint** — Support explicit deferrals with reasons and preserve manual overrides.
- **Example** — Two green checks and one pending pagination test still leave a gap.

<a id="f26"></a>

#### F26 · Acceptance evidence

[A04 · #131](https://github.com/voidbringer01/sprint-orchestration/issues/131)

Atlas 26 · Verification · M

Connect each promised behavior to a named test, its result and the revision it ran against.

- **Pilot** — Start with manual links between one draft criterion and one local task or manual result.
- **Measure** — Audit ten tickets for criteria with current evidence and time spent linking.
- **Constraint** — A passing suite alone cannot prove an individual assertion.
- **Example** — The test checks 86 distinct matching IDs on the current commit.

<a id="f65"></a>

#### F65 · Independent verdict

[A05 · #133](https://github.com/voidbringer01/sprint-orchestration/issues/133)

PDF 2–3 · Symphony

A separate read-only pass checks each promise. Show met, unmet or unknown with a source line or test artifact. Keep unknown visible.

- **Illustration** — All pages → No ID proof → Unknown
- **Pilot** — Start with a pending warning. Then attach a verdict to each promise on the tested revision.
- **Measure or check** — Replay empty, pending, failed and passing plans. No untested promise should appear verified.

<a id="f27"></a>

#### F27 · Stale result detector

[A03 · #129](https://github.com/voidbringer01/sprint-orchestration/issues/129)

Atlas 27 · Verification · M

Mark a result as needing review when relevant code or fixtures change after a pass.

- **Pilot** — Record commit and dirty status with each result. Initially invalidate on any new revision.
- **Measure** — Measure stale passes caught and unnecessary reruns.
- **Constraint** — Treat unrecorded local changes as unknown.
- **Example** — A parser edit landed after the CSV test passed.

<a id="f28"></a>

#### F28 · Durable run receipts

[A02 · #127](https://github.com/voidbringer01/sprint-orchestration/issues/127)

Atlas 28 · Verification · S

Retain a compact local history of task outcomes across server restarts.

- **Pilot** — Save task name, repository, revision, time and exit status without console output.
- **Measure** — Restart during a demo and measure how often a repeat run is needed just to check status.
- **Constraint** — Apply a retention limit and label interrupted tasks.
- **Example** — Yesterday’s Maven result survives closing HQ.

<a id="f69"></a>

#### F69 · Quality contract

[A06 · #135](https://github.com/voidbringer01/sprint-orchestration/issues/135)

Issue-Orchestrator

Record required checks per repository. Show missing checks explicitly and bind each result to the revision under review.

- **Illustration** — API · tests → UI · lint → Both needed
- **Pilot** — Start with a pending warning. Then attach a verdict to each promise on the tested revision.
- **Measure or check** — Replay empty, pending, failed and passing plans. No untested promise should appear verified.

### 2. Keep discoveries from real work

A reviewer spots a second bug during a fix. A link and a one-line observation are enough to save it without derailing the ticket. Add a local finding from a session or review. Let the owner merge, dismiss or create a draft.

**Evaluation** — Track useful unique findings, repeats and time spent sorting them over ten tickets.

<a id="f66"></a>

#### F66 · Findings inbox

[B01 · #126](https://github.com/voidbringer01/sprint-orchestration/issues/126)

PDF 1,3 · Uzi findings

Capture unrelated problems with a source link and reproduction. Merge repeats, dismiss with a reason or promote a local draft. Never silently expand the active ticket.

- **Illustration** — Run #12 → Bug spotted → Triage later
- **Pilot** — Add a local finding from a session or review. Let the owner merge, dismiss or create a draft.
- **Measure or check** — Track useful unique findings, repeats and time spent sorting them over ten tickets.

<a id="f85"></a>

#### F85 · Review scout

[B07 · #138](https://github.com/voidbringer01/sprint-orchestration/issues/138)

Uzi · earlier comparison

Bring deferred review notes and repeated comments into the same triage queue. Link to the originating thread and collapse duplicates.

- **Illustration** — 3 PR notes → Same cause → 1 finding
- **Pilot** — Add a local finding from a session or review. Let the owner merge, dismiss or create a draft.
- **Measure or check** — Track useful unique findings, repeats and time spent sorting them over ten tickets.

<a id="f37"></a>

#### F37 · Review issue memory

[B08 · #140](https://github.com/voidbringer01/sprint-orchestration/issues/140)

Atlas 37 · Code & review · M

Surface recurring review concerns near similar changed files with a link to the original discussion.

- **Pilot** — Let reviewers promote a resolved thread into a scoped reminder.
- **Measure** — Count repeat findings and reminders marked obsolete.
- **Constraint** — Expire guidance after ownership or architecture changes.
- **Example** — A previous review required a stable secondary sort key.

### 3. Catch the wrong requirement early

A CSV with 86 copies of one order passes a row-count check. The real promise is 86 distinct matching orders. Ask for one forbidden outcome and one boundary example before implementation.

**Evaluation** — Try ten drafts. Count misunderstandings resolved before coding and minutes spent clarifying.

<a id="f2"></a>

#### F2 · Counterexample cards

[B04 · #132](https://github.com/voidbringer01/sprint-orchestration/issues/132)

Atlas 2 · Product discovery · S

Challenge a passing acceptance example with a result that satisfies the words and breaks the intent.

- **Pilot** — Ask the author to supply one wrong result per numeric criterion.
- **Measure** — Compare ambiguity found before and after draft review.
- **Constraint** — Skip trivial criteria to avoid busywork.
- **Example** — A file with 86 copies of the first order still has 86 rows.

<a id="f71"></a>

#### F71 · Clarify before coding

[B02 · #128](https://github.com/voidbringer01/sprint-orchestration/issues/128)

PDF 1 · Uzi

Flag vague requirements and collect answers against the plan revision. Reopen affected decisions when scope changes.

- **Illustration** — Export which? → Ask owner → All matching
- **Pilot** — Ask for one forbidden outcome and one boundary example before implementation.
- **Measure or check** — Try ten drafts. Count misunderstandings resolved before coding and minutes spent clarifying.

<a id="f72"></a>

#### F72 · Explicit exclusions

[B03 · #130](https://github.com/voidbringer01/sprint-orchestration/issues/130)

PDF 1

Record forbidden outcomes alongside acceptance criteria so reviewers can reject plausible but harmful behavior.

- **Illustration** — Export CSV → Hidden columns → Must exclude
- **Pilot** — Ask for one forbidden outcome and one boundary example before implementation.
- **Measure or check** — Try ten drafts. Count misunderstandings resolved before coding and minutes spent clarifying.

<a id="f1"></a>

#### F1 · Brief drift

[B05 · #134](https://github.com/voidbringer01/sprint-orchestration/issues/134)

Atlas 1 · Product discovery · S

Compare the submitted brief with later edits and let the ticket owner accept individual changes into a plan.

- **Pilot** — Keep a snapshot per local handoff. Compare the success and scope sections first.
- **Measure** — Replay ten edited briefs. Count material changes caught before coding.
- **Constraint** — Ignore formatting and preserve developer edits.
- **Example** — The manager now wants all matching pages. The plan still says current page.

<a id="f31"></a>

#### F31 · Boundary fixture studio

[B06 · #136](https://github.com/voidbringer01/sprint-orchestration/issues/136)

Atlas 31 · Verification · M

Generate reviewable synthetic cases from explicit constraints in a draft.

- **Pilot** — Support counts, date ranges and pagination boundaries with editable expected values.
- **Measure** — Count new defects found beyond the happy path.
- **Constraint** — Have a person confirm expected behavior before generating tests.
- **Example** — Try 0, 1, 49, 50 and 51 matches for a page size of 50.

### 4. Turn review into a verified fix

A note on a local line should survive the move from review to repair. HQ already offers opt-in background fixes in merged PR #124. Start with local comments and one approved repair. Retest the changed revision before accepting it.

**Evaluation** — Check that moving a line invalidates old notes and repeated failures stop the loop.

<a id="f67"></a>

#### F67 · Local diff comments

[A07 · #137](https://github.com/voidbringer01/sprint-orchestration/issues/137)

PDF 2–3 · Vibe Kanban

Select lines before a PR exists. Send reviewed notes together to the agent and mark anchors stale if the file moves.

- **Illustration** — Lines 41–44 → Add note → Send batch
- **Pilot** — Start with local comments and one approved repair. Retest the changed revision before accepting it.
- **Measure or check** — Check that moving a line invalidates old notes and repeated failures stop the loop.

<a id="f34"></a>

#### F34 · Review since last look

[A08 · #139](https://github.com/voidbringer01/sprint-orchestration/issues/139)

Atlas 34 · Code & review · S

Open a returning reviewer directly on files changed since their last reviewed commit.

- **Pilot** — Save a local PR checkpoint and offer a cumulative diff alongside the full diff.
- **Measure** — Time second reviews and count missed follow-up edits.
- **Constraint** — Fall back to a full review after rewritten history.
- **Example** — Only the date filter changed after the first round.

<a id="f70"></a>

#### F70 · Bounded rework

[A10 · #142](https://github.com/voidbringer01/sprint-orchestration/issues/142)

PDF 2 · Chipping · Issue-Orchestrator

Offer one approved repair, then independently rerun the failed check. Stop on repeat failures, stale evidence or budget exhaustion.

- **Illustration** — CI red → Approve fix → Verify again
- **Pilot** — Start with local comments and one approved repair. Retest the changed revision before accepting it.
- **Measure or check** — Check that moving a line invalidates old notes and repeated failures stop the loop.

<a id="f21"></a>

#### F21 · Stop conditions

[A09 · #141](https://github.com/voidbringer01/sprint-orchestration/issues/141)

Atlas 21 · Agent coordination · M

Give a background investigation a precise finish line and a handoff if it repeats itself.

- **Pilot** — Detect repeated identical failures across read-only runs and suggest a pause.
- **Measure** — Count repeated runs avoided and useful retries delayed.
- **Constraint** — Let a changed commit invalidate the pause.
- **Example** — Three runs cite the same timeout without new logs.

<a id="f73"></a>

#### F73 · Reviewer independence

[A11 · #144](https://github.com/voidbringer01/sprint-orchestration/issues/144)

PDF 1–2 · AI Software Factory

Keep the second assessment separate until both verdicts are recorded. Use a withheld example for risky cases where isolation is feasible.

- **Illustration** — Builder test → Blind case → Compare
- **Pilot** — Start with local comments and one approved repair. Retest the changed revision before accepting it.
- **Measure or check** — Check that moving a line invalidates old notes and repeated failures stop the loop.

### 5. Review the whole ticket

A clean API change can break the UI importer. A reviewer needs the consumer, the contract and the relevant changes together. Bundle linked repositories in reading order and highlight changed contracts.

**Evaluation** — Replay a renamed field across two repositories. Verify the affected consumer appears.

<a id="f35"></a>

#### F35 · Cross-repo review bundle

[A12 · #146](https://github.com/voidbringer01/sprint-orchestration/issues/146)

Atlas 35 · Code & review · M

Present related PRs in producer-to-consumer order with one shared acceptance checklist.

- **Pilot** — Link PRs on one ticket and allow a reviewer to set the reading order.
- **Measure** — Measure missed companion PRs and review turnaround.
- **Constraint** — Keep approvals scoped to individual PRs.
- **Example** — Read the API change before checking the download button.

<a id="f33"></a>

#### F33 · Contract change watch

[A14 · #149](https://github.com/voidbringer01/sprint-orchestration/issues/149)

Atlas 33 · Code & review · M

Show which consumers may break when an API or event schema changes.

- **Pilot** — Diff one tracked schema format and match removed fields to a manual consumer list.
- **Measure** — Replay breaking and additive changes and measure useful warnings.
- **Constraint** — Dynamic consumers may be missing from the list.
- **Example** — Renaming orderId breaks the importer even though both branches merge.

<a id="f38"></a>

#### F38 · Diff reading order

[A13 · #148](https://github.com/voidbringer01/sprint-orchestration/issues/148)

Atlas 38 · Code & review · S

Group changed files by behavior, tests, generated output and configuration.

- **Pilot** — Use repository path rules and let authors mark the entry point.
- **Measure** — Measure reviewer time to explain the change correctly.
- **Constraint** — Keep all files visible even when grouped.
- **Example** — Read the query first and the regenerated client last.

<a id="f39"></a>

#### F39 · Version compatibility grid

[A15 · #150](https://github.com/voidbringer01/sprint-orchestration/issues/150)

Atlas 39 · Code & review · L

Show which combinations of service and client versions work during a staggered release.

- **Pilot** — Run a two-by-two contract check for old and new versions in a sandbox.
- **Measure** — Compare predicted failures with staging rollout results.
- **Constraint** — Limit combinations to supported versions.
- **Example** — The old UI must still work against the new export API.

### 6. Measure results and check back

A green build tells us little about the manager still cleaning a CSV by hand. Pair engineering outcomes with a customer check. Extend issue #45 with first-build results and review rounds. Ask one outcome question after delivery.

**Evaluation** — Compare similar tickets and record unknown outcomes. Avoid ranking agents by raw cost.

<a id="f68"></a>

#### F68 · Ticket results

[B09 · #45](https://github.com/voidbringer01/sprint-orchestration/issues/45)

PDF 3 · HQ #45

Pair first build, retries and review rounds with model, sessions, tokens and cost. Compare similar work and label missing measurements.

- **Illustration** — 3 sessions → 2 reviews → First CI red
- **Pilot** — Extend issue #45 with first-build results and review rounds. Ask one outcome question after delivery.
- **Measure or check** — Compare similar tickets and record unknown outcomes. Avoid ranking agents by raw cost.

<a id="f49"></a>

#### F49 · Outcome check-in

[B11 · #145](https://github.com/voidbringer01/sprint-orchestration/issues/145)

Atlas 49 · Customer outcomes · S

Return a delivered idea to Product with its original success statement and a follow-up date.

- **Pilot** — On confirmed release, schedule one local question with an owner and an inconclusive option.
- **Measure** — Pilot five releases and count decisions changed by follow-up evidence.
- **Constraint** — Keep delivery status independent of customer success.
- **Example** — Ask whether the manager still deletes rows by hand.

<a id="f52"></a>

#### F52 · Success measure builder

[B10 · #143](https://github.com/voidbringer01/sprint-orchestration/issues/143)

Atlas 52 · Customer outcomes · M

Translate a broad success statement into an observable task, baseline and decision point.

- **Pilot** — Capture a manual baseline and follow-up on the same task.
- **Measure** — Count launches with comparable observations on both sides.
- **Constraint** — Avoid changing the measurement population midway.
- **Example** — Compare minutes spent cleaning a download before and after release.

<a id="f50"></a>

#### F50 · Customer callback draft

[B12 · #147](https://github.com/voidbringer01/sprint-orchestration/issues/147)

Atlas 50 · Customer outcomes · S

Prepare an individual update for people who supplied evidence when their request ships.

- **Pilot** — Draft a local response tied to the verified release and source reference.
- **Measure** — Measure time to prepare accurate updates and corrections before sending.
- **Constraint** — Never send automatically or combine customer details.
- **Example** — Tell the requester how to export only yesterday’s shipments.

## 2 — Less important

### 7. Choose what to start next

Several tickets are ready on paper. One unanswered question blocks two of them and the review queue is full. Recommend the next unblocked item from explicit links and capacity. Keep starting work manual.

**Evaluation** — Test a dependency cycle and two tickets sharing a blocker. Count time waiting for answers.

<a id="f9"></a>

#### F9 · Unblock order

[B13 · #151](https://github.com/voidbringer01/sprint-orchestration/issues/151)

Atlas 9 · Planning & flow · S

Rank open questions by how many downstream tickets each answer frees.

- **Pilot** — Allow explicit blocked-by links and count distinct reachable tickets.
- **Measure** — Compare time to the first dependent ticket moving again.
- **Constraint** — Flag dependency cycles and avoid double counting.
- **Example** — One pagination answer unblocks both API work and QA.

<a id="f74"></a>

#### F74 · Dependency queue

[B14 · #152](https://github.com/voidbringer01/sprint-orchestration/issues/152)

Symphony · AutoMaker

Show the next eligible ticket using explicit blockers, priority and capacity. Suggest a start and leave dispatch to the user.

- **Illustration** — API blocked → Docs ready → Offer docs
- **Pilot** — Recommend the next unblocked item from explicit links and capacity. Keep starting work manual.
- **Measure or check** — Test a dependency cycle and two tickets sharing a blocker. Count time waiting for answers.

<a id="f12"></a>

#### F12 · Work in progress limits

[B15 · #153](https://github.com/voidbringer01/sprint-orchestration/issues/153)

Atlas 12 · Planning & flow · S

Explain which existing item could move when someone tries to start a fourth ticket.

- **Pilot** — Offer an advisory limit by phase and show one actionable blocker.
- **Measure** — Track open work and completed tickets together.
- **Constraint** — Allow incident overrides without penalizing people.
- **Example** — Review the parser change before starting another export format.

<a id="f15"></a>

#### F15 · Dependency deadline map

[B16 · #154](https://github.com/voidbringer01/sprint-orchestration/issues/154)

Atlas 15 · Planning & flow · M

Work backwards from a release date to identify the last useful day for each prerequisite.

- **Pilot** — Combine manually linked dependencies with team estimates and explicit buffer days.
- **Measure** — Count late prerequisites identified before the weekly review.
- **Constraint** — Show estimated dates as ranges and flag missing estimates.
- **Example** — The schema must settle before the UI team freezes its test data.

<a id="f10"></a>

#### F10 · Reviewer capacity

[B19 · #158](https://github.com/voidbringer01/sprint-orchestration/issues/158)

Atlas 10 · Planning & flow · M

Overlay expected PR arrivals on volunteer review slots before committing to a sprint.

- **Pilot** — Group upcoming work by CODEOWNERS team with manual availability.
- **Measure** — Compare peak unassigned reviews and pickup time over two sprints.
- **Constraint** — Ownership does not imply availability.
- **Example** — Three export PRs will need the same data team on Friday.

<a id="f14"></a>

#### F14 · Waiting receipts

[B17 · #155](https://github.com/voidbringer01/sprint-orchestration/issues/155)

Atlas 14 · Planning & flow · S

Distinguish time waiting for a customer, a decision, CI or a reviewer from implementation time.

- **Pilot** — Let owners mark a waiting reason with start and end events.
- **Measure** — Sample ten long tickets and compare explanations with the Flow view.
- **Constraint** — Show unknown periods instead of assigning blame.
- **Example** — A two-day delay came from a missing sample file.

### 8. Resume without losing work

A second agent can inherit old assumptions, duplicate a write or hit a quota halfway through a fix. Show changes since the last session and reconcile the worktree before resuming.

**Evaluation** — Simulate a restart with uncommitted edits. No repeated writes or invented quota numbers.

<a id="f17"></a>

#### F17 · Resume delta

[A26 · #171](https://github.com/voidbringer01/sprint-orchestration/issues/171)

Atlas 17 · Agent coordination · S

Show only the decisions, commits and failed checks that changed since a session last saw the ticket.

- **Pilot** — Store a local launch snapshot and compare it on resume.
- **Measure** — Time ten resumptions and count repeated investigations.
- **Constraint** — Label uncertain session matches and offer the full handover.
- **Example** — The last run assumed one page. Product has since confirmed all pages.

<a id="f18"></a>

#### F18 · Worktree reservations

[A22 · #163](https://github.com/voidbringer01/sprint-orchestration/issues/163)

Atlas 18 · Agent coordination · M

Warn before a second agent begins editing the same files or worktree.

- **Pilot** — Let sessions claim paths with an expiry and a visible owner.
- **Measure** — Record confirmed collisions and warnings dismissed as harmless.
- **Constraint** — External editors can bypass advisory reservations.
- **Example** — Codex owns the query helper while Claude writes fixtures.

<a id="f76"></a>

#### F76 · Safe recovery

[A23 · #165](https://github.com/voidbringer01/sprint-orchestration/issues/165)

PDF 2 · Symphony · Issue-Orchestrator

Reconcile branch, tracker and run history after restart. Retry transient read failures with a cap and require confirmation before repeating writes.

- **Illustration** — Run stalls → Check state → Resume once
- **Pilot** — Show changes since the last session and reconcile the worktree before resuming.
- **Measure or check** — Simulate a restart with uncommitted edits. No repeated writes or invented quota numbers.

<a id="f20"></a>

#### F20 · Budget runway

[A24 · #167](https://github.com/voidbringer01/sprint-orchestration/issues/167)

Atlas 20 · Agent coordination · M

Estimate which planned Claude tasks can still fit inside the remaining ticket budget.

- **Pilot** — Show recent cost ranges by preset beside existing run reservations.
- **Measure** — Backtest how often the range contains actual spend.
- **Constraint** — Display unsupported providers as unknown and preserve hard limits.
- **Example** — There may be room for triage but little left for another review.

<a id="f75"></a>

#### F75 · Provider limits

[A25 · #169](https://github.com/voidbringer01/sprint-orchestration/issues/169)

PDF 1–3 · Optio · DevIntern

Use documented quota data where exposed. Show unknown otherwise. Pause on a confirmed limit and keep provider quotas distinct from local budgets.

- **Illustration** — Quota unknown → Limit reported → Pause
- **Pilot** — Show changes since the last session and reconcile the worktree before resuming.
- **Measure or check** — Simulate a restart with uncommitted edits. No repeated writes or invented quota numbers.

<a id="f19"></a>

#### F19 · Context allowance

[A27 · #173](https://github.com/voidbringer01/sprint-orchestration/issues/173)

Atlas 19 · Agent coordination · S

Preview what a prompt will omit and let the developer protect important sections from clipping.

- **Pilot** — Use existing context limits to show a before-and-after excerpt.
- **Measure** — Count launches that require re-supplying omitted context.
- **Constraint** — Pinned text still consumes space and may be sensitive.
- **Example** — Keep the pagination decision instead of a long CI log.

<a id="f86"></a>

#### F86 · Session controls

[A28 · #175](https://github.com/voidbringer01/sprint-orchestration/issues/175)

Vibe Kanban · AutoMaker

Show the branch, terminal and dev server together. Preview additional instructions and preserve context when changing agent.

- **Illustration** — Claude pauses → Add guidance → Codex resumes
- **Pilot** — Show changes since the last session and reconcile the worktree before resuming.
- **Measure or check** — Simulate a restart with uncommitted edits. No repeated writes or invented quota numbers.

### 9. Make plans proportional to risk

A small wording fix and a cross-repository migration deserve different levels of planning. Use a short plan by default. Add design review and linked child tickets for risky changes.

**Evaluation** — Compare time to the first useful change and later scope revisions on comparable work.

<a id="f4"></a>

#### F4 · Scope slicer

[B20 · #160](https://github.com/voidbringer01/sprint-orchestration/issues/160)

Atlas 4 · Product discovery · M

Split an oversized draft into independently demonstrable slices with a reason for each boundary.

- **Pilot** — Offer a side-by-side editor for the first useful result and deferred cases.
- **Measure** — Check whether the first slice can be demonstrated independently.
- **Constraint** — Flag shared prerequisites before moving work out.
- **Example** — Ship filtered CSV first. Schedule large asynchronous downloads separately.

<a id="f79"></a>

#### F79 · Plan depth and design

[B21 · #162](https://github.com/voidbringer01/sprint-orchestration/issues/162)

PDF 1 · AutoMaker · Chipping

Offer a short plan or a reviewed design with alternatives and a decision record. Split accepted designs into linked child drafts before publishing.

- **Illustration** — Large request → Design choice → Child drafts
- **Pilot** — Use a short plan by default. Add design review and linked child tickets for risky changes.
- **Measure or check** — Compare time to the first useful change and later scope revisions on comparable work.

<a id="f78"></a>

#### F78 · Workflow file

[B22 · #164](https://github.com/voidbringer01/sprint-orchestration/issues/164)

PDF 1 · Symphony

Extend existing Markdown plans with reviewed repository defaults for checks, roles and allowed actions. Preserve local confirmation rules.

- **Illustration** — Repo defaults → Plan override → Preview
- **Pilot** — Use a short plan by default. Add design review and linked child tickets for risky changes.
- **Measure or check** — Compare time to the first useful change and later scope revisions on comparable work.

<a id="f5"></a>

#### F5 · Assumption register

[B23 · #166](https://github.com/voidbringer01/sprint-orchestration/issues/166)

Atlas 5 · Product discovery · S

Give each uncertain statement an owner, an expiry and a cheap way to disprove it.

- **Pilot** — Add an assumption block beside Product questions and surface overdue checks.
- **Measure** — Count decisions changed before implementation in one sprint.
- **Constraint** — Separate assumptions from confirmed answers.
- **Example** — Check whether managers actually open files in Excel.

<a id="f8"></a>

#### F8 · Executable brief

[B24 · #168](https://github.com/voidbringer01/sprint-orchestration/issues/168)

Atlas 8 · Product discovery · L

Turn a draft into a local interactive example that Product and engineering can both approve.

- **Pilot** — Start with a table of synthetic inputs, actions and expected outputs. Export fixtures after approval.
- **Measure** — Compare clarification rounds with ordinary stories.
- **Constraint** — Examples illustrate a contract without proving production behavior.
- **Example** — Toggle page size and inspect the exact order IDs expected in the CSV.

<a id="f64"></a>

#### F64 · Reusable playbooks

[B25 · #170](https://github.com/voidbringer01/sprint-orchestration/issues/170)

Atlas 64 · Knowledge & trust · L

Turn a successful ticket’s sequence of decisions, checks and recoveries into a reusable guided workflow.

- **Pilot** — Extract one reviewed checklist with placeholders from two similar deliveries.
- **Measure** — Compare omissions and setup time on the next comparable ticket.
- **Constraint** — Strip project details and require fresh approval for write steps.
- **Example** — Reuse the export rollout checks for an invoice download.

### 10. Find better ideas on demand

A recurring complaint can justify a feature, a smaller workaround or a menu change. A fresh proposal every week can add noise. Try a manual scan of support notes, repeated failures and prior decisions before scheduling anything.

**Evaluation** — Count accepted proposals after duplicate review. Record when a simpler workaround wins.

<a id="f3"></a>

#### F3 · Demand clusters

[B26 · #172](https://github.com/voidbringer01/sprint-orchestration/issues/172)

Atlas 3 · Product discovery · M

Group related local requests by customer job while retaining each original quote and dissenting example.

- **Pilot** — Suggest pairs from shared terms and let Product confirm or split them.
- **Measure** — Review 30 suggestions for false joins and time saved.
- **Constraint** — Count distinct sources separately from repeated messages.
- **Example** — Three requests mention downloads. Only two ask for filtered exports.

<a id="f83"></a>

#### F83 · Local feature scout

[B30 · #180](https://github.com/voidbringer01/sprint-orchestration/issues/180)

Uzi bingo · AutoMaker

On request, compare repeated customer problems and the repository against previous proposals. Return at most one sourced idea or abstain.

- **Illustration** — 3 requests → Check backlog → 1 proposal
- **Pilot** — Try a manual scan of support notes, repeated failures and prior decisions before scheduling anything.
- **Measure or check** — Count accepted proposals after duplicate review. Record when a simpler workaround wins.

<a id="f84"></a>

#### F84 · Maintenance scouts

[A39 · #193](https://github.com/voidbringer01/sprint-orchestration/issues/193)

Uzi CI and refactor scouts

Look for repeated code, costly CI steps and manual routines. Measure an actual cost before proposing a change.

- **Illustration** — Slow CI → Time steps → Propose fix
- **Pilot** — Try a manual scan of support notes, repeated failures and prior decisions before scheduling anything.
- **Measure or check** — Count accepted proposals after duplicate review. Record when a simpler workaround wins.

<a id="f7"></a>

#### F7 · No-build trial

[B27 · #174](https://github.com/voidbringer01/sprint-orchestration/issues/174)

Atlas 7 · Product discovery · M

Let Product test a manual workaround alongside a proposed engineering solution.

- **Pilot** — Record effort and success for five guided attempts before creating a ticket.
- **Measure** — Compare successful tasks and operator minutes across alternatives.
- **Constraint** — Use consented examples and avoid storing customer rows.
- **Example** — Try a saved report with yesterday’s filters before building a new endpoint.

<a id="f6"></a>

#### F6 · Evidence balance

[B28 · #176](https://github.com/voidbringer01/sprint-orchestration/issues/176)

Atlas 6 · Product discovery · M

Show which customer segments contributed evidence and which are represented only by internal opinions.

- **Pilot** — Tag source type and segment locally. Reveal gaps before prioritization.
- **Measure** — Count briefs revised after a missing segment is consulted.
- **Constraint** — Avoid inferring customer identity from free text.
- **Example** — Support describes small shops. No warehouse team has tried the export.

<a id="f51"></a>

#### F51 · Reopened demand

[B29 · #178](https://github.com/voidbringer01/sprint-orchestration/issues/178)

Atlas 51 · Customer outcomes · M

Identify new requests for a problem supposedly solved by a released ticket.

- **Pilot** — Suggest matches to shipped ideas and ask Product to classify the reason.
- **Measure** — Measure confirmed repeats and the share caused by discoverability.
- **Constraint** — A new segment may need different behavior.
- **Example** — Users still ask for filters because the export menu hides them.

<a id="f96"></a>

#### F96 · Competitive research

[B31 · #181](https://github.com/voidbringer01/sprint-orchestration/issues/181)

Earlier comparison · PDF 5

Compare another project against a specific user pain. Keep a source link and reject capabilities that only solve a competitor’s operating model.

- **Illustration** — Peer feature → Local pain? → Keep or drop
- **Pilot** — Try a manual scan of support notes, repeated failures and prior decisions before scheduling anything.
- **Measure or check** — Count accepted proposals after duplicate review. Record when a simpler workaround wins.

### 11. Learn from repeated misses

A flaky midnight test can prompt the wrong fix. A reviewer that repeatedly misses a sibling path needs a repeatable example. Keep a few confirmed failures and clean controls. Replay them before changing a preset.

**Evaluation** — Compare detection and false alarms on held-out examples. Keep model and prompt versions.

<a id="f77"></a>

#### F77 · Run retrospective

[B32 · #182](https://github.com/voidbringer01/sprint-orchestration/issues/182)

Uzi judge · PDF 4–5

Group recurring misses across sessions. Link the evidence and test a revised preset against earlier misses and clean cases.

- **Illustration** — 3 missed checks → Replay cases → Adjust preset
- **Pilot** — Keep a few confirmed failures and clean controls. Replay them before changing a preset.
- **Measure or check** — Compare detection and false alarms on held-out examples. Keep model and prompt versions.

<a id="f29"></a>

#### F29 · Flaky test notebook

[A18 · #156](https://github.com/voidbringer01/sprint-orchestration/issues/156)

Atlas 29 · Verification · M

Group failures that alternate with passes on the same revision and environment.

- **Pilot** — Normalize one test report format and group by test ID and environment.
- **Measure** — Review suspected flakes and count confirmed nondeterminism.
- **Constraint** — A retry must never silently erase the original failure.
- **Example** — A date boundary test fails only around midnight.

<a id="f24"></a>

#### F24 · Preset experiments

[B33 · #184](https://github.com/voidbringer01/sprint-orchestration/issues/184)

Atlas 24 · Agent coordination · M

Find out whether changing a task prompt improves useful results on comparable work.

- **Pilot** — Version presets and alternate them on a small set of matched tickets.
- **Measure** — Compare accepted outputs, edits and cost by task type.
- **Constraint** — Avoid generalizing across different models or difficulty levels.
- **Example** — Compare two prompts on identifying missing export edge cases.

<a id="f40"></a>

#### F40 · Review disagreement desk

[A21 · #161](https://github.com/voidbringer01/sprint-orchestration/issues/161)

Atlas 40 · Code & review · M

Turn conflicting human and agent findings into one explicit decision with evidence.

- **Pilot** — Group comments on the same lines and record a reviewer’s resolution.
- **Measure** — Count duplicate discussions and reopened findings.
- **Constraint** — Preserve minority findings and original attribution.
- **Example** — One review favors streaming while another warns about retries.

<a id="f62"></a>

#### F62 · Learning rule audit

[B34 · #186](https://github.com/voidbringer01/sprint-orchestration/issues/186)

Atlas 62 · Knowledge & trust · M

Show where a learned instruction came from and whether it conflicts with a newer decision.

- **Pilot** — Attach provenance to new learned notes and compare rules on the same topic.
- **Measure** — Review repeated instructions for contradictions and removals.
- **Constraint** — Never silently rewrite project guidance.
- **Example** — An old rule says to export only the visible page.

<a id="f32"></a>

#### F32 · Behavioral replay

[A20 · #159](https://github.com/voidbringer01/sprint-orchestration/issues/159)

Atlas 32 · Verification · L

Run the same sanitized business scenario before and after a change and explain different outputs.

- **Pilot** — Start with two local builds and deterministic fixtures for one endpoint.
- **Measure** — Measure unintended behavior changes found before review.
- **Constraint** — Use disposable environments with external side effects disabled.
- **Example** — Show which order IDs vanished after a filter refactor.

<a id="f30"></a>

#### F30 · Change-based test selection

[A19 · #157](https://github.com/voidbringer01/sprint-orchestration/issues/157)

Atlas 30 · Verification · L

Recommend a small first test set from file coverage and historical failures.

- **Pilot** — Replay previous changes with both the suggested set and full suite.
- **Measure** — Track missed failures alongside time to first failure.
- **Constraint** — Keep the full CI suite mandatory until recall is understood.
- **Example** — Run filter and serialization tests first for a query change.

### 12. Inspect the running app

A patch can look right while the download button disappears on a small screen. Pilot a local preview for one frontend. Attach a redacted reproduction to a review.

**Evaluation** — Measure time to reproduce a UI problem and confirm that recordings exclude private data.

<a id="f80"></a>

#### F80 · Preview and inspect

[A29 · #177](https://github.com/voidbringer01/sprint-orchestration/issues/177)

PDF 1 · Vibe Kanban

Open a local app preview with device sizes and a selected element attached to feedback. Begin with one trusted dev server.

- **Illustration** — Phone width → Clipped button → Send locator
- **Pilot** — Pilot a local preview for one frontend. Attach a redacted reproduction to a review.
- **Measure or check** — Measure time to reproduce a UI problem and confirm that recordings exclude private data.

<a id="f87"></a>

#### F87 · Browser evidence

[A30 · #179](https://github.com/voidbringer01/sprint-orchestration/issues/179)

PDF 1 · Symphony

Let a trusted local browser capture a reproducible walkthrough. Tie it to the tested build and redact sensitive screens.

- **Illustration** — Open filter → Export CSV → Save replay
- **Pilot** — Pilot a local preview for one frontend. Attach a redacted reproduction to a review.
- **Measure or check** — Measure time to reproduce a UI problem and confirm that recordings exclude private data.

### 13. Ship and recover across repositories

Staging has the new API and production still has the old one. The next operational decision needs exact versions. Start with a deployment receipt, a smoke test and an owner for rollback.

**Evaluation** — Simulate a partial rollout. Identify the affected revision and the safe recovery order.

<a id="f41"></a>

#### F41 · Deployment receipt

[A31 · #21](https://github.com/voidbringer01/sprint-orchestration/issues/21)

Atlas 41 · Release operations · M

Trace a ticket from merged commits through built artifacts to confirmed environment versions.

- **Pilot** — Import one Jenkins artifact identifier and ask the operator to confirm the deployed version.
- **Measure** — Audit ten releases for environment questions answered without opening CI.
- **Constraint** — A successful job alone does not establish what is running.
- **Example** — Staging has the API fix while production still serves the older build.

<a id="f81"></a>

#### F81 · Release smoke check

[A32 · #49](https://github.com/voidbringer01/sprint-orchestration/issues/49)

HQ #49

Link a deployed revision to a short approved smoke test. Attach failures and leave rollback to an operator.

- **Illustration** — Stage · c2 → Export 51 → Check 51 IDs
- **Pilot** — Start with a deployment receipt, a smoke test and an owner for rollback.
- **Measure or check** — Simulate a partial rollout. Identify the affected revision and the safe recovery order.

<a id="f42"></a>

#### F42 · Rollback checklist

[A33 · #183](https://github.com/voidbringer01/sprint-orchestration/issues/183)

Atlas 42 · Release operations · S

Require a named recovery owner and a concrete reversal check in the release draft.

- **Pilot** — Add a local template with previous version, irreversible steps and verification.
- **Measure** — Run a tabletop exercise and time the recovery decision.
- **Constraint** — Call out data migrations that cannot be reversed.
- **Example** — Restore the prior exporter while keeping newly written audit rows.

<a id="f43"></a>

#### F43 · Rollout sequence

[A34 · #185](https://github.com/voidbringer01/sprint-orchestration/issues/185)

Atlas 43 · Release operations · M

Suggest an order for related deploys and show the effects of pausing midway.

- **Pilot** — Model explicit prerequisites between jobs and preview each intermediate state.
- **Measure** — Count invalid sequences caught during release review.
- **Constraint** — Require manual confirmation for every external action.
- **Example** — Deploy the compatible API before enabling the new UI.

<a id="f46"></a>

#### F46 · Incident backtrace

[A36 · #187](https://github.com/voidbringer01/sprint-orchestration/issues/187)

Atlas 46 · Release operations · M

Start from a symptom and list recently deployed changes touching the affected service.

- **Pilot** — Join deployment receipts to repository ownership and ticket links.
- **Measure** — Time how quickly responders find the known change in past incidents.
- **Constraint** — Present candidates without asserting causation.
- **Example** — Missing rows began after two changes to query ordering.

<a id="f89"></a>

#### F89 · Incident intake

[A35 · #19](https://github.com/voidbringer01/sprint-orchestration/issues/19)

PDF 1 · HQ #19

Group production errors by deployed revision. Show an evidence-backed local draft before any repair starts.

- **Illustration** — Error spike → Find release → Draft bug
- **Pilot** — Start with a deployment receipt, a smoke test and an owner for rollback.
- **Measure or check** — Simulate a partial rollout. Identify the affected revision and the safe recovery order.

<a id="f82"></a>

#### F82 · Documentation pass

[A38 · #191](https://github.com/voidbringer01/sprint-orchestration/issues/191)

Chipping

Flag stale docs after code review. Recheck the final revision if the documentation step creates a commit.

- **Illustration** — API renamed → Guide stale → Recheck
- **Pilot** — Start with a deployment receipt, a smoke test and an owner for rollback.
- **Measure or check** — Simulate a partial rollout. Identify the affected revision and the safe recovery order.

<a id="f44"></a>

#### F44 · Release note audiences

[B36 · #188](https://github.com/voidbringer01/sprint-orchestration/issues/188)

Atlas 44 · Release operations · S

Prepare separate customer and operator summaries from one reviewed change list.

- **Pilot** — Classify each bullet by audience and preview excluded internal details.
- **Measure** — Compare editing time and incorrect disclosures on past releases.
- **Constraint** — Require an explicit review before publication.
- **Example** — Customers see filtered downloads. Operators see timeout settings.

<a id="f88"></a>

#### F88 · Conflict assistance

[A37 · #189](https://github.com/voidbringer01/sprint-orchestration/issues/189)

PDF 2

Suggest a resolution in an isolated worktree, show both original intents and require a fresh test before accepting it.

- **Illustration** — 2 branches → Conflict → Check merge
- **Pilot** — Start with a deployment receipt, a smoke test and an owner for rollback.
- **Measure or check** — Simulate a partial rollout. Identify the affected revision and the safe recovery order.

### 14. Keep shared context trustworthy

A useful handover can leak a customer email or preserve a superseded decision. Preview outgoing context and flag outdated sources before sending. Use reviewed excerpts.

**Evaluation** — Try a private fixture and an expired rule. Confirm both are visible before sharing.

<a id="f59"></a>

#### F59 · Sharing preview

[B37 · #190](https://github.com/voidbringer01/sprint-orchestration/issues/190)

Atlas 59 · Knowledge & trust · S

Show which excerpts would leave the workspace when a user publishes or prepares a prompt.

- **Pilot** — Highlight verbatim local evidence in one Jira preview with an exclusion control.
- **Measure** — Use synthetic private snippets and measure missed or unnecessary warnings.
- **Constraint** — Text matching can miss paraphrases. Keep human review.
- **Example** — Remove a store name while keeping the expected row count.

<a id="f60"></a>

#### F60 · Context freshness

[B38 · #192](https://github.com/voidbringer01/sprint-orchestration/issues/192)

Atlas 60 · Knowledge & trust · M

Flag cached wiki passages that changed since an agent used them.

- **Pilot** — Compare recorded page versions on demand and show the relevant difference.
- **Measure** — Count sessions corrected before relying on superseded guidance.
- **Constraint** — Report offline pages as unverified.
- **Example** — The retention policy changed after the original planning session.

<a id="f61"></a>

#### F61 · Portable handover

[B39 · #194](https://github.com/voidbringer01/sprint-orchestration/issues/194)

Atlas 61 · Knowledge & trust · L

Move a ticket between separate local HQ installations using a reviewed, minimal package.

- **Pilot** — Export selected plan sections, decisions and revision references. Preview conflicts on import.
- **Measure** — Time a second developer’s first correct action on a clean workspace.
- **Constraint** — Exclude credentials, raw transcripts and customer evidence by default.
- **Example** — A colleague receives the filter decision without the original support email.

<a id="f57"></a>

#### F57 · Decision expiry

[B40 · #195](https://github.com/voidbringer01/sprint-orchestration/issues/195)

Atlas 57 · Knowledge & trust · S

Bring a decision back for review when its stated assumption expires.

- **Pilot** — Add an optional revisit date and owner to decision entries.
- **Measure** — Check how many reminders produce a change or explicit renewal.
- **Constraint** — Avoid recurring alerts for permanent decisions.
- **Example** — Revisit the export cap after the database upgrade.

<a id="f58"></a>

#### F58 · Decision impact search

[B41 · #196](https://github.com/voidbringer01/sprint-orchestration/issues/196)

Atlas 58 · Knowledge & trust · M

Find plans, prompts and test cases that rely on a superseded decision.

- **Pilot** — Introduce stable decision references and show backlinks on replacement.
- **Measure** — Measure dependent documents updated before the next session.
- **Constraint** — Label text matches as suggestions until confirmed.
- **Example** — Changing to all pages affects the test plan and the support note.

<a id="f63"></a>

#### F63 · Workspace health drill

[B42 · #197](https://github.com/voidbringer01/sprint-orchestration/issues/197)

Atlas 63 · Knowledge & trust · M

Check whether a backup can reconstruct plans, links and decisions in an isolated folder.

- **Pilot** — Load a selected copy read-only and report broken references and missing files.
- **Measure** — Compare restored ticket counts and sample link integrity with the source.
- **Constraint** — Never run adapters or launch sessions from restored content.
- **Example** — A restored idea points to a plan missing from the backup.

## 3 — Least important

### 15. Simulate the sprint

What-if views need reliable effort and interruption data. A precise forecast with weak inputs could distort commitments. Revisit after several sprints have consistent waiting and capacity records.

**Evaluation** — Compare a forecast against actual work and a simple historical baseline.

<a id="f11"></a>

#### F11 · Scope trade desk

[B43 · #202](https://github.com/voidbringer01/sprint-orchestration/issues/202)

Atlas 11 · Planning & flow · M

Preview what slips when urgent work enters an active sprint.

- **Pilot** — Fork the board locally and swap tickets while preserving prerequisites.
- **Measure** — Check whether replanning meetings end with explicit deferrals.
- **Constraint** — Keep scenarios out of the live tracker until approved.
- **Example** — An urgent CSV fix displaces styling work but keeps the API change.

<a id="f13"></a>

#### F13 · Sprint rehearsal

[B44 · #204](https://github.com/voidbringer01/sprint-orchestration/issues/204)

Atlas 13 · Planning & flow · L

Simulate delivery ranges under alternative scope and review capacity using observed phase durations.

- **Pilot** — Resample completed tickets by size and replay held-out sprints against a median baseline.
- **Measure** — Check how often forecasts cover real completions and how wide the ranges are.
- **Constraint** — Abstain on thin history or changed team structure.
- **Example** — Compare a CSV-only sprint with one that includes scheduled exports.

<a id="f16"></a>

#### F16 · Interruption simulator

[B45 · #206](https://github.com/voidbringer01/sprint-orchestration/issues/206)

Atlas 16 · Planning & flow · L

Compare rotating a support owner with distributing interruptions across every engineer.

- **Pilot** — Replay anonymous incident arrival times against two staffing policies.
- **Measure** — Compare simulated carryover with one real rotation trial.
- **Constraint** — Do not infer interruption cost from idle session time.
- **Example** — Model a week of export support requests during a migration.

### 16. Coordinate parallel agents

Two competing solutions double the review surface. Distributed workers add coordination and recovery work. Revisit when a measured queue remains after simpler scheduling and handovers.

**Evaluation** — Compare single-agent work against two isolated attempts including review cost and conflicts.

<a id="f22"></a>

#### F22 · Parallel solution trial

[A41 · #199](https://github.com/voidbringer01/sprint-orchestration/issues/199)

Atlas 22 · Agent coordination · L

Compare two approaches on isolated branches using the same acceptance fixtures and cost ceiling.

- **Pilot** — Run a small opt-in trial with separate worktrees and a blind human review.
- **Measure** — Measure accepted solutions per total review hour and spend.
- **Constraint** — Never merge automatically or assume all providers report cost.
- **Example** — Compare streaming rows with collecting them in memory.

<a id="f23"></a>

#### F23 · Task delegation graph

[A42 · #200](https://github.com/voidbringer01/sprint-orchestration/issues/200)

Atlas 23 · Agent coordination · L

Split a ticket into bounded agent jobs with explicit inputs, outputs and human checkpoints.

- **Pilot** — Start with read-only research jobs and require sign-off before implementation.
- **Measure** — Compare elapsed time and integration rework against a single session.
- **Constraint** — Keep write permissions separate and cap total fan-out.
- **Example** — API and UI investigations proceed together before a human picks the contract.

<a id="f92"></a>

#### F92 · Worker teams

[A43 · #201](https://github.com/voidbringer01/sprint-orchestration/issues/201)

PDF 1,3 · AutoMaker

A lead delegates to concurrent local or cloud workers. This needs isolation, shared budgets, ownership and a recovery policy.

- **Illustration** — Lead agent → 3 workers → Reconcile
- **Pilot** — Revisit when a measured queue remains after simpler scheduling and handovers.
- **Measure or check** — Compare single-agent work against two isolated attempts including review cost and conflicts.

<a id="f36"></a>

#### F36 · Combined branch rehearsal

[A40 · #198](https://github.com/voidbringer01/sprint-orchestration/issues/198)

Atlas 36 · Code & review · L

Test a proposed group of cleanly merging branches together before anyone merges.

- **Pilot** — Build an isolated temporary integration branch and run one approved smoke test.
- **Measure** — Compare combined failures with existing per-branch CI.
- **Constraint** — Run only trusted code and discard temporary state after review.
- **Example** — Two tickets independently change ordering and pagination.

### 17. Run unattended or remotely

Scheduled scans, automatic starts, phone approvals and merges would change HQ’s local operating model. Require recurring demand and explicit permissions for each action. Test read-only scheduling first.

**Evaluation** — Simulate revoked permission, duplicate triggers and loss of connectivity before any unattended write.

<a id="f90"></a>

#### F90 · Scheduled discovery

[B46 · #208](https://github.com/voidbringer01/sprint-orchestration/issues/208)

PDF 1 · Uzi

Only consider recurring feature, CI, workflow, refactor or competitor scans after manual proposals prove useful. Set a budget and allow empty output.

- **Illustration** — Weekly scan → No new need → Skip
- **Pilot** — Require recurring demand and explicit permissions for each action. Test read-only scheduling first.
- **Measure or check** — Simulate revoked permission, duplicate triggers and loss of connectivity before any unattended write.

<a id="f91"></a>

#### F91 · Automatic dispatch

[B47 · #210](https://github.com/voidbringer01/sprint-orchestration/issues/210)

PDF 1 · Symphony

Tracker changes, ready Jira tickets or other event triggers could launch work. Keep them as suggestions until explicit unattended operation is wanted.

- **Illustration** — Jira ready → Check policy → Auto-start?
- **Pilot** — Require recurring demand and explicit permissions for each action. Test read-only scheduling first.
- **Measure or check** — Simulate revoked permission, duplicate triggers and loss of connectivity before any unattended write.

<a id="f93"></a>

#### F93 · Automatic staging merge

[A44 · #203](https://github.com/voidbringer01/sprint-orchestration/issues/203)

PDF 2

Revisit only with protected branches, trusted revision checks, audit and rollback. Keep the human merge decision today.

- **Illustration** — Checks green → Merge gate → Staging
- **Pilot** — Require recurring demand and explicit permissions for each action. Test read-only scheduling first.
- **Measure or check** — Simulate revoked permission, duplicate triggers and loss of connectivity before any unattended write.

<a id="f94"></a>

#### F94 · Mobile clients

[B48 · #212](https://github.com/voidbringer01/sprint-orchestration/issues/212)

PDF 2–3

Phone, iOS and Android clients duplicate decisions and add remote access obligations. Validate demand for away-from-desk approvals first.

- **Illustration** — Away → Phone alert → Remote action?
- **Pilot** — Require recurring demand and explicit permissions for each action. Test read-only scheduling first.
- **Measure or check** — Simulate revoked permission, duplicate triggers and loss of connectivity before any unattended write.

### 18. Expand release and portfolio analysis

Canary decisions and portfolio comparisons need real deployment, exposure and customer data. Without it the charts can mislead. Revisit when version history and outcome check-ins are consistently populated.

**Evaluation** — Check sample size, consent and denominators. Verify rare high-impact users before retiring a feature.

<a id="f45"></a>

#### F45 · Canary decision room

[A45 · #205](https://github.com/voidbringer01/sprint-orchestration/issues/205)

Atlas 45 · Release operations · L

Compare a small rollout with an unaffected group and show when the evidence is inconclusive.

- **Pilot** — Import aggregate counts for one success metric and one failure guardrail.
- **Measure** — Replay known rollout outcomes and track misleading recommendations.
- **Constraint** — Small samples and different customer mixes can distort comparisons.
- **Example** — Large exports time out more often in the pilot group.

<a id="f47"></a>

#### F47 · Flag retirement queue

[A46 · #207](https://github.com/voidbringer01/sprint-orchestration/issues/207)

Atlas 47 · Release operations · M

Keep temporary feature flags tied to an owner and removal condition after release.

- **Pilot** — Register flags in release notes and surface overdue decisions in Today.
- **Measure** — Count flags removed or explicitly renewed each sprint.
- **Constraint** — A passed date alone must never disable a flag.
- **Example** — Retire the legacy CSV path once all tenants migrate.

<a id="f48"></a>

#### F48 · Release time machine

[A47 · #209](https://github.com/voidbringer01/sprint-orchestration/issues/209)

Atlas 48 · Release operations · L

Reconstruct an environment at a selected moment from verified deployment history.

- **Pilot** — Replay immutable receipts for two services and mark gaps in the timeline.
- **Measure** — Compare reconstructed states with archived environment inventories.
- **Constraint** — Show unknown versions when out-of-band deploys occur.
- **Example** — Which exporter and UI were live during Monday’s failed download?

<a id="f53"></a>

#### F53 · Opt-in trial panel

[B49 · #213](https://github.com/voidbringer01/sprint-orchestration/issues/213)

Atlas 53 · Customer outcomes · L

Invite a small set of users to try a reviewed prototype and return structured observations.

- **Pilot** — Generate a portable synthetic scenario and import voluntary responses locally.
- **Measure** — Measure completed tasks and recurring confusion across segments.
- **Constraint** — Keep identities separate and avoid shipping workspace content.
- **Example** — Managers try finding a one-day report without coaching.

<a id="f54"></a>

#### F54 · Support burden ledger

[B50 · #214](https://github.com/voidbringer01/sprint-orchestration/issues/214)

Atlas 54 · Customer outcomes · M

Connect repeat support effort to the ideas intended to reduce it.

- **Pilot** — Tag support samples with minutes and normalize by task volume.
- **Measure** — Compare support minutes per hundred exports across matched periods.
- **Constraint** — Account for seasonal volume and reporting changes.
- **Example** — Fewer tickets may simply mean fewer orders.

<a id="f55"></a>

#### F55 · Sunset review

[B51 · #215](https://github.com/voidbringer01/sprint-orchestration/issues/215)

Atlas 55 · Customer outcomes · S

Give features with weak evidence a scheduled keep, change or retire decision.

- **Pilot** — Add an owner and a review date to the outcome note.
- **Measure** — Count explicit decisions and follow-through after one review cycle.
- **Constraint** — Check critical low-volume users before retirement.
- **Example** — An old format has one user who runs payroll.

<a id="f56"></a>

#### F56 · Value portfolio

[B52 · #216](https://github.com/voidbringer01/sprint-orchestration/issues/216)

Atlas 56 · Customer outcomes · L

Compare engineering effort with observed outcomes across related ideas and expose missing evidence.

- **Pilot** — Group released tickets by customer job and attach confirmed outcome notes and effort ranges.
- **Measure** — Test whether a quarterly planning decision changes after reviewing the evidence.
- **Constraint** — Avoid ranking unlike outcomes on a single invented score.
- **Example** — Compare another format with eliminating the last cleanup step.

### 19. Avoid rebuilding existing tools

The comparison includes features HQ already covers. Rebuilding a board or a PR composer would displace work on verification. Keep these as regression checks. Reopen a specific gap only after reproducing it.

**Evaluation** — Walk one local ticket through Today, a worktree and a PR draft before proposing replacements.

<a id="f95"></a>

#### F95 · Existing HQ tools

[A48 · #211](https://github.com/voidbringer01/sprint-orchestration/issues/211)

PDF 1–2 · HQ guide

Keep the board, Today queue, worktrees, PR descriptions and PR check actions. Verify the remaining gaps in context before rebuilding any of them.

- **Illustration** — Today → Worktree → PR draft
- **Pilot** — Keep these as regression checks. Reopen a specific gap only after reproducing it.
- **Measure or check** — Walk one local ticket through Today, a worktree and a PR draft before proposing replacements.
