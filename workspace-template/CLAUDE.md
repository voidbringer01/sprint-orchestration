# Sprint HQ workspace — {{PROJECT}}

This folder is the planning workspace for {{PROJECT}} sprint work. Sessions start **here**; code lives in the
repos listed in [REPOS.md](REPOS.md). Nothing in this folder is product code.

## Layout

```
sprint-<N>/
  README.md                  sprint board: tickets, status, repos, branch
  {{PROJECT}}-<key>.md             one plan per ticket (template: templates/ticket-plan.md)
  {{PROJECT}}-<key>-test-plan.md   test plan, written + executed after implementation (template: templates/test-plan.md)
  {{PROJECT}}-<key>-release.md     RELEASE INFO draft (template: templates/release-info.md)
templates/                   plan, test plan and release info templates
reviews/                     saved PR reviews
notes/                       Sprint HQ notes data
.config/                     Sprint HQ settings and encrypted tokens (git-ignored, never commit it)
REPOS.md                     where every repo lives locally + what it is
```

With the Kanban method (Sprint HQ Settings → How you work) there are no sprint folders: the one board is `board/`,
with the same files, and Sprint HQ moves the rows of old done tickets to `board/done-YYYY-MM.md` when you tidy the board.

## Working rules

- **One repo root: `{{REPOS_ROOT}}`.** Every repo is `{{REPOS_ROOT}}\<repo>`; worktrees are
  `{{WORKTREES_ROOT}}\{{PROJECT}}-<key>-<repo>`. Find a repo by its name there (or in REPOS.md); never clone or
  create a repo outside the root. A repo that is missing locally: clone it into the root{{CLONE_HINT}} and add it to REPOS.md.
- **Tickets** come from the issue tracker (project `{{PROJECT}}`). Refresh the ticket before acting on a plan; write
  changes in scope back into the plan file, not only in chat.
- **One plan file per ticket.** It must name every repo it touches, the branch name, the steps, and an
  `Open questions` section. Answered questions stay, marked `ANSWERED:` with the answer.
  Leave an answer marked `scope …` as it is: when Goal or Acceptance criteria change, HQ asks for it again.
- **Must exclude.** An indented `- Must exclude: <what>` line under an acceptance criterion names a result that is wrong even
  when the criterion is met. Follow it, and report it when you see it broken. The `VIOLATED` and `CLEAR` lines under it are
  the user's own checks: never write or change one.
- **Branch naming:** `{{FEATURE}}{{PROJECT}}-<key>` (bugs: `{{BUG}}{{PROJECT}}-<key>`), cut from `{{BASE}}`
  (or the repo's own main line where REPOS.md says so — check `git branch -r`).
- **Never work on a repo's currently checked-out branch.** For implementation use a worktree:
  `git -C <repo> worktree add {{WORKTREES_ROOT}}\{{PROJECT}}-<key>-<repo> -b {{FEATURE}}{{PROJECT}}-<key> origin/{{BASE}}`.
  For analysis, read `origin/{{BASE}}` (`git -C <repo> show origin/{{BASE}}:<path>`, `git -C <repo> grep <pat> origin/{{BASE}}`).
- Repos with their own `CLAUDE.md` / `.claude/`: read and follow them when working in that repo.
- **Test plan after implementation.** Analysis only lists what to cover (plan `Testing` section). Once the code is
  done, write `sprint-<N>/{{PROJECT}}-<key>-test-plan.md` from `templates/test-plan.md` and execute it: result per case,
  results log, failures fixed and rerun. A ticket goes to PR only with an executed test plan (cases that need a
  deployed environment may stay ⏳ until deployed). Every plan ends with these two steps.
  The file can be there before, with *Boundary cases* from HQ: the user confirmed their expected results, so run them but do not change those.
- Update `sprint-<N>/README.md` status when a ticket moves (planned → in progress → PR → done).
- **Commits name the ticket** (`{{PROJECT}}-<key> …`). Before a ticket moves to Done it needs a `RELEASE INFO:`
  comment in the tracker — rules and template in `templates/release-info.md`. Never a secret value.
- Commit plan changes in this folder (`git commit`) so the history shows how plans evolved.
