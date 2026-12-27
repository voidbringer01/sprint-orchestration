# Sprint HQ workflows

## Ship it

When the user says "Ship it" or "/ship", follow this workflow for the current change only.

1. Inspect the branch, diff and existing PR. Preserve unrelated work. Run npm test (includes lint). For UI changes run npm run verify:ui and inspect the relevant PNGs. Fix regressions and rerun failed checks.
2. Commit only intended changes, push the topic branch and open or update its PR. Include test results, limitations and relevant issue links. Never push directly to the default branch.
3. Check reviews and available checks. Address actionable findings in scope and repeat verification. Report the PR link, head, results and any blockers. Wait for explicit merge approval.
4. After approval, recheck the head and required checks. Merge only the approved revision. Update linked trackers for completed work, remove only the merged topic branch if safe, and report the result. Respect any narrower user instructions.

## Dogfooding and self-improvement reviews

Read local aggregate usage with node scripts/usage-weekly.mjs from this checkout. Use the live Sprint HQ workspace via HQ_WORKSPACE or HQ_DIR, never a demo or test fixture. For daily reviews add --day=YYYY-MM-DD for the requested Budapest calendar day, never attribute weekly totals to a day. If unavailable, report the coverage gap. Never expose raw events or attempt IDs.
