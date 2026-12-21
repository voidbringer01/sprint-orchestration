# Competitive implementation (#199)

The blind CSV trial supported building a manual comparison. Both versions passed four fixtures. The reviewer chose B, the streaming version, with one outstanding row compared with 50,000 for collection. This measures backlog. One untimed review with zero provider spend cannot establish a productivity gain.

## Run a comparison

1. In Settings → Agents, enable Claude Code, background runs and Competitive implementation. Set a positive write limit. The feature defaults off. Only a confirmed manual start sends prompts.
2. Open an in-progress ticket's Repos tab. Choose a clean linked ticket worktree with a supported npm or Maven test task. Enter two approaches, such as streaming CSV rows and collecting them in memory. Both writers receive the same plan and test plan.
3. Preview both prompts, the starting commit, the test command and the two run limits. Start only if the repository and prompts are trusted. Both background slots must be free and both ceilings must fit the remaining ticket and daily budgets. An unknown successful run cost holds the full limit for budgeting. HQ shows unknown combined spend if either receipt is missing or unreliable.
4. Open the randomized A/B review. Inspect the patches for correctness, unnecessary complexity and changes to the acceptance checks. Known test files, build inputs and directly named scripts are guarded, but arbitrary test dependencies cannot be recognized reliably. Approach names, folders and individual costs appear after the decision. The code itself or inspecting local files can reveal the approach.
5. Confirm tests only after inspection. HQ replays each eligible patch in a fresh temporary clone of the starting commit, runs the same task with a five-minute limit and removes the test copies. Ignored files in the writers' folders stay behind. Scripts and plugins have your OS permissions. No dependency install is performed. Projects that require an existing node_modules directory may fail in fresh clones. Verify unfamiliar code separately before executing it.
6. Choose a passing option or neither and optionally record why. Apply is a separate confirmation. It checks the original worktree, commit, plan, test command and reviewed patch, then leaves uncommitted changes. No automatic commit, push, PR or merge occurs.

## Evidence and recovery

HQ records elapsed wall time from opening review through the decision, including test time and pauses. For repeated trials divide accepted decisions by total review hours, including rejected trials. Report combined spend alongside that rate and flag unknown costs. Compare with similar single-writer work before judging value.

The latest decision is under HQ's `.config/competitions` by ticket. A new start archives the previous decision there. Independent local clones under `.hq-comparisons` in the worktree root have no origin remote. Keep these and local run receipts private. They contain prompts and code. Clones are retained for inspection and require manual cleanup after use. If interrupted, check Runs and confirm processes stopped before choosing neither and starting again.

Run `node --import ./test/setup.mjs --test test/competition.test.mjs` for a fake-provider walkthrough with real Git and npm. Run `node scripts/export-trial.mjs --review` for the original zero-spend CSV comparison. Labels are randomized for every trial.
