# Plan: branch review, PR description, automatic triage and the ticket pipeline

Status: in the code (2026-12), tried on the demo with the fake CLI, not with a real agent on a real repository yet.
Issues [#42](https://github.com/voidbringer01/sprint-orchestration/issues/42),
[#41](https://github.com/voidbringer01/sprint-orchestration/issues/41) and
[#43](https://github.com/voidbringer01/sprint-orchestration/issues/43). Builds on
[plan-headless-runs.md](plan-headless-runs.md).

The three issues are one feature: two more questions a background run can answer, and HQ code that may start such a run by
itself. So there is one switch per ticket, one dialog, one file and one set of rules, and "automatic triage" is one line
in that dialog.

## Step 1: two more kinds of background run (#42)

| Kind | Reads | Answers | After it |
|---|---|---|---|
| `review` | the branch against its base, uncommitted changes too, and the plan | findings as JSON: file, line, severity, category, issue, fix | tick the findings to fix, **Fix in session** opens the `review` preset with only those |
| `describe` | the commits of the branch and the plan | `# title`, then the description | **Save** writes that repo's part of `<KEY>-pr.md`; **Create PR** picks it up as before |

- Both run like `triage`: same tools, limits, worktree and `runs/<id>.json`. `about` names the commit, so a dialog that was
  open while the branch moved answers 409.
- An answer that is not the JSON asked for is kept and shown as text. It is never taken for "no findings".
- Saving replaces one repo's part and keeps the others. A file with one text for all repos becomes one part per repo.
- Buttons: **Review · Agent** and **PR description · Agent** on the Changes tab, and **Draft in the background** in the
  Create PR dialog. The sessions that do the same stay.

## Step 2: the pipeline (#43), with triage of failed builds in it (#41)

`lib/pipeline.mjs` is pure: what the user chose + facts → the state of each step and the runs that may start.
`lib/services/pipeline.mjs` reads the facts, starts runs through `headless.start` and keeps
`workspace/pipelines/<KEY>.json`. It looks again after each look of the observer, so it works with no page open.

| Step | Modes | Default | Done when |
|---|---|---|---|
| Implement | off (you start it), ask, auto | auto | the workflow's Implement step is done: commits, nothing uncommitted |
| Test plan | off, ask | ask | the workflow's Test plan step is done: a test plan without failing cases |
| Review | off, ask, auto | auto | every branch with commits has an answered review, or you marked Review done |
| Fix findings | off, ask | ask | the reviews found nothing, or you marked Review done |
| PR description | off, ask, auto | auto | every branch with commits has an answer or a pull request |
| Failed builds | off, ask, auto | auto | next to the others: one triage per failed build |
| Repair after triage | off, auto | auto | next to the others: one repair per successful triage |
| Apply PR suggestions | off, auto | auto | next to the others: one rework per successful suggestion |

The automatic modes of Implement, Repair after triage and Apply PR suggestions came with #258. They need Claude Code, a write
limit above zero and a worktree approved in the dialog. A pipeline saved before that keeps them off.

Rules, none of them a setting:

- Off until you turn it on for a ticket. The dialog shows the command, model and limits of every run that may start by
  itself. When the model or the limit per run is another one later, the pipeline stops instead of using it.
- One automatic run at a time, over all tickets. Each step runs once per repo, each failed build once; that is written to
  the file before the run starts, so a restart cannot repeat it. A failed run is not tried again.
- At a limit, or without the agent's CLI, the pipeline stops, says why on Today and in the event log, and waits for **Resume**.
- A run that cannot start yet (no worktree, origin is ahead) is skipped with its reason in the event log, once per reason,
  and starts when the reason is gone. Nothing was paid for, so that is not a retry.

## The open questions of the issues

- **Works with no page open?** Yes. The observer already looks at builds every 15 minutes without one.
- **The worktree lacks commits the build had?** Skip and say so: a run on older files costs the same and can be wrong.
- **Same tests failed in the build before?** No special case: one run per build is the limit.
- **Where does the switch live?** In `pipelines/<KEY>.json`, git-ignored. Defaults per step are in Settings → Agents.
- **Is $0.50 enough for a big review?** Not known. No limit per kind: raise the limit per run if reviews hit it. Review and
  PR description have their own model setting, like the other two.
- **Is a diff cut at 20,000 characters enough?** The prompt lists every changed file and says to read the ones cut off.
- **How does HQ know that an interactive step is done?** Evidence, from the workflow that is already on the ticket page, and
  no session of the ticket working. Only fixing findings has none, so it has a button: the workflow's "Mark done" of Review.
- **A new commit after the review?** The review is marked outdated. Reviewing again costs tokens, so that is your click.
- **One pipeline per ticket or per repo?** Per ticket; the steps that run cover its repos one after the other.
- **Builds that had failed before you turned it on?** Left alone.

## Not in this plan

Automatic steps that push or post, more than one review round, your own steps or another order,
and automatic Suggest fix.
