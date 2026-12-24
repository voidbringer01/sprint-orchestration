# Thread B scope review

Baseline dff0fc6. B20 through B42 received the approved label under #29 and have local implementations for review. The queue at #218 stays open until merge and verification. The Check column gives acceptance scenarios. No production usage or customer outcomes were measured.

## Try the changes

All new switches default off. Use a disposable workspace and enable Product and Development for the full walkthrough.

- Settings > General > Shared tools controls draft splits, assumptions, contract examples, demand and sharing review. Open a Product idea with an unpublished draft. Propose a split and enter a first result, deferred result, alternative, boundary reason and shared prerequisites. Review the saved proposal before accepting. The original stays available. The two children are ordinary local drafts linked by design number. Fill in criteria and repositories separately.
- In Contract examples, enter one line per case, for example `2 | Export visible rows | 11,12`. Pick another input and check the expected IDs. Both review boxes reset on edits. The boxes record a local acknowledgement only. The example editor is temporary.
- Classify requests with an explicit job and anonymous source code. Set expected segments on the idea you are reviewing. Returning demand depends on an entered release date. A workaround trial records minutes and success only. Scout requires Findings and two different customer source codes. It checks Product tickets and findings by title and inspects tracked filenames in configured repositories. Verify functionality manually. It cannot search the entire remote backlog.
- Sharing review highlights exact words before a tracker search. Exclude one case-sensitive phrase and review the final payload. Paraphrases and unrecognized secrets need human review. The first session copy captured per sprint, ticket and page while enabled becomes the wiki baseline. Missing baselines are unverified. Handover exports only manually selected text. Import compares the excerpt with the current plan and keeps a separate browser note on confirmation.
- Settings > Project > Plans controls defaults, checklists and decision review. On Plan select a repository JSON file such as `{"roles":["reviewer"],"checks":["lint"],"actions":["read"]}`. Override lists in a plan with the block below. Browser defaults are advisory. Compare two completed tickets to derive a checklist of shared standard steps. Custom step names and approvals never transfer.
- On Decisions use the displayed bracketed ID in a sprint plan, test plan or release note. Enter the bare ID when replacing a decision in the same ticket and repository. The review scans those sprint files for explicit references and literal text. It does not inspect arbitrary agent transcripts or external prompts. Learned-note matches are suggestions based on topic words and file order.
- Enable Reviewed runs in the agent settings. On Agents read completed answers and record check, case, difficulty, model and preset version. Run alternate versions manually. The comparison groups browser-local observations and never edits a preset. Unknown history and unmatched cases do not establish improvement.
- Enable Release notes to share under Automation. Collect drafts in Sprint review. Confirm creation of each file separately. Existing files are preserved. All change lines start internal. Review customer and operator previews before copying.
- For B42 run `node scripts/check-backup.mjs <copied-folder>` from this checkout. The command reads a selected backup without loading its code. It skips links and oversized Markdown, checks board plan paths, Product ticket keys and bracketed decision references, and exits nonzero on findings. A missing external repository may explain an unresolved reference.

~~~workflow
{"checks":["test"]}
~~~


## Planning and Product

| Item | First delivery | Check |
| --- | --- | --- |
| B20 #160 | In Product, edit the first result and deferred cases side by side. Require a boundary reason and show shared prerequisites before applying a split. Preserve the original draft. | Demonstrate filtered CSV independently of scheduled downloads. |
| B21 #162 | Keep quick planning. Record alternatives and the review decision for larger designs. Create linked local drafts only on acceptance. | Rejection creates zero children. Repeated acceptance cannot duplicate them. |
| B22 #164 | Preview allowlisted Markdown defaults for roles and checks with plan overrides. Retain the last reviewed valid version. | Invalid defaults cannot erase it or grant write permission. |
| B23 #166 | Keep assumptions beside Product questions with owner, expiry and disproof step. | An overdue Excel assumption stays separate from confirmed answers. |
| B24 #168 | Preview synthetic examples with selectable inputs. Require both reviews before fixture export. | Changing page size shows expected IDs. Editing invalidates approval. |
| B25 #170 | Compare two completed workflows and extract a reviewed checklist of common steps with placeholders. | No project identifiers or previous write approvals carry over. |
| B26 #172 | Suggest pairs by shared terms. Preserve quotes, source IDs and dissent through merge and split. | Two filtered export requests among three download mentions. Deduplicate sources. |
| B27 #174 | Record five consented workaround trials using effort and outcome only. | Compare saved filters against a new endpoint without saving rows. |
| B28 #176 | Compare explicitly tagged segments and source types against intended users. | Internal opinion cannot fill a missing warehouse trial. |
| B29 #178 | Suggest post-release matches to confirmed groups and ask why demand returned. | Distinguish menu visibility from a new segment. |
| B30 #180 | On demand, check repeated needs against findings, dismissed proposals and backlog. Preview one sourced idea at most. | Duplicate, dismissed and empty inputs save nothing. |
| B31 #181 | Attach a peer source and verdict to the Product problem. The competition service compares code implementations. | Reject a fleet-only benefit for the single-user app. |

## Runs, releases and context

| Item | First delivery | Check |
| --- | --- | --- |
| B32 #182 | Link repeated misses to reviewed runs and replay a proposed correction against a clean control. | Three misses produce advice without changing presets. |
| B33 #184 | Alternate versioned presets on matched cases. | Separate model and difficulty cohorts. Show unmatched cases. |
| B34 #186 | Compare dated rules with later decisions on the same topic and show provenance. | Flag visible-page guidance for review without changing it. |
| B35 #24 | Group completed ticket release notes by repository. Preview a factual retro from timeline events. Confirm each local file write. | Include multi-repo work, flag missing notes and protect existing edits. |
| B36 #188 | Classify reviewed change bullets by audience and preview omissions. | Keep timeout settings out of customer copy. Review before publication. |
| B37 #190 | Highlight literal evidence matches in the Jira preview and allow exclusion. | Remove a store name while retaining counts. Warn that paraphrases require review. |
| B38 #192 | Compare recorded wiki versions on demand and show changed excerpts. | Offline is unverified. |
| B39 #194 | Export reviewed plan sections, decisions and revisions only. Preview import conflicts. | Exclude original emails, credentials and transcripts. |
| B40 #195 | Attach an optional owner and revisit date to decisions. | Permanent decisions never recur. |
| B41 #196 | Link stable decision IDs to plans and checks. | Separate confirmed links from text suggestions when superseded. |
| B42 #197 | Inspect a selected backup copy read-only. Constrain lookups to that folder. | Report a missing plan without executing restored content. |

## Evaluation decisions

| Item | Decision and evidence needed |
| --- | --- |
| B43 #202 | Defer a live board feature. The B13 graph rejected removal of the API prerequisite and allowed deferring styling in a copied scenario. Record explicit deferrals in real replanning meetings before adding controls. |
| B44 #204 | Defer delivery estimates. #29 excludes delivery predictions. Reconsider only an offline comparison if held-out sprints with a stable team and size history become available. |
| B45 #206 | Defer until anonymous incident arrival and duration samples exist. Idle time cannot establish support cost. Three synthetic incidents used 60 minutes under either policy. Rotation concentrated 60 minutes on one owner. Distribution split them into 20, 15 and 25 minutes. Neither result measures carryover. |
| B46 #208 | Defer scheduling until B30 has evidence of accepted suggestions. The offline policy skipped opt-out, insufficient budget, cancellation and empty scans. A39 provides a manual scan already. No automatic execution. |
| B47 #210 | Defer unattended starts. A23 recovery alone cannot establish unattended consent. The offline policy skipped duplicate, revoked, offline and unavailable-worktree events. A ready event returned only a suggestion. |
| B48 #212 | Defer clients. No away-from-desk decision log was supplied. Record decision type, delay and privacy constraints before changing access. |
| B49 #213 | Defer a trial panel. The synthetic one-day report contains only a task and invented rows. No consented observations are available to identify recurring confusion. No invitations were sent. |
| B50 #214 | Defer a ledger until matched real samples exist. In the synthetic case 60 minutes per 1,000 exports and 30 per 500 both mean six minutes per hundred. Season, method changes and zero volume prevent comparison. |
| B51 #215 | Defer retirement decisions pending B50 evidence and a named owner review. A single payroll dependency warrants investigation. |
| B52 #216 | Defer portfolio ranking. A format count and cleanup minutes have incompatible units. Collect comparable effort and outcome ranges for one job after B51 and check whether they change a quarterly decision. |
| B53 #16 | Remain parked as directed by #218. |

The evaluation cases in `test/thread-b-evaluations.test.mjs` are offline thought experiments using synthetic inputs. Only B43 exercises the existing dependency graph. No scheduler, mobile client, customer study or dispatch service was activated.

## Tracker reconciliation

At baseline #29 still lists #18, #19, #21, #23 and #49 unchecked despite closed Thread A issues. B09 #45 is checked in #218 but its ticket remains open. B09 was merged in #229. B35 #24 now has a local implementation awaiting merge. Keep #29 open until the original decisions and merge state are reconciled. #16 remains parked.
