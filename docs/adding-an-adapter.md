# Adding an adapter

Sprint HQ talks to outside systems through **ports**: one folder per kind of service, with an `index.mjs` that lists the
methods every adapter has, a registry of adapters, and a conformance kit in `test/contracts/` that every adapter's test
runs. Six kinds exist today:

| Kind | Folder | Port (method list) | Registry | Kit | Adapter |
|---|---|---|---|---|---|
| Issue tracker | `lib/tracker/` | `TRACKER_PORT` | `TRACKERS` | `tracker.contract.mjs` | `jira.mjs` |
| Code host | `lib/code-host/` | `CODE_HOST_PORT` | `CODE_HOSTS` | `code-host.contract.mjs` | `bitbucket.mjs` |
| CI | `lib/ci/` | `CI_PORT` | `CI_SERVERS` | `ci.contract.mjs` | `jenkins.mjs` |
| Wiki | `lib/wiki/` | `WIKI_PORT` | `WIKIS` | `wiki.contract.mjs` | `confluence.mjs` (Cloud) |
| Calendar | `lib/calendar/` | `CALENDAR_PORT` | `CALENDARS` | `calendar.contract.mjs` | `ics.mjs` (subscription link, read-only) |
| Production logs | `lib/errors/` | `LOGS_PORT` | none, only Grafana | none, `test/errors.test.mjs` | `grafana.mjs` (read-only) |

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
   - Methods the comment calls optional come with a flag in `capabilities`. Leave both out when the vendor cannot do it;
     the page then hides the action.
   - For trackers, set `capabilities.sprints` to false to omit `sprints` and `activeSprint`. Set `capabilities.writes`
     to false to omit `statusChoices`, `transition` and `addComment`. Both flags default to true. Set `markdown` to true
     to render the issue body and comments on the ticket page. Each comment supplies `by`, `text` and `createdAt`.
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
6. **The demo.** A vendor the demo should show gets a fake in `scripts/demo/mock/<vendor>.mjs`, registered in `mock.mjs`, and its
   kit in `test/demo.test.mjs`. A new call in an adapter the demo already uses needs its mock answer in the same PR.

`npm test` must pass: your adapter's test, the kit, and the boundary test.

## An adapter kept outside the app

For a vendor that cannot be published with the app (an in-house tracker or wiki), keep the adapter in its own repo and
put it, or a link to it, in the workspace: `workspace/adapters/tracker/<id>.mjs` or `workspace/adapters/wiki/<id>.mjs`.
`workspace/` is git-ignored, so it never lands in this repo.

```js
// workspace/adapters/tracker/acme.mjs
export default { label: 'Acme', create: config => ({ /* every method in TRACKER_PORT */ }) };
```

- At start `lib/runtime/adapters.mjs` imports each file and adds it to `TRACKERS` / `WIKIS` under the file name. It then
  shows in Settings → Issue tracker → Tracker (or Wiki → Wiki); choose it there. A file that fails to load, or uses a
  built-in id, is skipped with an `[adapters]` warning in the server log. Restart HQ after adding or changing one.
- `create` gets the same config as the built-in adapter (`url`, `user`, `token`, and `board` for a tracker), with the
  token read from the token file by the container. The rules in step 1 above apply unchanged.
- Test it in its own repo with the kit from an HQ checkout, against a fake server as in step 3:
  `import { trackerContract } from '<hq>/test/contracts/tracker.contract.mjs'`, then `node --test`.
- It runs inside HQ with HQ's rights: put only adapters you trust there. The demo does not know about it.
- Steps of the ticket workflow load the same way, from `workspace/adapters/workflow/<id>.mjs`: see [workflow.md](workflow.md).

## A new kind of service

The wiki is the newest kind and the example to copy; [plan-wiki.md](plan-wiki.md) says why it looks the way it does.

1. **The port.** `lib/<kind>/index.mjs`: the method list, the registry and `create<Kind>()`, as in `lib/wiki/index.mjs`.
   Decide the shapes before writing the adapter and write them in the comment at the top. Only methods something uses.
2. **The adapter and its kit.** `lib/<kind>/<vendor>.mjs`, `test/contracts/<kind>.contract.mjs` (copy the structure of
   `wiki.contract.mjs`: one test without credentials, one with), and `test/<kind>.test.mjs` against a fake server that
   runs the kit. Add the adapter and its `create…` names to the lists and patterns in `test/boundaries.test.mjs`.
3. **The container.** Build it in `rebuild()` when its feature is on, expose a getter, add it to `byFeature` so
   Settings > Test works, and to `clearCaches()`.
4. **The switch.** An entry in `public/shell/features.js` (group `service`, its fields, its secret), and the secret's name
   in `SECRET_NAMES`. Routes that use it answer `{ configured: false }` when it is off or not set up, and the page shows
   how to set it up.
5. **Use it.** Through a service in `lib/services/` that gets the port as a getter.
6. **Writes behind a dialog.** The dialog shows what is written first, and the route has `audit: ctx => text` so it lands
   in the event log.

7. **The demo.** A fake in `scripts/demo/mock/` that answers every call, as in step 6 above.

Chat follows the same recipe when its first adapter is wanted. Do not add a port without an adapter, and
do not share one "generic registry" helper between the kinds: each `index.mjs` is a few lines and reads better alone.
