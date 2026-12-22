# The ticket workflow

Every ticket goes through the same steps. Its page opens on **Next step**: the row of steps, and below it the step the ticket
stands at, what is wrong there and what you can do. Pick another step to see its actions. The other views of the ticket show
the current step and its main action in one line, which leads back to **Next step**.

| # | Step | Done when | Actions |
|---|---|---|---|
| 1 | Plan | the plan exists and the ticket moved past `planned` (or work started) | answer questions, clarify the requirements, approve (set in progress), refresh plan from the tracker |
| 2 | Implement | a repo has commits and nothing is left uncommitted | Implement the plan, fix a failed local build with subagents, see the changes |
| 3 | Review | you mark it done (HQ cannot see when a review is finished) | Review the branch (the `review` preset) |
| 4 | Test plan | the test plan exists and no case fails | Write and run the test plan |
| 5 | Pull request | every repo with commits has an open or merged PR | Write the PR description, create the PRs |
| 6 | Review & CI | every PR is merged, or approved with no changes requested, no conflicts and CI green | fix PR comments with subagents, fix the failing build with subagents |
| 7 | Done | the ticket's status is done | Set status to done |
| 8 | Post-completion task | ticket is done and its result file contains text | Run task, run again or open result |

The board defaults to Workflow. Tickets without a plan appear in Inbox. The remaining lanes follow the configured steps, including adapters. Completed holds tickets with no pending step. Dragging to the next lane asks for confirmation. Use Status for manual status changes.

Enable or disable Post-completion task in Settings → Project. In Settings → Task presets, edit the posttask prompt. The app appends the output instruction even if the prompt omits `{{resultPath}}`. The agent writes Markdown to `<KEY>-post-task.md` beside the plan. Running again replaces that result. Skip the step to omit it for one ticket. The step ID is `posttask`. Existing release confirmations remain independent. Old release documents remain separate.

Steps 1 to 4 are your own loop before anyone else sees the work. Step 6 is the loop with your colleagues and CI: a
comment, a change request or a red build shows on it, with the fix for it as the step's main action, and the ticket stays
there until it is approved and green.

## States

- **done**: HQ sees it done, or you marked it done.
- **passed**: not seen done, but a later step is (an older ticket, or a review you never marked).
- **skipped**: you skipped it for this ticket.
- **next**: the first step still to do. The header says since when the ticket stands there.
- **to do**: after the next step.

An amber ring means the step needs you: open questions, uncommitted changes, failing test cases, CI failed, PR comments.
`blocked` in the ticket's status shows on the row too.

**Mark done** (✓), **Skip** (–) and **Undo**, in the top right corner of the step, keep the mark in `workflows/<KEY>.json` in the HQ folder, behind a dialog. The same
file keeps every move from one step to the next; a move also goes into the event log (`workflow.step`, in the
Timeline under Plan & status).

## The state machine

`lib/workflow.mjs` is pure: `factsOf()` turns the ticket, its repos and their PR and CI state into plain facts, and
`evaluate(steps, facts, marks)` answers the state of each step and the current one. Nothing runs in the background: the
machine is evaluated when the ticket page asks for the ticket, so it is always what HQ sees now.
`lib/services/workflow.mjs` keeps the marks and the moves.

## Adding your own steps

A step is a file in the HQ folder, `adapters/workflow/<id>.mjs`, loaded at start like an adapter kept outside the app
([adding-an-adapter.md](adding-an-adapter.md)). Restart HQ after adding or changing one; a file that fails to load, or uses
a built-in id, is skipped with an `[adapters]` warning in the server log.

```js
// <HQ folder>/adapters/workflow/e2e.mjs
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export default {
  label: 'E2E tests',
  create: () => ({
    after: 'testplan',
    hint: 'Run the end-to-end suite against the ticket worktree.',
    done: facts => facts.testPlan?.passed > 0 && !facts.testPlan.failed,
    attention: facts => null,
    actions: [
      { label: 'Write E2E cases', session: 'e2e' },
      { label: 'Run the E2E suite', shows: 'Runs npm run e2e in the web-app worktree.', primary: true,
        run: async ({ repos }) => {
          const wt = repos.find(r => r.name === 'web-app')?.worktree;
          if (!wt) return 'web-app has no worktree yet.';
          const { stdout } = await promisify(execFile)('npm', ['run', 'e2e'], { cwd: wt, shell: true });
          return { text: stdout.slice(-2000) };
        } },
    ],
  }),
};
```

- `after` names the step it follows (a built-in or another of yours); without it the step goes last. Two steps after the
  same one keep the order their files load in.
- `done(facts)` decides when the step is done; leave it out for a step only you can mark. `attention(facts)` answers a
  short text when the step needs you, or null. A step that throws counts as not done.
- `facts`: `{ key, status, done, hasPlan, openQuestions, testPlan: { passed, failed, pending } | null, release, postResult, localBuildFailed,
  repos: [{ name, stage, dirty, ci, pr: { state, approvals, changes, comments, conflicts } | null }] }`.
- An action has a `label`, optional `primary` and `when(facts)`, and one of:
  - `session: '<preset id>'`: opens the Start session dialog with that task preset. Your own presets
    (`templates/presets/<id>.md`, Settings → Task presets) work too.
  - `tab: '<tab>'`: a link to a tab of the ticket (`plan`, `repos`, `changes`, `tests`, `questions`, `posttask`, …).
  - `act: '<page action>', data: { … }`: a page action, such as `act: 'status', data: { status: 'done' }`.
  - `run(ctx)` with `shows`: a script. HQ shows `shows` in a dialog before it runs; `ctx` is `{ key, hq, repos: [{ name,
    path, branch, worktree }], facts }`. It answers a text (or `{ text }`) shown when it is done, is stopped after two
    minutes, and goes into the event log.
- A step runs inside HQ with HQ's rights: put only steps you trust there. The demo has one,
  `adapters/workflow/smoke.mjs` (Smoke test on test, after Done).
