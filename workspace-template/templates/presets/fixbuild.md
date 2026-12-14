---
label: Fix the failing build
when: A CI or local build fails.
---
{{read}} {{where}}
{{build}}
Reproduce the failure locally in the ticket worktree, find the root cause, fix it, and rerun until green. When several things fail for different reasons, give each to a subagent in parallel and check their fixes together. Report what failed and why; ask me before pushing.
