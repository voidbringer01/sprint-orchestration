---
name: verify-demo
description: Check a Sprint HQ change end to end on the demo (`npm run demo`) against the fake Jira, Bitbucket, Jenkins and Confluence, reading what HQ asked them to write. Use when asked to verify, try or click through a feature on the demo, or when a feature plan lists "verify on the demo" as a step. Not for unit tests (npm test) or for the user's own workspace.
---

# Verify a change on the demo

The demo is HQ running on made-up data. `node scripts/demo/run.mjs` builds a workspace, git repos and Claude
transcripts in `%TEMP%\hq-demo\<port>` and starts HQ. Jira, Bitbucket, Jenkins, Confluence, Sentry and Grafana are fakes inside the
server process (one file per vendor in `scripts/demo/mock/`); nothing leaves the machine. A control port, PORT+1, shows what the fakes were
asked to do. Details: `docs/plan-demo-mocks.md`.

**Use your own demo.** `.claude/launch.json` has two entries: `demo` (HQ on 4790, control on 4791) and `demo-2` (4794
and 4795). The user may be running a demo of their own on 4790: never reset it, add faults to it or send hooks to it.
Start `demo` with `preview_start`; if it answers that the port is in use, start `demo-2` instead and use its ports in
every command below. `preview_list` shows the servers you started. Below, `$HQ` is `http://127.0.0.1:4790`, `$MOCK`
is `http://127.0.0.1:4791` and `$ROOT` is `$TEMP/hq-demo/4790` (Git Bash); the demo also prints its folder ("data in …").

Call both APIs with `curl -s` from the Bash tool.
- A change on the control port needs `-H "x-hq: 1"`.
- A POST to HQ itself needs `-H "x-hq: 1" -H "content-type: application/json"` and a JSON body (at least `-d '{}'`);
  without them HQ answers 403 "Cross-site request refused."

## Routine

1. **Start fresh.** `preview_start` (see above); it opens the page in the browser pane. If you started it earlier in
   this task, reset it instead: `curl -s -X POST -H "x-hq: 1" $MOCK/__mock/reset`. Reset puts the fakes back to the
   seed, writes the Claude transcripts again and refreshes HQ. Note `last`, the number of the last write so far.
   Reset does not undo what HQ changed in the workspace (`runs/`, `context/`, presets, plan questions, the event log)
   or in the demo repos (branches, worktrees, pushes to `demo/_remote`); for that, `preview_stop` and start again.
2. **Write down what should happen** before you click, from the diff. Example for "Jira status" on DEMO-4094 → Done:
   one `POST /rest/api/2/issue/DEMO-4094/transitions` with body `{"transition":{"id":"31"}}`, the dialog closes, the
   ticket shows "Jira: Done" once it reloads, and the event log has "Jira status → Done" for DEMO-4094.
3. **Drive the page** with `read_page` and `find`; take a screenshot only for a visual change. Every write in HQ opens
   a dialog first: check that it shows what it will write or run, then confirm.
   - A button's label is a `<span>` inside it: `find` returns that span (`generic "Set status"`), and clicking it
     clicks the button. Prefer refs to coordinates; the layout moves as data loads.
   - Buttons that need outside data ("Jira status", PR actions) appear a moment after the page; `find` again.
4. **Check the result:**
   - Outside writes: `curl -s "$MOCK/__mock/writes?since=<last>"` lists each non-GET call the fakes got: method,
     host, path, parsed body, and the status answered (a number, the fault's answer, or "the fake threw: …" when the
     body was not what the fake expects). Compare it with step 2: the count, the paths and the bodies.
   - Fake state, for read-after-write checks: `curl -s $MOCK/__mock/state`. Writes stick until a reset: Jira statuses,
     comments, work logs and new issues; PR approvals, change requests, declines, merges, replies and new PRs;
     Jenkins runs; Confluence pages (stored as the storage format HQ sent, shown as Confluence would render it).
   - HQ's event log: `curl -s "$HQ/api/events/recent?key=DEMO-4094&limit=5"`.
   - A feature that writes only local files (`context/<KEY>.md`, `templates/presets/<id>.md`, a question in a plan):
     read the file. `git -C "$ROOT/hq" status --short` shows new and changed tracked files; `context/` is git-ignored.
     Then `$MOCK/__mock/writes?since=<last>` must be empty.
5. **Error paths.** For each new error branch, set one fault, repeat the action, and check that the page shows the
   adapter's message and that nothing else was written. Then clear it.
   `curl -s -X POST -H "x-hq: 1" -d '{"host":"tracker.example.com","method":"POST","path":"/rest/api/2/issue","answer":503}' $MOCK/__mock/fault`
   - `host`: `tracker.example.com`, `api.bitbucket.org`, `jenkins.example.com`, `wiki.example.com`, `sentry.io` or `grafana.example.com`.
   - `answer`: an HTTP status from 400 to 599, `down` (connection refused), `timeout` (no answer until the
     adapter gives up, 10 to 60 seconds) or `html` (a login page instead of JSON).
   - `method` and `path` (the start of the URL path, never the query) are optional.
   - A faulted write shows in the write log with the fault's answer as its status; a faulted read (GET) does not
     show there, so check the page and `$MOCK/__mock/state` (it lists the faults).
   - `curl -s -X DELETE -H "x-hq: 1" $MOCK/__mock/fault` clears all faults.
6. **Feature switch.** If the feature has a switch in Settings, turn it off and check that the page shows how to set it
   up (the routes answer `configured: false`), then turn it back on. The `mcp` switch also adds or removes the
   `sprint-hq` entry in `$ROOT/hq/.mcp.json`. Live session state has no switch of its own: "Turn on" writes
   `.config/claude-hooks.json`, and with the `claude` switch off `curl -s $HQ/api/hooks` answers `configured: false`.
7. **Claude.** HQ starts `$ROOT/fake-claude.cmd` (`scripts/demo/fake-claude.mjs`) instead of Claude Code, and `fake-codex.mjs` / `fake-copilot.mjs`
   for the other two (they always answer "ok", and a run counts with its whole limit).
   - Background runs: Triage of billing-service build #18 and Suggest fix on billing-service PR #87 (DEMO-4094, which
     has a billing-service worktree). The fake answers "ok" ($0.12) unless told otherwise:
     `curl -s -X POST -H "x-hq: 1" -d '{"headless":"crash"}' $MOCK/__mock/claude` (`ok`, `budget`, `login`, `old`,
     `crash`, or `hang`, which the demo's 1-minute run limit ends; for a Review also `clean`, no findings, and `prose`, not the JSON it was asked for). `curl -s $MOCK/__mock/claude` shows the outcome
     set and the last calls (mode, args, folder, the whole prompt). Reset sets it back to `ok`.
   - Pipeline: DEMO-4033 goes through the sequence once its test plan step is off, customer-service has a worktree and the
     ticket budget is raised ($1 stops it at Review, which shows a stop on Today). DEMO-4094 shows triage: turn it on, then make
     a build fail (step 8, with `start`) and open the ticket. Its repos without a worktree show a skipped step.
   - Sessions: "Start session" and "Resume" open a real Windows Terminal tab on the user's screen, running the
     fake; say so before you do it, and close the tab after. A prompt with `[demo:approval]` (or
     `{"interactive":"approval"}` on the same route) makes it ask before a Bash call and wait for Enter (Ctrl+C there refuses it). Its hooks reach
     HQ once live session state is turned on (Settings, or `curl -s -X POST -H "x-hq: 1" -H "content-type: application/json" -d '{}' $HQ/api/hooks/install`).
   - Costs: assistant lines are priced as claude-opus-5-5, and the demo's budget is $1 a ticket: DEMO-4122 is over
     (red), DEMO-4033 near it (amber), DEMO-4094 below.
8. **Sessions, MCP, work log.**
   - Live session state: `curl -s -X POST -H "x-hq: 1" -d '{"session":"demo-4094","event":"Notification","notification_type":"permission_prompt","message":"Claude needs your permission to use Bash"}' $MOCK/__mock/hook`
     runs the real `scripts/hq-hook.mjs` and answers the session's state; check `"state": "approval"` and
     `"live": true`, then the card on the page within 2 minutes (an approval goes quiet after that). Use `demo-4094`
     or `demo-planning`, whose turns have ended: `demo-4122` ends in a tool call and shows "approval" two minutes
     after a build or reset without any hook, and `demo-4033` is waiting for an answer anyway.
   - An MCP tool, as an agent session calls it: `node scripts/demo/mcp-call.mjs "$ROOT/hq" ticket '{"key":"DEMO-4094"}'`
     (tools: `ticket`, `plan`, `questions`, `pr_comments`, `build_log`, `review_notes`, `ask_question`, `save_finding`). Exit code 0 means the tool
     answered, 1 that it or the server failed, 2 that the call was wrong.
   - A Jenkins job HQ started stays RUNNING until you finish it:
     `curl -s -X POST -H "x-hq: 1" -d '{"job":"job/deploy-test","result":"FAILURE"}' $MOCK/__mock/build`
     (`result`: SUCCESS, FAILURE, UNSTABLE or ABORTED; without `job`, the newest running build). With `"start":true` and a
     `job` such as `job/billing-service/job/feature%252FDEMO-4094` it starts and finishes a new build that HQ did not start.
   - Work log: the demo's sessions and work logs are dated on the day it was built; for another day pass `?day=`
     (`$HQ/api/tracker/worklog?day=YYYY-MM-DD`).
9. **Finish.** `curl -s $MOCK/__mock/unanswered` must list nothing: a call HQ made that no fake answers means the
   feature needs its mock answer (add it to the vendor's file in `scripts/demo/mock/` in the same change). Then `preview_stop` the demo
   you started. Report each check from step 2 as passed or failed, with what you saw.

## What the demo has, and cannot show yet

- Like the real services: Jira offers only moves away from the current status; Bitbucket refuses approving or
  requesting changes on your own PR (Sam Demo's, e.g. orders-service #219) and merging notification-service #41,
  which has merge conflicts; Confluence refuses an update that is not the next version.
- The fake Claude does nothing to the files: a run answers with what it was asked, and a session only writes its
  transcript.
