# Adding an adapter

Sprint HQ talks to outside systems through **ports**: one folder per kind of service, with an `index.mjs` that lists the
methods every adapter has, a registry of adapters, and a conformance kit in `test/contracts/` that every adapter's test
runs. Three kinds exist today:

| Kind | Folder | Port (method list) | Registry | Kit | Adapter |
|---|---|---|---|---|---|
| Issue tracker | `lib/tracker/` | `TRACKER_PORT` | `TRACKERS` | `tracker.contract.mjs` | `jira.mjs` |
| Code host | `lib/code-host/` | `CODE_HOST_PORT` | `CODE_HOSTS` | `code-host.contract.mjs` | `bitbucket.mjs` |
| CI | `lib/ci/` | `CI_PORT` | `CI_SERVERS` | `ci.contract.mjs` | `jenkins.mjs` |

The rules (also in `CLAUDE.md`): only the folder's `index.mjs` imports an adapter, only `lib/runtime/container.mjs`
creates one, routes and services reach it through `app.services` / the getters they are given, and nothing else knows
which vendor is in use. `test/boundaries.test.mjs` checks the imports.

## A new vendor for an existing kind

Example: GitLab as a code host.

1. **The adapter.** `lib/code-host/gitlab.mjs` exports `createGitLab(config)` returning an object with every method in
   `CODE_HOST_PORT`, in the shapes and states the comment at the top of `index.mjs` describes (PR states `OPEN | MERGED |
   DECLINED | SUPERSEDED`, build states `SUCCESSFUL | FAILED | INPROGRESS | STOPPED`). Map the vendor's words to these;
   the page and the event log only know these.
   - No credentials → `configured()` is false and nothing calls the network (`stats.requests` stays 0).
   - Errors carry `status`: 409 for "not set up / token rejected", 502 for "the service failed". The message never
     contains the token, a header or a response body.
   - Keep a small cache with a TTL and a `clearCache()`, like the other adapters, and count requests in `stats`.
   - `{ fresh: true }` as the last argument (`branchStatus` and `openPrs` here; `lastBuild` for CI, `activeSprint` for a
     tracker) skips the cache, waits for the new answer and caches it for the pages. A failed fresh request is reported
     to the caller; for a code host and CI the pages keep the last good answer.
   - When only some builds of a branch could be read, `branchStatus` adds `buildsError` (the message), so the event log
     does not take the missing ones for a change.
2. **Register it.** Add `gitlab: { label: 'GitLab', create: createGitLab }` to `CODE_HOSTS` in `lib/code-host/index.mjs`.
3. **Test it.** `test/gitlab.test.mjs` starts a fake server with `node:http` (see `test/bitbucket.test.mjs`), tests what is
   special about the vendor, and runs the kit: `codeHostContract('GitLab', { create, auth, … })`.
4. **Choose it.** Today the container builds Bitbucket and Jenkins by name and the tracker by `tracker.type`. For a new
   code host or CI vendor add a `type` field the same way: a `select` field in the service's entry in
   `public/shell/features.js`, read in `rebuild()` in `lib/runtime/container.mjs`. (Architecture step 4, module
   manifests, replaces this with settings declared by the adapter itself.)
5. **Token.** A new secret name goes into `SECRET_NAMES` in `lib/secrets.mjs` and into the feature's `secret` entry in
   `features.js`; the container reads it from the token file and hands it to `create…()`. Nothing else reads it.

`npm test` must pass: your adapter's test, the kit, and the boundary test.

## A new kind of service

Example: a wiki (Confluence first), for linking pages to tickets and publishing release info.

1. **The port.** `lib/wiki/index.mjs`:
   ```js
   // Wiki port: pages linked to tickets, and writing pages. Dates ISO; test/contracts/wiki.contract.mjs checks the shapes.
   import { createConfluence } from './confluence.mjs';

   export const WIKI_PORT = ['name', 'configured', 'clearCache', 'stats', 'check', 'search', 'page', 'pagesFor', 'createPage', 'updatePage'];
   export const WIKIS = { confluence: { label: 'Confluence', create: createConfluence } };
   export const createWiki = ({ type = 'confluence', ...config } = {}) => WIKIS[type]?.create(config) ?? null;
   ```
   Decide the shapes before writing the adapter (a page is `{ id, title, url, updated, space }`, `pagesFor(key)` finds
   pages that mention a ticket key) and write them in the comment at the top.
2. **The adapter and its kit.** `lib/wiki/confluence.mjs` (Cloud REST v2 and Data Center REST, token as Basic or Bearer
   like Jira), `test/contracts/wiki.contract.mjs` (copy the structure of `tracker.contract.mjs`: one test without
   credentials, one with), and `test/wiki.test.mjs` against a fake server that runs the kit.
3. **The container.** Build it in `rebuild()` when its feature is on, expose `wiki: () => wiki`, add it to `byFeature` so
   Settings > Test works, and to `clearCaches()` and `status()`.
4. **The switch.** A `wiki` entry in `public/shell/features.js` (group `service`, URL and user fields, `WIKI_TOKEN`
   secret). Routes that use it answer `{ configured: false }` when it is off or not set up, and the page shows how to set
   it up.
5. **Use it.** Through a service that gets `wiki` as a getter: fill `pages` in `lib/services/links.mjs`, and let the
   observer record `page.edited` for linked pages if that is wanted.
6. **Writes behind a dialog.** Creating or updating a page shows the page text in a dialog first, and the route has
   `audit: ctx => text` so it lands in the event log.

Chat and calendar follow the same recipe when their first adapter is wanted. Do not add a port without an adapter, and
do not share one "generic registry" helper between the kinds: each `index.mjs` is a few lines and reads better alone.
