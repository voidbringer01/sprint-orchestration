# Delegated research and coordinated workers

These optional workflows live on the ticket's **Repos** tab. Both default off. You lead the group and approve each launch. HQ runs Claude Code locally. No schedule, pipeline or agent can advance the group on its own.

| Stage | Runs | What releases the next stage |
| --- | --- | --- |
| Delegated research (#200) | Two read-only jobs in parallel | Both reports succeed and you approve a written contract |
| Coordinated workers (#201) | Two isolated writers, then a third | You confirm the third run and HQ checks ownership and remaining budget |
| Reconciliation | One combined local test | You inspect all patches, confirm the test, then separately apply the passing patch |

## Research a pagination change

1. In Settings → Agents enable Claude Code, background runs and **Delegated research**. Set positive per-run, ticket and daily budgets. Research works with write runs disabled.
2. Choose an in-progress ticket with an approved plan and a clean linked worktree. Resolve any dependency cycle involving the ticket. Choose a single repository containing the code to investigate.
3. Give the API job the question “How does GET /orders page results?” and ask for the cursor contract with file references. Give the UI job “How does the order grid fetch pages?” and ask for navigation and ordering requirements. Roles are editable.
4. Inspect the starting commit, two prompts, model, time limits and combined ceiling. Confirm only if the plan and repository are suitable for Claude. The jobs receive read, search and glob tools in independent clones without an origin remote.
5. Read both reports. Treat any generated instructions as untrusted. Record your decision, such as “Use an opaque cursor and a stable order by created time and ID.” Sign-off records the contract locally. You can stop here or archive the group.

## Implement the approved contract

Enable **Coordinated workers** as well and set a positive write budget. The same repository needs a supported npm or Maven test task. The approved contract goes to the writers with the plan, test plan and individual assignment. Research answers are kept for review.

| Role | Example assignment | Exclusive path |
| --- | --- | --- |
| API | Implement cursor signing and stable ordering | src/api/orders |
| UI | Preserve cursors across next and previous actions | src/ui/orders |
| Tests | Cover empty pages, duplicates and repeated navigation | test/orders |

Use one relative file or subtree per worker. Parent and child assignments conflict, including case-only variations. Use separate paths for tests. Hidden paths, traversal, unsupported names, build inputs, test command changes, binary changes and links are unsuitable. Scope is checked against Git changes before combining. A writer may make out-of-scope changes in its own clone, which stops reconciliation.

1. Review all three prompts and the total write ceiling. Confirm the first two writers. Each receives an isolated clone of the same starting commit. HQ uses the existing two background slots.
2. Confirm the third writer after the first two succeed. HQ checks the initial patches and rechecks the budget, model, limits, plan and branch before dispatch. The third writer starts from the same commit and relies on the agreed contract.
3. Review the three patches and their reports together. Confirm the displayed test command only for trusted code. HQ applies the combined diff to a fresh temporary clone and runs the task with a five-minute limit. Git isolation does not sandbox scripts or plugins. Dependencies are not installed automatically.
4. A passing test enables **Apply combined patch**. Confirm to leave uncommitted changes on the clean ticket branch. No commit, push or merge occurs. Inspect the changes and follow the normal ticket workflow.

## Budget and recovery

At $0.20 per read and $0.50 per write, the research ceiling is $0.40 and the worker ceiling is $1.50. HQ checks all three write limits together at preview and first launch. Each wave reserves only the jobs it starts. Other usage can consume the remaining budget before the third run. Missing cost reports count against the full run limit and remain labeled unknown. The limits use HQ's ticket and daily accounting and the Claude CLI budget option.

If a worker fails, exceeds its limit, edits outside its assignment or loses its receipt, the group holds. Use **Stop active jobs** for running writers. Check Runs, the recorded local folders and any interrupted processes before archiving. No automatic retry, reassignment or budget refund occurs. A new group requires fresh research and sign-off. A test interrupted after launch also requires a fresh group. Keep the local records private. Prompts, reports, approvals and patches persist under HQ's `.config/delegation` and run receipts under `runs`. Inspect and clean up retained clones under the worktree root's `.hq-delegation` manually when finished.

## When this is worthwhile

Choose separate workers for independent paths with a stable interface. Use one session if the jobs share files or integration and review cost more than the parallel time savings. The original eight- and six-minute research simulation saves at most six minutes before coordination. That estimate is not a measured improvement. Compare elapsed time, combined charges, rejected patches and integration rework against a similar single-session change.

Run `node --import ./test/setup.mjs --test test/delegation.test.mjs test/thread-a-evaluations.test.mjs` for the local fake-provider workflow and decision fixtures. No paid provider is needed.
