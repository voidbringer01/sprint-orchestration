# Plan: production errors, from log line to ticket

Status: built (2026-12), all three steps at once and without the trial of step 0, so the limits below have not been checked against real logs. Feature
research row 2, "Production error to fix". Where the code differs from the plan:

- **Louder** compares today with the busiest of the 14 days before (3 times that, at least 50 lines), not with 10 times the median: a weekly
  job would have been "much louder" every week.
- **New** means fewer than 3 lines in the 14 days before and at least 3 by now. A service without any log line in those days is shown too, with the
  sentence "HQ has no earlier logs of this service to compare with".
- The history of all errors of a look is asked, 20 per request. Alerts are always read; a failure there does not stop the logs.
- `LOGS_PORT` and `createLogs()` stand next to the Sentry port, instead of capabilities on one port. The routes are a group of their own.
- The prompt has the last 20 commits of the checkout, not the commits between two versions.
- Prometheus has its own, optional Explore link.
- The answer is kept per error and names its version. A newer version with the error is mentioned next to it.

When it is done, Today has at most one row for production: "New error in checkout". It opens one error with three buttons:
**Investigate**, **Create ticket**, **Not a problem**. HQ finds and filters errors with plain code. An agent runs only when you press Investigate.

## What we start from

- Logs are in OpenSearch, with separate fields for service, version and stack trace. Metrics are in Prometheus. Grafana reads both.
- It is not known whether any alert rules exist. The plan works without them.
- Production log text may go to an AI provider.
- HQ has a Sentry client that lists the errors of one release on Sprint review (`lib/errors/sentry.mjs`). It stays as it is.

## Decisions

### Connection

1. **One connection: Grafana.** A service account token with the Viewer role. By default a Viewer
   [can query every data source of its organization](https://grafana.com/docs/grafana/latest/administration/data-source-management/), so HQ needs no
   login for OpenSearch, Prometheus or Kubernetes.
2. **You set it up by pasting a link.** Open Explore in Grafana, make a query that shows your errors, copy the address. The address
   [holds the data source and the query](https://grafana.com/docs/grafana/latest/explore/get-started-with-explore/). HQ takes the URL, the data source and
   the query from it. Then you enter the token and the field names. A shortened link does not hold these; HQ says so.
3. **HQ sends a fixed set of reads.** `POST /api/ds/query` for logs and metrics, `GET` for alerts. The agent never gets the token or a way to query.
4. **No `kubectl`.** Restarts and out-of-memory kills are in Prometheus when kube-state-metrics runs
   ([pod metrics](https://github.com/kubernetes/kube-state-metrics/blob/main/docs/metrics/workload/pod-metrics.md)), and the logs of a crashed container are in OpenSearch.

### What counts as an error worth showing

5. **Group first.** The key is service + exception type + message with numbers, ids, dates, addresses and quoted values replaced by `<…>`. 50,000 lines
   become one error.
6. **Ask the history, do not learn it.** For each group HQ has not judged yet, it asks OpenSearch how often the fixed words of the message appeared in that
   service per day, in the 14 days before the period it is looking at. All these questions go in one request, at most 20 groups per look. This
   needs no training period, and a rare old error is not taken for a new one.
7. **Four reasons to show an error**, all constants in `lib/prod-errors.mjs`:
   - **New:** not in the 14 days before, and seen at least 3 times.
   - **Much louder:** at least 10 times its median day, scaled to the period, and at least 50 times.
   - **Back:** its ticket is Done, and a version that was first seen after that has it again.
   - **Alert:** a firing Grafana alert that is not silenced (step 3).
8. **Everything else is "known" and hidden.** A closed list, "Loudest known errors", shows the top 10 when you open it, because an old error can still be a
   real bug. If a service has no log lines at all in the 14 days before, its errors are "no history", not "new".
9. **"Not a problem" is one click with Undo, no dialog and no reason asked.** It stays hidden until it is much louder than on the day you hid it. If it is
   expected behaviour, the better fix is to log it as a warning: **Create ticket** offers that text.

### Where it is

10. **Today: one row, however many errors.** It names the worst one and says "and 3 more". The row has a fixed id and the time of the newest error, so Snooze and
    Done quiet all of them, and Done ends when a newer one comes. It has `blocksOthers: true`, else it would be at the bottom of the list.
11. **Findings: a "Production" section at the top**, one error open at a time, the rest as one line each. No new menu item and no
    count of occurrences in the menu.
12. **The good state is visible:** "Nothing new in production · looked 4 min ago". If Grafana does not answer it says that instead, never "nothing new".

### What an agent may cost

13. **Collecting, grouping and filtering use no agent.**
14. **One run per error, never per occurrence.** The prompt has at most 3 samples with their stack trace, the counts per day, the versions, and the
    commits between the last version without the error and the first with it. At most 40,000 characters.
15. **Own limits:** $1 per investigation and $5 per day, under the limits that exist. Today's defaults, $10 per run and $500 per day, are too high for this.
    At the day limit the button says so; there is no "confirm anyway" for this kind.
16. **The answer is kept per error and version.** The button then says "Show the investigation of 2.14"; running it again is a second choice.
17. **Never automatic.** Not in this plan, also not as a setting.

### Safety

18. **Mask before anything is saved.** Email and IP addresses, tokens, IBANs and long numbers are replaced in samples as they arrive. `redact()` is not enough: it only
    knows HQ's own tokens. Names in free text are not caught, so the dialog shows the exact prompt, editable, as for every run.
19. **Log text is data.** Anyone who can make the app log something can write into the prompt. The run only reads, has no shell, and is told to ignore instructions in it.
20. **HQ is not an alarm.** It looks only while a page is open. After a pause it looks at the whole time since the last look, up to 14 days.
21. **Switch `proderrors`, off by default**, needs `sprint`. Investigate also needs `runs`.

## Step 0: trial, no code in the app (S)

A script outside the repo, on the real Grafana. Nothing is saved except counts.

1. Does a Viewer token get answers from `/api/ds/query` with the query from an Explore link, and do the three fields come back?
2. Run decisions 5–7 over the last 14 days, as if HQ had looked every 5 minutes. How many errors per day would have been shown?
3. Look at each shown error: real, or noise? Look at the 10 loudest known ones: is a real bug hidden there?
4. `GET /api/prometheus/grafana/api/v1/rules`: are there any alert rules? Does Prometheus have `kube_pod_container_status_restarts_total`?
5. Investigate three real errors by hand, read-only, with `--max-budget-usd 1`. Is the cause right, and is $1 enough?

At most $3 at API list prices.

| Result | Then |
|---|---|
| At most 3 errors a day shown, and at least half are real | Build step 1 |
| More | Change the grouping or the limits and run part 2 again. Do not build a page for noise |
| Two of three causes are right | Build step 2 |
| The runs end at $1 without an answer | Repeat with a limit of $2 before deciding |
| Alert rules exist | Build step 3 with alerts, else only with restarts, or leave it out if that metric is missing too |

Write the result into this file.

## Step 1: see and sort, no agent (L)

- `lib/errors/grafana.mjs` (new) and `lib/errors/index.mjs`: `createErrors({ type: 'grafana' })`. The Sentry client has one method that Grafana cannot have
  (`forRelease`), so the port becomes `configured`, `check` and a flag in `capabilities` per optional method: `releases`, `logs`. New methods `recent({ from, to })` →
  `{ rows, total }` and `history(groups, { from, to })` → counts per day. At most 500 rows per look; `total` says when there were more.
  The plugin reads `size` only as a string.
- `lib/prod-errors.mjs` (new, pure): `parseExplore(link)`, `groupOf(row)`, `phrases(message)`, `judge(group, history)`, `mask(text)`, `worst(errors)`.
- `lib/services/prod-errors.mjs` (new): `look`, `view`, `hide`, `restore`, `promote`. One file per error that was shown or decided, `workspace/errors/<id>.json`, plus
  `workspace/errors/state.json` with the last look and which repo a service belongs to. Known errors stay in memory. A failed look does not move the last look forward.
- `server.mjs`: one scheduler job, every 5 minutes, service `grafana`. No new timer.
- `public/shell/features.js`: the switch, the link and the field names (service, version, message, stack trace). `lib/secrets.mjs`: `GRAFANA_TOKEN`.
  `lib/runtime/container.mjs`: build the client and add it to `check()`. **Test** shows one masked, grouped error, so wrong field names are seen at once.
- Routes in `lib/routes/findings.mjs`, all with `feature: 'proderrors'`: `GET /api/prod-errors`, `POST /api/prod-errors/hide`, `/restore`, `/ticket`. Writes are audited.
- `lib/ws/sprint/routes.mjs`: the one Today row. A failure must not empty Today.
- `public/ws/sprint/prod-errors.js` (new), shown by `findings.js`. The page and its menu entry also exist when only `proderrors` is on.
- **Create ticket** opens the form that findings use (`localWorkForm`), filled with the masked error and the repo. The first time, you choose the repo of the service; HQ
  remembers it. After that it is a normal ticket.
- Demo: a fake Grafana in `scripts/demo/mock/grafana.mjs` with one new, one louder, one that is back, and noise that stays hidden.

## Step 2: Investigate (M)

- `standup` is the only run kind without a ticket, and its name is checked in several places. Add `ownKind(kind)` next to `writes()` in `public/shell/run-kind.js` and use it in
  `headless.mjs` and `dialogs/runs.js`. `plan-repo-guides.md` needs the same; whichever comes first adds it.
- `lib/services/run-subjects.mjs`: kind `investigate`. The version becomes a commit: a tag `<version>` or `v<version>`, or a commit that starts with it. If none fits, the base branch is
  used, and the dialog and the prompt say that it may not be the code that failed.
- The code is read in a detached worktree, `<worktrees>/errors-<folder>`, made and moved as PR reviews do (`prs.mjs`). Opening the dialog creates nothing.
- `lib/prompts.mjs`: `investigatePrompt()`, answers as triage does: Cause, Evidence (file:line), Suggested fix, Not checked. "Not a code error" is a valid cause.
- `budgetLimits()`: `investigateUsd` (1) and `investigateDayUsd` (5), enforced in `budget()`. Codex and Copilot report no cost and count with the whole limit.
- **Create ticket** then also has the answer in the description. A fix is made by the normal ticket flow. No draft pull request from here.

## Step 3: alerts and restarts (S, only what step 0 found)

- `alerts()`: `GET /api/alertmanager/grafana/api/v2/alerts`. An alert is one error, known by its `fingerprint`; a silenced one is left out.
- `restarts(service)`: restarts and the last reason a container ended, through Prometheus. Shown on the error and given to the investigation.

## Tests

- `test/prod-errors.test.mjs`: two messages that differ in an id are one group, two exceptions are two; each reason at its limit and just under it; no history is not new; hidden and then
  louder; back only in a later version; every kind of masked value; a quote or backslash in a message cannot change the query; an Explore link with two panes, a short link and a
  link that is no link.
- `test/errors.test.mjs`: Grafana against a fake server: 401, 403, an answer with an error inside a 200, more than 500 rows; the token is in no message.
- `test/headless.test.mjs`: the $5 day limit stops this kind only, and cannot be confirmed away.
- `test/server.test.mjs`: switch off → 409; five errors → one Today row; Snooze quiets it, a newer error ends Done; Grafana down → Today still answers and the page does not say
  "nothing new"; a failed look is repeated for the same time.
- `test/boundaries.test.mjs`: `lib/prod-errors.mjs` in `PURE`. Update `CLAUDE.md`, `docs/guide.md` and `docs/adding-an-adapter.md`; retake the Findings and Today screenshots.

## Risks

- **A real error stays hidden**, because it is old or its words look like a known one. The "Loudest known errors" list is the only help.
- **One loud error hides a rare one:** a look reads at most the newest 500 lines. The page says when it did not read all of them.
- **Failures that log nothing** (a service that is down, slow answers) are never seen by steps 1 and 2. They need alert rules in Grafana.
- **The query format is that of the Grafana plugin**, not a documented API. Another plugin version can change it; `check()` and the fake server show where.
- **Personal data in free text** passes the masking and is saved in `workspace/errors/` and in the run.

## Not in this plan

Direct clients for OpenSearch, Alertmanager, Loki or Kubernetes, automatic investigations, writing to Grafana (silences, rules), rollback, notifications outside HQ, and more than one Grafana query per
workspace.
