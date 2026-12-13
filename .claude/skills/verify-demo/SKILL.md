---
name: verify-demo
description: Check a Sprint HQ change end to end on the demo (`npm run demo`) against the fake Jira, Bitbucket, Jenkins and Confluence, reading what HQ asked them to write. Use when asked to verify, try or click through a feature on the demo, or when a feature plan lists "verify on the demo" as a step. Not for unit tests (npm test) or for the user's own workspace.
---

# Verify a change on the demo

The demo is HQ running on made-up data: `npm run demo` builds a workspace, git repos and Claude transcripts in
`%TEMP%\hq-demo\<port>` and starts HQ at http://127.0.0.1:4790. Jira, Bitbucket, Jenkins and Confluence are fakes
inside the server process (`scripts/demo/mock.mjs`); nothing leaves the machine. A control port, PORT+1 (4791), shows
what the fakes were asked to do. Details: `docs/plan-demo-mocks.md`.

Call the HQ and control APIs with `curl -s` from the Bash tool. A call that changes something needs the header
`x-hq: 1`, on both ports. The demo's data folder (`<root>` below) is `$TEMP/hq-demo/4790` in Git Bash; the demo also
prints it when it starts ("data in …").

## Routine

1. **Start fresh.** `preview_start` with name `demo` (`.claude/launch.json`; it opens the page in the browser pane).
   If it is already running, reset instead:
   `curl -s -X POST -H "x-hq: 1" http://127.0.0.1:4791/__mock/reset`. This puts the fakes back to the seed, writes
   the Claude transcripts again and refreshes HQ. Note `last`, the number of the last write so far. Reset does not
   clean the workspace (`runs/`, `context/`, presets, plan questions); for that, stop and start the demo again.
2. **Write down what should happen** before you click, from the diff. Example for "Set status in Jira on DEMO-4094":
   one `POST /rest/api/2/issue/DEMO-4094/transitions` with body `{"transition":{"id":"31"}}`, the dialog says
   "DEMO-4094 is now Done in Jira", and the event log has "Jira status → Done" for DEMO-4094.
3. **Drive the page** with `read_page` and `find`; take a screenshot only for a visual change. Every write in HQ opens
   a dialog first: check that it shows what it will write or run, then confirm.
   - A button's label is a `<span>` inside it: `find` returns that span (`generic "Set status"`), and clicking it
     clicks the button. Prefer refs to coordinates; the layout moves as data loads.
   - Buttons that need outside data ("Jira status", PR actions) appear a moment after the page; `find` again.
4. **Check the result:**
   - Outside writes: `curl -s "http://127.0.0.1:4791/__mock/writes?since=<last>"` lists each non-GET call the fakes
     got (method, host, path, parsed body, the status they answered). Compare it with step 2: the count, the paths and
     the bodies.
   - Fake state, for read-after-write checks: `curl -s http://127.0.0.1:4791/__mock/state`.
   - HQ's event log: `curl -s "http://127.0.0.1:4790/api/events/recent?key=DEMO-4094&limit=5"`.
   - A feature that writes only local files (`context/<KEY>.md`, `templates/presets/<id>.md`, a question in a plan):
     read the file, or `git -C <root>/hq diff`; then `/__mock/writes?since=<last>` must be empty.
5. **Error paths.** For each new error branch, set one fault, repeat the action, check the page shows the adapter's
   message and that the write log shows the attempt with the fault's answer, and nothing else. Then clear it.
   `curl -s -X POST -H "x-hq: 1" -d "{\"host\":\"tracker.example.com\",\"method\":\"POST\",\"path\":\"/rest/api/2/issue\",\"answer\":503}" http://127.0.0.1:4791/__mock/fault`
   - `host`: `tracker.example.com`, `api.bitbucket.org`, `jenkins.example.com` or `wiki.example.com`.
   - `answer`: an HTTP status from 400 to 599, `down` (connection refused), `timeout` (no answer until the
     adapter gives up) or `html` (a login page instead of JSON).
   - `method` and `path` (the start of the URL path, never the query) are optional.
   - `curl -s -X DELETE -H "x-hq: 1" http://127.0.0.1:4791/__mock/fault` clears all faults.
6. **Feature switch.** If the feature has one, turn it off in Settings and check the page shows how to set it up
   (`configured: false`), or that the file the switch writes changes (`.mcp.json` for MCP, `.config/claude-hooks.json`
   for hooks). Turn it back on.
7. **Sessions, MCP, work log.**
   - A live session state: `curl -s -X POST -H "x-hq: 1" -d "{\"session\":\"demo-4122\",\"event\":\"Notification\",\"notification_type\":\"permission_prompt\",\"message\":\"Claude needs your permission to use Bash\"}" http://127.0.0.1:4791/__mock/hook`
     runs the real `scripts/hq-hook.mjs` and answers the session's state. Sessions: `demo-4122`, `demo-4033`,
     `demo-4123`, `demo-4094`, `demo-planning`. Check the card within 2 minutes; an approval state goes quiet after that.
   - An MCP tool, as a Claude session calls it:
     `node scripts/demo/mcp-call.mjs "$TEMP/hq-demo/4790/hq" ticket '{"key":"DEMO-4094"}'`
     (tools: `ticket`, `plan`, `questions`, `pr_comments`, `build_log`, `ask_question`).
   - Work log: the demo's sessions and work logs are dated on the day it was built; pass `?day=` for another day.
8. **Finish.** `curl -s http://127.0.0.1:4791/__mock/unanswered` must list nothing: a call HQ made that no fake
   answers means the feature needs its mock answer (add it to `scripts/demo/mock.mjs` in the same change). Then
   `preview_stop`. Report each check from step 2 as passed or failed, with what you saw.

## What the demo cannot show yet

- Most writes do not stick: after a Jira transition, an approve or a comment, the page still shows the seed. Check the
  write log, not the page, for those.
- Claude does not run: `HQ_CLAUDE` points at a program that does not exist, so starting a session or a background run
  stops at "Claude Code CLI not found".
- Two demos need two ports each: `PORT=4792 npm run demo` takes 4792 and 4793.
