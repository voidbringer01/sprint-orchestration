# Plan: hooks bridge, live session state from Claude Code hooks

Status: done (2026-12): steps 1 and 2. What is left is in "To check on a real session". Issue [#10](https://github.com/voidbringer01/sprint-orchestration/issues/10). Starts from `main`. Each step ends with `npm test` green and is useful without the next.

When it is done, a session's state on the board, on Today and on the Sessions page changes within a second of what happens in the terminal. "Needs approval" comes from Claude Code's own permission prompt, not from 2 minutes of silence. A long build stops showing up as "approval?". Transcripts stay the source for history (prompts, files, usage, builds, ticket links); a hook only updates the state.

## Decisions

### The open questions

1. **Authentication: yes, a random secret, only in a git-ignored file, never in a command or a settings file.**
   - Browsers are already blocked (host check, `x-hq` header forces a preflight HQ never answers). What's left: other local processes (incl. other Windows users on 127.0.0.1) posting fake states; fake "working" also blocks Resume (409).
   - 32 random bytes hex, fresh at each server start, written to `workspaceDir()/.config/hook.json`: `{ "url": "http://127.0.0.1:<PORT>/api/hooks", "secret": "…" }`. The hook script reads it on every event, so a session spanning an HQ restart picks up the new secret.
   - Not through `lib/secrets.mjs` (that's DPAPI for outside tokens; decrypting from a hook = ~300 ms PowerShell per event; this guards only an in-memory display state).
   - `.config/` is already in `IGNORED`. The secret is never sent to the page, never in the snippet, never on a command line.
2. **Hook command: a small node script (`scripts/hq-hook.mjs`), not `curl.exe`.** Works the same in bash/cmd/pwsh; always exits 0 (curl exit 2 on a Stop hook would make Claude keep going); prints nothing (SessionStart/UserPromptSubmit output becomes Claude context); sends only the fields HQ uses, never the prompt (stays under the 64 KB `readJson` limit). ~50–100 ms per event, 4–5 per turn, never per tool call.

### What the issue does not say

3. **Hooks are passed at launch, plus a snippet for user settings. Not the workspace `.claude/settings.json`.** HQ starts sessions in the HQ folder or in ticket worktrees under `<reposRoot>\_worktrees` (`sessionFolders` in `server.mjs`); project settings in the HQ folder only reach the first kind. So "Turn on" writes `workspaceDir()/.config/claude-hooks.json` behind a dialog; `openTerminal` passes `-Settings <file>` to `scripts/start-claude.ps1`, which adds `--settings <file>` to both new-session and `--resume` calls. Hand-started sessions: the card shows a snippet to paste into `~/.claude/settings.json` (HQ never writes to home). `workspace-template/` does not change. Headless runs get no hooks.
4. **Events → state:**

   | Hook (matcher) | State |
   |---|---|
   | `SessionStart` (`startup\|resume`) | `waiting` |
   | `UserPromptSubmit` | `working` |
   | `Notification` with `notification_type: permission_prompt` or `elicitation_dialog`, or a message matching `/permission/i` | `approval` |
   | `Notification` with `idle_prompt`, or a message matching `/waiting for your input/i` | `waiting` |
   | `Stop` | `waiting` |
   | `SessionEnd` | `idle` |
   | anything else | ignored |

   No `PreToolUse` (fires on every tool call, large/secret inputs, says nothing about approval). No `PermissionRequest` (transcript's `pendingTool` already has the tool).
5. **Combining** (`liveState` / `sessionState` in `lib/sessions.mjs`): a `working` hook (UserPromptSubmit) keeps the session `working` while that turn is open in the transcript, through quiet tool calls, until the transcript has been quiet for 30 min (`LIVE_MS`: a long build; after that the session may have died without SessionEnd, and Resume must not stay blocked). Any other hook wins only when `hook.at >= Date.parse(s.lastAt)`: `approval` for 2 min (`QUIET_MS`), because no hook fires when the prompt is answered (Claude Code has none between PermissionRequest and PostToolUse), the rest for 12 h (`WAITING_MS`). Otherwise the transcript decides as before, including 'approval?' for a tool call quiet for 2+ min. `live` on session views means a hook decided the state. Hook state in memory only, `Map<sessionId, { state, at, event, message }>`, entries > 12 h dropped on insert.
6. **Pushing:** the hook route calls `changed('sessions', 0)`. Today `changed()` returns early when a timer for that kind is set (transcript watcher sets 5 s timers). Fix in `server.mjs`: `ms === 0` clears the pending timer and fires now. That push also runs `observer.run()`, so approval/waiting events and desktop notifications arrive within a second.
7. **For #9:** `hookState(id)` in `lib/sessions.mjs`; `sessionState(s)` is the combined state; session views add `live: true` when hooks are active for that session.
8. **Request checks:** `POST /api/hooks` on the normal POST path; script sends `x-hq: 1`, `content-type: application/json`, no Origin, so `sameOrigin` passes. Secret in the body, compared with `timingSafeEqual`; wrong/missing → 403. `session_id` must match `/^[\w-]{1,64}$/`; event name a string; message cut to 300 chars. No `audit` (not user writes). Claude off → `{ configured: false }`.

## The hook snippet

`<APP>` and `<HQ>` are absolute paths with forward slashes filled by the server. "Turn on" answers 409 if either contains `"`, `$`, a backtick or `%`.

```json
{
  "hooks": {
    "SessionStart":     [{ "matcher": "startup|resume", "hooks": [{ "type": "command", "command": "node \"<APP>/scripts/hq-hook.mjs\" \"<HQ>\"", "timeout": 5 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"<APP>/scripts/hq-hook.mjs\" \"<HQ>\"", "timeout": 5 }] }],
    "Notification":     [{ "hooks": [{ "type": "command", "command": "node \"<APP>/scripts/hq-hook.mjs\" \"<HQ>\"", "timeout": 5 }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "node \"<APP>/scripts/hq-hook.mjs\" \"<HQ>\"", "timeout": 5 }] }],
    "SessionEnd":       [{ "hooks": [{ "type": "command", "command": "node \"<APP>/scripts/hq-hook.mjs\" \"<HQ>\"", "timeout": 5 }] }]
  }
}
```

`scripts/hq-hook.mjs` (~15 lines): read stdin JSON; read `<argv[2]>/.config/hook.json`; POST `{ secret, session_id, hook_event_name, notification_type, message, source }` with `AbortSignal.timeout(1500)`; everything in a catch that ignores errors and ends `process.exit(0)`; no `console.*`; exit 0 at once if HQ is down or `hook.json` missing.

Payload fields are checked against the Claude Code docs (see "Checked against the docs" below).

## Steps

### Step 1: receive, combine, push (M)

- `lib/sessions.mjs`: `const hooks = new Map()`; `export function noteHook(p, at = Date.now())` (decision 4 table; returns state or `null`; drops > 12 h); `export const hookState = id => hooks.get(id)`; `sessionState(s, now = Date.now(), hook = hooks.get(s.id))` with decision 5 rules.
- `lib/services/hooks.mjs`: `createHooks({ hq, app, port, httpError })` → `{ check(secret), command(), settings(), status(), install(), writeConfig() }`. `writeConfig()` writes `.config/hook.json` with a fresh secret (once the server has its port, when the workspace exists, and from `install()`). `status()` → `{ installed, file, settings, command, lastAt, live }`.
- `scripts/hq-hook.mjs` as above.
- `lib/routes/sessions.mjs`: `POST /api/hooks` (scope `none`, no audit): check secret → `noteHook(b)` → `changed('sessions', 0)` → `{ ok: true, state }`.
- `server.mjs`: compose `hooks`; add `hooks` and `changed` to `app`; `changed()`: `if (timers.has(kind)) { if (ms) return; clearTimeout(timers.get(kind)); }`; `hooks.writeConfig()` at startup.
- `lib/services/sessions.mjs`: `live: !!hookState(s.id)` in `allSessions` and `sessionsByKey`.
- Tests: `test/sessions.test.mjs` (`noteHook` for each event, unknown type, bad id; `sessionState` hook newer wins / transcript newer wins / hook > 12 h ignored / with hooks a quiet tool call is `working`). `test/hooks.test.mjs` runs the script with stdin payload against a small `http` server: exit 0, empty stdout, body has the secret and no prompt; exit 0 when nothing listens and when `hook.json` is missing. `test/server.test.mjs` with session `s1`: no/wrong secret → 403; with the secret from `.config/hook.json`, a `permission_prompt` Notification → `approval` with `live: true` on `/api/sessions` and `/api/events` sends `{"kind":"sessions"}`; Stop → `waiting`; a later transcript line → transcript decides.

### Step 2: settings card, Turn on, launch with `--settings` (S)

- `lib/routes/sessions.mjs`: `GET /api/hooks` → `hooks.status()` or `{ configured: false }`; `POST /api/hooks/install` with `audit: () => 'Turned on live session state (Claude Code hooks)'` → writes `.config/claude-hooks.json` and `hook.json`.
- `server.mjs` `openTerminal`: add `'-Settings', file` when `existsSync(file)`. `scripts/start-claude.ps1`: `[string]$Settings`, `$set = if ($Settings) { @('--settings', $Settings) } else { @() }`, used for both `--resume` and new.
- `public/shell/settings.js`: card "Live session state", only when Claude is on: installed?, last event time, sessions with hooks; snippet `<pre>` with Copy and "Sessions HQ starts get this automatically. For sessions you start yourself, add it to `~/.claude/settings.json`."; "Turn on" button whose `ctx.confirm` shows the path and full content of `claude-hooks.json`, and says `hook.json` is rewritten at every start.
- `public/ws/sprint/core.js` `sessionChip`: approval with `live` → `needs approval: <tool>`. `lib/ws/sprint/routes.mjs`: meta "Waiting for your approval" when `live`.
- Docs: `CLAUDE.md` layout (`services/hooks.mjs`, `scripts/hq-hook.mjs`), README paragraph, Claude row in `docs/architecture.md`.
- Tests (`server.test.mjs`): GET shows the snippet with the script path and no secret; install writes `.config/claude-hooks.json` equal to `settings` and the audit event is logged; Claude off → `configured: false`; workspace path with `$` → 409.

## Checked against the docs (2026-12)

From the hooks, settings and CLI reference pages:

- Every event has `session_id`, `transcript_path`, `cwd`, `hook_event_name` on stdin.
- `Notification` has `message`, optional `title`, and `notification_type`; `permission_prompt` and `idle_prompt` are documented
  values (others: `auth_success`, `elicitation_*`, `agent_needs_input`, …, all ignored). The matcher filters on it; HQ uses
  none and decides in `noteHook`, so the message fallbacks still work on versions without `notification_type`.
- `SessionStart` has `source` (`startup`, `resume`, `clear`, `compact`, `fork`); the matcher matches it. Its stdout, and
  `UserPromptSubmit`'s, becomes Claude's context: the script prints nothing.
- `SessionEnd` exists, with `reason` (`clear`, `resume`, `logout`, `prompt_input_exit`, `other`).
- `Stop` exit code 2 makes Claude keep going; exit 0 with no output lets it stop: the script always exits 0.
- `UserPromptSubmit` has `prompt`: the script never forwards it.
- `PermissionRequest` exists; not used (decision 4).
- `--settings <file-or-json>` exists and sits above user/project/local settings. That its hooks run next to the user's
  own hooks, and with `--resume`, is not stated in the docs: checked on a real session only.
- `timeout` is in seconds. On Windows hook commands run in Git Bash, or PowerShell when Git Bash is missing.
- `disableAllHooks` exists.

## To check on a real session

- Which shell runs hook commands on Windows; `node "…" "…"` works there.
- `notification_type` exists; `permission_prompt` fires when the prompt shows; `idle_prompt` after ~60 s.
- Hooks from `--settings` run with the user's own hooks, also after `--resume`.
- SessionEnd fires when the terminal tab is closed (if not, a closed session can look `working` for up to 30 min).

## Risks

- Node or app folder moves → hook errors; card's "last event" shows it; Turn on again.
- Duplicate hooks (user settings + `--settings`) → two posts, harmless.
- Managed settings / `disableAllHooks` → no events, transcripts decide as before.

## Not in this plan

- Answering approvals from HQ, a Turn off button, keeping hook state across restarts, sessions with hooks but no transcript yet, the agent dashboard (#9).
