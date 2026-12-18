# Repositories (local)

**One repo root: `{{REPOS_ROOT}}`.** Every repo is a direct subfolder `{{REPOS_ROOT}}\<repo>`. Worktrees:
`{{WORKTREES_ROOT}}\{{PROJECT}}-<key>-<repo>`. Sprint HQ also finds repos in the root that are not listed here.

**Base branch = `{{BASE}}`** unless a row says otherwise.

Optional task columns apply to **Ticket → Repos → Run task**. A blank cell detects a root npm script (test:ci before test, lint, build) or Maven (test, package). Use a dash to disable a task. Set an explicit command for mixed projects. Supported forms are `npm run test:ci`, `mvn -B verify` and `mvn -B checkstyle:check`. Maven accepts test, package, verify or a plugin:goal, with optional -B. Review the worktree and run only trusted projects.

| Repo | Path | Base | What it is | Test | Lint | Build |
|---|---|---|---|---|---|---|
