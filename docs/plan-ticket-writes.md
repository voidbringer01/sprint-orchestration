# Plan: create and edit tickets from HQ

Status: step 1 is in the code (2026-12), not tried on a real Jira yet. Issue [#5](https://github.com/voidbringer01/sprint-orchestration/issues/5). Extends the tracker port; see
[adding-an-adapter.md](adding-an-adapter.md). Starts from `main` after #34. Each step ends with `npm test` green and is useful without the next one.

When it is done you can create a sub-task or a bug from a ticket's page, fix its description and log work on it, each from
a dialog that shows what is sent.

## Decisions

### The open questions

1. **"Create bug" is prefilled from the failing test case.** The test plan has the columns Case, Steps and Expected, so
   HQ fills the summary and those two parts. What really happened is not in the table, so "Actual" stays empty for you.
   One bug per case: with several ❌ the dialog has a list to pick from.
2. **Required fields: show the tracker's own error.** HQ asks Jira only for the issue types of the project. If a project
   needs a custom field, Jira refuses and names the field; the dialog stays open with your text. Asking for the fields
   first would only say the same earlier, because v1 cannot fill custom fields anyway.

### Where the proposal does not match Jira or the code

3. **The description is edited in the tracker's own markup, not in Markdown.** This is the one real change to the issue's
   scope. Jira answers with wiki markup, and HQ can only convert the other way. Running wiki markup through
   `markdownToWiki` breaks it: a numbered list (`# first`) becomes a heading. So the dialog shows the text as Jira has it
   and sends it back unconverted. New tickets and work log comments are written in Markdown, as comments are today.
4. **Saving a description can lose content on Jira Cloud.** Cloud stores another format (ADF), and Atlassian calls the
   conversion to and from wiki markup lossy. Before the dialog opens, HQ reads the ADF too and lists every kind of block
   that is not plain text, lists, tables, code or quotes ("mention, media, panel"). Then the dialog has a warning, a red
   button and a link to edit it in Jira. Data Center stores wiki markup, so nothing is lost there.
5. **No overwriting of someone else's edit.** The dialog gets a `version`, a hash of the text. On save HQ reads the
   description again and answers 409 if it is another one. Jira's `updated` date does not work for this: every comment
   changes it. A change between that read and the save is not caught.
6. **A bug is not a child of the ticket.** Only sub-task types get `parent`; for a bug Jira would read it as the epic.
   Links between issues are not in v1, so the description ends with "Found while working on DEMO-123", which Jira shows as a link.
7. **`createIssue` and `issueTypes` take the project.** The issue leaves it out, but `sprints(project)` already works that
   way, and the Product workspace (#1) creates tickets without a ticket to start from.
8. **A timeout is not a "no".** After 15 seconds without an answer Jira may have created the ticket. Today the dialog would
   show only "aborted due to timeout". All writes, also the existing comment and status, get the text that Bitbucket's have:
   check before you try again. They also clear the cache in that case. A 502 or 504 from a proxy counts as no answer too. When
   the request never left (wrong URL, no connection), the error says that nothing was changed, and why.

## The port

The new methods are optional, like `mentions`: an adapter has them when its `capabilities` say so, and the page hides the rest.

| Capability | Method | Answer |
|---|---|---|
| `create` | `issueTypes(project)` | `[{ id, name, subtask }]` |
| `create` | `createIssue({ project, type, parent, summary, description })` | `{ key, url }`; `type` is an id, `parent` a key or null, `description` Markdown |
| `describe` | `description(key)` | `{ text, markup, loses }`; `markup` is the name of the format, `loses` what saving may remove |
| `describe` | `updateDescription(key, text)` | nothing; `text` is in that format |
| `worklog` | `addWorklog(key, { started, seconds, comment })` | nothing; `started` is an ISO time, `comment` Markdown. Same as in [plan-work-log.md](plan-work-log.md) |

Requests (Jira, REST v2, the same on Cloud and Data Center unless noted):

| Use | Request |
|---|---|
| issue types | `GET /rest/api/2/issue/createmeta/{project}/issuetypes`, cached. The older `createmeta` is deprecated on Cloud and removed in Data Center 9 |
| create | `POST /rest/api/2/issue` with `project`, `issuetype: { id }`, `summary`, `description`, `parent: { key }` |
| description | `GET /rest/api/2/issue/{key}?fields=description`, never cached |
| Cloud or not | `GET /rest/api/2/serverInfo` → `deploymentType`, cached |
| ADF (Cloud only) | `GET /rest/api/3/issue/{key}?fields=description` |
| save description | `PUT /rest/api/2/issue/{key}` with `fields.description` |
| work log | `POST /rest/api/2/issue/{key}/worklog`; `started` needs `+0000` at the end, not `Z` |

## Steps

### Step 1: create in the port (S) ✅

- `lib/tracker/jira.mjs`: `issueTypes`, `createIssue`, and one `write()` for all writes (decision 8).
- `markdownToWiki`: numbered lists (`1.` → `#`). Test steps are usually numbered, and today they arrive as plain text.
  Jira counts every list from 1, so a list that starts at another number stays text.
- `lib/tracker/index.mjs`: the optional methods in the comment at the top. The IssueTracker row in `docs/architecture.md`.
- Tests: `tracker.contract.mjs` checks each capability only when it is true, and `auth` missing → 409 without a request.
  `tracker.test.mjs`: the body for a sub-task and for a bug, both answer shapes of the issue types, Jira's message
  for a required field, no answer in time.

### Step 2: "New sub-task" and "Create bug" (M, after 1)

- `lib/parse.mjs`: `failedCases(md)` → `[{ id, title, steps, expected }]`, from `tables()`.
- `lib/services/tracker.mjs`: `createDraft(t)` (types, failed cases) and `create(t, b)`. The server works out project and
  parent itself. 400 for a type the project does not have, a sub-task of a sub-task, or a summary that is empty or over
  255 characters. `ticket(t)` also answers with the `capabilities`.
- `lib/routes/tracker.mjs`, scope `ticket`: `GET /api/tracker/create` (not set up → `{ configured: false }`) and
  `POST /api/tracker/create` with `audit`: `Created DEMO-4160 in Jira: Export fails for empty orders`.
- Page: a card with the tracker's name in the Plan tab, next to "Wiki pages", with "New sub-task" and "New bug". The
  header has enough buttons already. "Create bug" also on the Test plan tab when a case failed.
- One dialog for both: project and parent (read-only), type, summary, description, and the failed case if there is one.
  Afterwards a second dialog shows the new key as a link, because a toast is gone after 4 seconds.
- Demo: the new requests in `jira()` in `scripts/demo/mock.mjs`.
- Tests: `parse.test.mjs` (several tables, no ❌), `services.test.mjs` (the 400s, the parent), `server.test.mjs` (not set up).

### Step 3: "Edit description" (M, after 1 for `write()`)

- `description` and `updateDescription` in the adapter and the kit; `description(t)` and `describe(t, b)` in the service,
  which makes and compares the `version`. An empty text is a 400: clearing a description is done in the tracker.
- `GET` and `POST /api/tracker/description`, with `audit`: `Changed the description in Jira`.
- "Edit description" on the card. The dialog names the format and shows the warning from decision 4. After a 409 it stays
  open, so you can copy your text before opening it again.
- Tests: text goes back unchanged, changed in between → 409 and no `PUT` sent, ADF with a mention, Data Center without the v3 request.

### Step 4: "Log work" on the ticket (S, after step 1 of the work log plan)

- [plan-work-log.md](plan-work-log.md) (#8) already plans `addWorklog`, `worklogs`, the service's `log(t, b)` with its limits and
  `POST /api/tracker/worklog`. This step uses them and adds no second version. If this step comes first, it builds those
  parts as described there, and that plan then starts from them.
- "Log work" on the card: start, hours in steps of 0.25, comment. The dialog says that Jira also lowers the remaining
  estimate, which is its default.

README ("Issue tracker") and the text of the `tracker` switch in `features.js` change in the step that makes them true.

## Order

1 → 2, then 3 and 4 in either order. #1 needs only step 1. #8 needs nothing from here.

## To check on a real Jira

- Step 1: the answer of the issue types on Data Center. The Cloud spec says `issueTypes`; I expect `values` there but
  could not confirm it.
- Step 3: which blocks really get lost on Cloud. If panels and mentions survive, take them off the warning; a
  warning on every ticket is soon ignored.

## Risks

- **New tickets do not show up on the board.** HQ does not set assignee or sprint, so a bug lands where the project puts
  it, and "Board vs tracker" does not list it. The dialog says so; "Add ticket" takes its key.
- **Lost formatting in a description.** The worst case here. Guards: decisions 4 and 5. The issue's history in
  Jira keeps the old text.
- **64 KB request limit.** `readJson` refuses a larger description; the dialog shows the error.

## Not in this plan

Custom fields, assignee, sprint, links between issues, attachments, editing the summary, Markdown for existing
descriptions, work log suggestions (#8), and creating tickets outside a ticket's page (#1).
