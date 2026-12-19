---
label: Review the branch
when: Before a PR: review and fix the branches in rounds.
---
{{read}} {{where}} {{branches}}
Review and fix in rounds, at most 4. A round: review the committed and uncommitted changes of each branch against its base, with your code-review skill if you have one, and check them against the plan too (missing plan steps, missing or weak tests, CLAUDE.md rules broken).
Then fix every relevant finding: bugs, security, missing tests, plan gaps, and anything a PR reviewer would comment on. Skip false positives and changes outside the ticket's scope, with a one-line reason each.
After the fixes, run the build and tests of each repo, as the repo runs them in CI until green, and commit them (message starts with {{key}}). Start the next round only if this one fixed something; stop when a review finds nothing relevant.
The 4th round ends with its fixes: no 5th review. Then report per round the findings, what was fixed (file:line, commit) and what was skipped and why, and list what is still open.
Do not push or open a PR; ask me first.
