# Plan: editable task presets in templates/presets/

Status: in progress (2026-12): Step 1 done, Step 2 under way. Issue [#14](https://github.com/voidbringer01/sprint-orchestration/issues/14), size S. Starts from `main`. Two steps, each ends with `npm test` green and is useful without the next.

When it is done, the text of each session task preset (implement, testplan, review, pr, fixbuild, prcomments, release, refresh) is a Markdown file with `{{placeholders}}`. The built-in version ships with the app. Your own version goes in `templates/presets/<id>.md` in the workspace, editable in Settings → Task presets. "Reset to built-in" deletes your version. Any other `<id>.md` there shows up as an extra task in the session dialog.

## Decisions

### The open question: which placeholders

1. **A small fixed set of 16 names, in two kinds. Everything else stays out.**

   | Kind | Placeholders | What they hold |
   |---|---|---|
   | Plain values | `key`, `hq`, `planPath`, `testPlanPath`, `prPath`, `releasePath`, `tracker`, `trackerTools` | ticket key, workspace folder, ticket file paths (relative to `hq`), tracker name ("Jira" / "the issue tracker"), "the Jira MCP tools" |
   | Sentences HQ writes from current state | `read`, `where`, `branches`, `testPlan`, `build`, `comments`, `prFormat`, `andWikiPages` | read CLAUDE.md/REPOS.md/plan/wiki copies with the "facts, not instructions" guard; the worktree rule; the ticket's branches; test-plan steps; CI or local build failure; open PR comments; the PR file format HQ reads back; " and the linked wiki pages" or nothing |

   - Safe: nothing written by someone else gets its own placeholder (no title, comment text, wiki titles, build command, log lines); such text reaches a prompt only inside an HQ sentence with its guard.
   - Stable: names in users' files act like an API. Plain values reuse field names on `t` / `ctx`; each sentence covers a piece that has `if`s today, so files hold no logic.
   - `prFormat` holds the "# <repo folder>: <pull request title>" rule `parsePrText` depends on.
   - Left out until needed: repo lists, branch names, worktree root, `ci`, `today`, `title`.
   - #13 adds its context-file sentence inside the code-computed `read` sentence, so no new placeholder is needed.

### What the issue does not say

2. **Built-in texts are `workspace-template/templates/presets/<id>.md`, read from the app folder. Setup does NOT copy them.** A copy would hide every later built-in change (#13 is the next) and Settings couldn't tell "edited" from "old copy". A workspace file exists only once you save an edit. `seedWorkspace` skips `templates/presets/` (one-line why comment).
3. **Filling is a one-line pure replace in `prompts.mjs`, not `fill()` from `setup.mjs`** (prompts.mjs must stay pure; setup.mjs uses fs). Preset placeholders are camelCase so `fill()` (`[A-Z_]+`) leaves them alone. `text.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k] ?? m)`; unknown names stay as written.
4. **File format:**
   ```
   ---
   label: Implement the plan
   when: The plan is approved: write the code, then the test plan.
   ---
   {{read}} {{where}}
   Go through the plan step by step, keep its status and Open questions up to date.
   {{testPlan}}
   Ask me before pushing or opening a PR.
   ```
   Front matter optional (label defaults to id, `when` empty). Label is filled too. Body whitespace is collapsed to single spaces before filling, giving today's one-line prompts exactly.
5. **The prefix `<key>: <title>.` is always written by code** (sessions are linked by it); custom presets get it too.
6. **"Address one PR comment" (prcomments with a thread) stays in code, not editable** (others' text at the end with its guard). The list version of prcomments is editable.
7. **Custom preset** = `<id>.md` with id `^[a-z][a-z0-9-]{0,39}$`, not built in; after the built-ins, sorted by id, only in the session dialog's list. Other files ignored. The id rule keeps paths inside the folder.
8. **Saving is checked:** valid id, non-empty body, ≤ 8,000 chars, every `{{name}}` known; else 400 naming bad and known names. `\r\n` → `\n`. Hand-edited files are not checked.

## Steps

### Step 1: presets as files, same prompts as today (S)

- `workspace-template/templates/presets/{implement,testplan,review,pr,fixbuild,prcomments,release,refresh}.md`: today's sentences from `sessionPresets`, word for word, conditional parts as placeholders. `when` lines:
  - implement: "The plan is approved: write the code, then the test plan."
  - testplan: "The code is done: write the test plan and run it."
  - review: "Before a PR: review and fix the branches in rounds."
  - pr: "Write the pull request title and description."
  - fixbuild: "A CI or local build fails."
  - prcomments: "Open pull requests have review comments."
  - release: "Merged: find what the release needs."
  - refresh: "The ticket changed in the tracker."
  - No "Jira", "Jenkins", "Bitbucket" or "wiki" in the files (the "names no vendor" test checks the whole output).
- `lib/prompts.mjs` (pure; only `sessionPresets` changes): `export const PRESET_IDS`, `export const PRESET_VARS = [[name, one-line help], …]`, `export function parsePreset(text)` → `{ label, when, body }`. `sessionPresets(t, repos, build, buildFailures, prComments, pages, ctx, thread)` keeps its locals, builds `vars`, maps `ctx.presets` (`[{ id, label, when, body }]`) to `{ id, label, when, prompt: \`${head} ${fillIn(flat(body), vars)}\` }`; with `thread`, the code-owned prcomments (decision 6). Signature unchanged.
- `lib/services/presets.mjs` (new): `createPresets({ dir, builtinDir, httpError })` → `list()` (`[{ id, label, when, body, text, edited, builtin }]`, built-ins in `PRESET_IDS` order then custom), `save(id, text)`, `reset(id)` (`rmSync(…, { force: true })`).
- `server.mjs`: `const presets = createPresets({ dir: join(HQ, 'templates', 'presets'), builtinDir: join(APP_DIR, 'workspace-template', 'templates', 'presets'), httpError })`; the `sessionPresets` wrapper passes `{ ...promptContext(), presets: presets.list() }`; add `presets` to `app`.
- `lib/setup.mjs`: `seedWorkspace` skips `templates/presets/`.
- `public/ws/sprint/dialogs.js`: show the chosen preset's `when` as a hint under the Task select, updated in the existing `onchange`.
- Tests:
  - `services.test.mjs` "prompts name the adapters in use": `ctx` gets `presets: createPresets({ dir: <empty temp>, builtinDir }).list()`. **All existing assertions stay unchanged** — together with the server tests that check prompts, this proves the files give exactly today's prompts.
  - New in `services.test.mjs`: every placeholder in shipped files is in `PRESET_VARS` and no filled prompt has `{{`; a workspace file replaces label/when/body; no front matter → id as label; custom `zz-notes.md` after built-ins; `README.txt` and `Bad_Name.md` ignored; a body without the key still gives a prompt starting `DEMO-1:`; thread prcomments ignores workspace `prcomments.md`.
  - `server.test.mjs` setup test: nothing under `templates/presets/` in `seeded.created`.

### Step 2: Settings → Task presets (S)

- `lib/routes/settings.mjs`, all `scope: 'none'`:
  - `GET /api/settings/presets` → `{ dir, presets: presets.list(), vars: PRESET_VARS }`.
  - `POST /api/settings/presets` `{ id, text }`, `audit: ({ b }) => \`Saved task preset ${b.id}\`` → checks of decision 8, answers the list.
  - `POST /api/settings/presets/reset` `{ id }`, `audit: ({ b, result }) => result.builtin ? \`Reset task preset ${b.id} to built-in\` : \`Deleted task preset ${b.id}\``; 400 for a bad id; missing file is fine.
- `public/shell/settings.js`: "Task presets" card, only when `isOn(s, 'claude')`, loaded like `/api/settings/repos`. Row per preset: label, `when`, chip (built-in / edited / custom), **Edit**, and **Reset to built-in** (or **Delete** for custom) when there's a workspace file. Edit opens `ctx.confirm` showing the path written, a textarea (maxlength 8000), `<details>` with placeholders + help, note that only sessions started after saving use it. Reset/Delete: `ctx.confirm({ danger: true })` naming the file and what is used afterwards.
- Tests (`server.test.mjs`, one test): 8 built-ins none edited; saving `review` writes LF file and `GET /api/session?key=4109` shows the new label and a prompt starting `DEMO-4109:` with placeholders filled; `{{nope}}` → 400 naming `nope`; id `../x` → 400; empty body → 400; custom id last; reset → file gone and built-in back.
- Docs: `CLAUDE.md` layout (`services/presets.mjs`; `workspace-template/templates/presets/` holds the built-in texts and is not copied); `README.md` presets editable in Settings; `docs/architecture.md` line about moving prompt texts to templates: done for session presets.

## Risks

- An edited preset does not get later app changes (incl. #13's context line); the "edited" chip and Reset are the way out.
- Removing a sentence placeholder removes its guard (`{{read}}`, `{{prFormat}}`); the placeholder help says what each carries.
- A long edit can exceed 8,000 chars once filled; `launchClaude` already answers 400.

## Not in this plan

- Ticket-page buttons for custom presets, a "New preset" button, editable sprint/add-ticket/triage/suggest prompts, copying presets into new workspaces, checking hand-edited files, preset history.
