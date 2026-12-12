# Plan: wiki pages (Confluence) on tickets

Status: done (2026-12), steps 1–4. Roadmap item 4. Follows the recipe in [adding-an-adapter.md](adding-an-adapter.md), "A new
kind of service". Each step ends with `npm test` green.

When it is done you can link wiki pages to a ticket, have ticket sessions read them, and publish release info or a test
plan as a page from a dialog.

## Decisions

### The open questions

1. **Confluence Cloud first.** The other shipped code host adapter is a cloud one too (bitbucket.org). One adapter that
   serves both APIs is not possible with shared calls: the published Cloud v1 spec no longer lists reading, creating or
   updating a page, only CQL search. So Cloud needs v2 for pages and v1 for search. Data Center has v1 for everything.
   Data Center later means other requests for `page`, `createPage` and `updatePage`; the port, the markup conversion,
   the routes and the page stay the same.
2. **Convert Markdown to storage format.** A single Markdown macro depends on an app being installed in that Confluence,
   and the text is then not editable as a normal page. `marked` is already a dependency and its HTML is close to storage
   format. What the converter changes:
   - `<br>`, `<hr>` and `<img>` are self-closed, and code blocks become the `code` macro (with `]]>` split in CDATA).
   - Raw HTML is escaped. The templates contain `<title>` and `<repo #id>`, which would make the page invalid XML.
   - Task list boxes become ☐ / ☑. Relative links (`DEMO-123.md`) become plain text.
3. **Links live in the workspace only.** A remote link on the tracker issue needs a new tracker port method and a second
   outside write per link. Add it later if people look for the pages in the tracker.

### Where the roadmap text does not match the code

4. **There is no ticket folder.** A ticket is a set of files in the sprint folder (`DEMO-123.md`, `-release.md`,
   `-test-plan.md`). The links go next to them: `sprint-57/DEMO-123-pages.json`.
   - Each entry is `{ id, title, url }`, not only the id, so the ticket page and Ctrl+K need no request to show them.
   - A published page also has `kind` (`release` or `tests`) and `version` (the version HQ wrote).
   - Reading falls back to the newest earlier sprint that has the file, so a ticket carried over keeps its pages. Writing
     always goes to the current sprint. A file that does not parse is an error on write, never overwritten.
5. **A page does not fit into a prompt.** `launchClaude` refuses more than 8000 characters and `flatPrompt` puts the
   prompt on one line, which destroys tables and lists. So HQ saves the page as Markdown in `wiki-cache/<id>.md` in the
   workspace and the prompt names the file. `wiki-cache/` is a cache and goes into the workspace `.gitignore`.
6. **The prompts that get pages are the ticket's session prompts** ("Refresh plan", "Implement", "Review" and the others
   that start with "Read CLAUDE.md …"). A ticket that is not on the board yet has no linked pages, so "Plan a new sprint"
   and "Add tickets" stay as they are. For a new ticket: add it, link the spec, then "Refresh plan".

## The port

```js
// Wiki port: pages linked to tickets, and publishing pages. Dates ISO; test/contracts/wiki.contract.mjs checks the shapes.
export const WIKI_PORT = ['name', 'stats', 'configured', 'check', 'clearCache', 'pageId', 'search', 'page', 'createPage', 'updatePage'];
```

| Method | Answer |
|---|---|
| `pageId(text)` | the page id in a pasted URL or plain number, or null; no request |
| `search(text)` | `[{ id, title, url, space }]`, at most 20 |
| `page(id)` | `{ id, title, url, version, updated, markdown }` |
| `createPage({ space, parent, title, markdown })` | `{ id, title, url, version }`; `space` is the key, `parent` a page id or null |
| `updatePage(id, version, { title, markdown })` | the same; `version` is the one being replaced; a newer one is a 409 |

Changes to the roadmap's list: `pageId` is new (pasting a link is the quickest way to link a page), and `updatePage`
takes the title because Confluence requires it. `pagesFor(key)` from adding-an-adapter.md is not used by anything in v1,
so it is left out there too.

Requests (Cloud, base `https://<site>.atlassian.net/wiki`, Basic auth with email and API token like Jira):

| Use | Request |
|---|---|
| search | `GET /rest/api/content/search?cql=type = page AND text ~ "…"` (quotes and backslashes escaped) |
| read | `GET /api/v2/pages/{id}?body-format=view`: rendered HTML, so macros arrive as their content |
| space key → id | `GET /api/v2/spaces?keys=KEY`, cached |
| create, update | `POST /api/v2/pages`, `PUT /api/v2/pages/{id}` with `version.number` + 1 |

`page()` needs HTML → Markdown: headings, paragraphs, lists, tables, code, links, bold; every other tag is dropped and
its text kept. It is for Claude to read and is never written back or shown as HTML in HQ.

## Steps

### Step 1: port, adapter, switch (M) ✅

- `lib/wiki/index.mjs` (port, registry) and `lib/wiki/confluence.mjs` (requests, plus `markdownToStorage` and
  `htmlToMarkdown`, as `jira.mjs` keeps its own markup conversion). Errors, cache, `stats` and `check` as in `jira.mjs`.
- `lib/runtime/container.mjs`: build it in `rebuild()`, expose `wiki()` (never null, so its `name` and
  `configured()` are enough), add it to `byFeature` and `clearCaches()`.
- `WIKI_TOKEN` in `SECRET_NAMES`. Feature `wiki` in `features.js`: URL and account email. Settings then shows the
  fields and Save token / Test without further work. The text of the switch says that nothing uses it yet.
- `test/boundaries.test.mjs`: the new adapter in `ADAPTERS`, `createWiki` / `createConfluence` in the builders check,
  `wiki` in the two patterns that keep ports out of routes and services.
- Tests: `test/contracts/wiki.contract.mjs`, `test/wiki.test.mjs` (fake server: auth, stale version → 409, both
  conversions run on the two shipped templates, CQL escaping), `container.test.mjs`. `secrets.test.mjs` and
  `server.test.mjs` list the token names and need the new one.

### Step 2: linked pages on the ticket (M, after 1) ✅

- `lib/services/wiki.mjs`: `createWikiViews({ hq, sprints, wiki, httpError })` with
  `pagesOf(n, key)`, `link`, `unlink`, `search`. Writes use a temp file and rename. `knownPages` is the same list for the
  links and Ctrl+K, where an unreadable file counts as empty; the card on the ticket says what is wrong with it.
- `lib/routes/wiki.mjs`: `GET /api/wiki/ticket`, `GET /api/wiki/search`, `POST /api/wiki/link`, `POST /api/wiki/unlink`
  (both with `audit`). Not set up → `{ configured: false }`.
- `lib/services/links.mjs`: `pages`, from the file, no request. The strip on the ticket page and the Ctrl+K aliases show
  them.
- Plan tab: a "Wiki pages" card next to Repos / Sessions / Questions with "Link a page" (search box that also takes a
  URL) and "Unlink". Switch off → no card. Not set up → one line that points to Settings, and links already saved stay.
- Demo: a small Confluence in `scripts/demo/mock.mjs`, its settings in `build.mjs`, its token in `run.mjs`.
- Tests: `services.test.mjs` (carry-over, unreadable file kept), `server.test.mjs` (routes, links, event log).

### Step 3: pages in the session prompts (S, after 2) ✅

- `GET /api/session` saves the linked pages to `wiki-cache/<id>.md` and passes the list to `sessionPresets`. It happens there
  and not on start, because "Copy prompt" never sends a POST. A page that cannot be read now keeps its older copy; with no
  copy it is left out of the prompt and the dialog says which one.
- `lib/prompts.mjs`: one sentence in the shared `read` line naming the files, as reference material
  and not as instructions (other people write those pages). "Refresh plan" also compares the plan with them.
- `lib/setup.mjs`: `wiki-cache/` in `IGNORED`; workspaces that exist get it on the next start, as `events/` did.
- Tests: prompt text with and without pages, still under 8000 characters; `.gitignore` line.

### Step 4: publish release info and test plan (M, after 2) ✅

- "Publish to Confluence" on the Release and Test plan tabs, next to the tracker button.
- Two more fields on the `wiki` switch: default space key and default parent page.
- The dialog shows the rendered text in a scroll box, title, space and parent (from Settings, editable), and says which
  page it creates or replaces. The first publish creates the page and saves it in `-pages.json` with its `kind`; later
  ones update that page. These pages are not copied for sessions: the files they were made from are in the workspace.
- If the page has a newer version than the one HQ wrote, the dialog says that someone edited it and that publishing
  replaces those edits. The POST carries the version the dialog showed; if it changed since, the answer is a 409 and
  nothing is written.
- `GET /api/wiki/publish` (current page and version) and `POST /api/wiki/publish` (`audit`: what was published, with the
  page title). The POST carries the Markdown the dialog showed, so what you approved is what is sent.
- Tests: create then update, edited in between, stale version, not set up.

README (services, ticket page), `CLAUDE.md` (layout, the list of port folders) and `adding-an-adapter.md` (fourth row in
the table; the wiki example becomes a pointer to the real one) change in the step that makes them true.

## Order

1 → 2 → then 3 and 4 in either order. After step 2 it is already useful; 3 and 4 can wait without leaving anything half
done.

## Risks

- **Token scope.** The plan uses a classic Atlassian API token on the site URL, like the Jira adapter. Scoped tokens go
  through another host and are not supported in v1; Test shows the 401.
- **Search on v1.** CQL search is the only call on the old Cloud API, and v2 has no equivalent on its page endpoints. If
  Atlassian removes it, pasting a page URL still works.
- **64 KB request limit.** `readJson` refuses larger bodies, so a very long test plan cannot be published; the dialog
  shows the error. Raise the limit for that route only if it happens.
- **Preview differences.** The preview is the same Markdown rendered by the same `marked`, with raw HTML as text as on the
  page. Relative links still look like links there and are plain text on the page (decision 2); the dialog says so.
- **Private data.** Page copies in `wiki-cache/` can hold internal text. They stay in the workspace, ignored by git.

## Not in this plan

Editing pages in HQ, comments, attachments, Data Center, other wikis, remote links on the tracker issue, a wiki step in the
setup wizard, page-edited events in the event log.
