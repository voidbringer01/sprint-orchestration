# Choose Claude Code or Codex in Sprint HQ

## Recommendation

Keep one **Start session** action and one session history per ticket. Let people pick **Claude Code** or **Codex** in the existing task dialog. Describe Codex as “Use your ChatGPT account” during setup and show the actual sign-in method once connected. Both open in Windows Terminal and work with local files. A ChatGPT web conversation would be a separate integration.

Start with independent interactive sessions. A developer can implement with Claude and ask Codex for a second opinion on the same ticket. HQ shares the plan, context and working files. Each agent keeps its own conversation. Starting both automatically would introduce extra cost and competing edits without a clear user decision.

## The ticket experience

Example after selecting **Fix build** from a ticket with a previous Claude session.

```text
Start session · HQ-142                                       ×

Agent       [ Claude Code ] [ ✓ Codex ]
            Signed in with ChatGPT

Task        [ Fix build       ▾ ]   Start in [ api · HQ-142  ▾ ]

Context     Ticket plan · Failed build · 2 wiki pages   View
Prompt      ┌────────────────────────────────────────────────┐
            │ HQ-142: Investigate the failed build …          │
            └────────────────────────────────────────────────┘

Opens Windows Terminal. Review permission requests there.
                       Copy prompt    Cancel    Start Codex
```

- **Keep the fast path.** A configured single agent needs no picker. Show its name and a small “Set up another agent” link. With both configured, use the most recent successful choice for this ticket, then the workspace default. Existing users keep Claude. Only an explicit settings change changes the workspace default.
- **Keep the draft.** Switching agents preserves task, folder, prompt edits and context. Update readiness and the button label in place. If a preset needs a specific plugin, explain why and offer a compatible task. Before replacing edited text, offer to keep it or regenerate. Make the picker keyboard accessible as a labelled radio group and announce status changes.
- **Make sharing visible.** The context preview lists paths and what the prompt includes. Explain that the chosen agent may read those files. Do not send anything on selection. Keep Copy prompt available even when setup fails.
- **Protect concurrent work.** If another session is active in the target worktree, show its agent and task before launch. Offer to view it or choose another folder. For a second writer, require explicit confirmation. Never imply isolation within a shared worktree. Check again on the server and distinguish unknown activity from idle.
- **Give immediate feedback.** Disable Start while submitting, then show a ticket row such as “Codex · Fix build · Opening terminal…”. A failed launch offers Retry and Edit prompt with the draft preserved in memory. Show “Check terminal” when HQ cannot confirm readiness.

### Returning to a ticket

Keep the board compact. Use the existing session count and attention indicator, with agent names in the details. In Sessions and Today, show agent name, task, folder, status and last activity as text. Offer an agent filter when both have history. Use the same names in Windows Terminal titles, e.g. “HQ-142 · Codex · Fix build”.

| User action | Expected result |
| --- | --- |
| Resume Claude Code | Reopen that exact conversation in its original folder, even if Codex is now the default. |
| Start with Codex from a Claude row | Open an editable new prompt with the ticket plan, current work summary, unanswered questions and suggested next step. Explain “Starts a new conversation. Previous chat stays in Claude.” |
| Return while a session is running | Show which terminal to look for. Avoid launching a duplicate on Resume. |
| Original folder missing or agent disabled | Explain what changed. Offer setup or a new session in a valid folder. Preserve history. |

Build the handoff from ticket artifacts and user-entered notes. Preview it before launch. Exclude raw transcripts, secrets and tool logs. Never claim a prior agent completed a task unless the plan or user confirms it.

## Setup and first-run experience

Under **Settings → Agents**, show one row per agent with availability, sign-in information where verifiable, a default selector and **Check again**. Keep agent setup optional. A Codex-only user must be able to reach ticket actions without enabling Claude.

| Detected condition | What HQ should offer |
| --- | --- |
| Missing CLI | Installation guide, then Check again |
| Wrong executable | Show resolved path and “This is a different program named codex.” Allow an explicit trusted path via server configuration. |
| Signed out | Open sign-in in Terminal on request, then recheck. Keep credentials with the CLI. |
| Signed in via API key | Show “API key” so the user knows which billing method applies. |
| Status unavailable | Explain what could not be checked. Preserve Copy prompt and let the user retry. |

**Local finding.** The current PowerShell shim resolves to npm package `codex` 0.2.3, a documentation generator. Check the actual executable HQ would launch, including Windows shims. Verify package identity or a supported native CLI signature before running login checks or passing a prompt. Use the same resolved path for launch. Never uninstall or replace another tool automatically.

## Process and data design

1. **Separate the launcher from the agent.** Extract Windows Terminal and PowerShell handling from `server.mjs`. Add a small registry in `lib/agents/` with `probe`, `start`, `resume` and declared capabilities. Keep Claude flags, hook settings and transcript parsing in its adapter. Give Codex its own argument builder. Reuse the prompt-file transport in `scripts/start-claude.ps1`, clean up on failure and expiry, and pass arguments as data. Retain each CLI's normal approval controls.
2. **Extend the existing contract.** In `lib/routes/sessions.mjs`, return agent readiness, capabilities and default alongside folders and presets. POST the agent ID, stable folder identifier, task, edited prompt and request ID. Keep old clients working with Claude and their folder index. Validate the provider, enabled state, allowed folder and task on the server. Reject stale folder selections. Deduplicate retries by request ID. Never silently switch providers.
3. **Record launches before opening Terminal.** Persist an HQ launch ID, agent, ticket, canonical cwd, task, timestamps and optional native session ID in workspace-local state. Keep prompts and credentials out of the registry and audit logs. Link by launch metadata even if the ticket prefix is edited. Continue the existing transcript matching for legacy Claude history. Use agent plus native ID for identity once available. Merge the pending row with the confirmed session.
4. **Observe the right process.** Windows Terminal spawning only confirms the launch request. Have the PowerShell wrapper report CLI start, exit and errors against the launch ID via a narrowly scoped local status channel. Reconcile after HQ restarts. Show “Terminal open” for a running CLI, “Working” or “Needs approval” only on reliable agent events, and “Status unknown” for stale signals. A clean exit means closed, never proof that the ticket is done.
5. **Prove exact resume.** Prototype trusted Codex session hooks with a per-launch correlation value and verify native ID capture on Windows. Ignore child-agent events. Respect hook trust and make setup opt-in. Without a verified ID, offer “Open Codex history” in the original folder using `codex resume`. Never guess by timestamp or use the latest session. Consolidate both resume routes around a server-side lookup and agent-specific validation. Keep existing Claude IDs working.
6. **Share context deliberately.** Audit `lib/prompts.mjs`, editable presets and `workspace-template/CLAUDE.md`. Initially instruct both agents to read the existing workspace rules by explicit path. Verify access from worktrees to HQ plans and context under normal permissions. Surface missing access before work starts where possible. Keep Claude-specific commands out of Codex presets. Avoid maintaining duplicate rule files.
7. **Keep reporting honest.** Combine rows in `lib/services/sessions.mjs` and propagate agent identity through attention, usage, work log and ticket views. Preserve Claude hooks and prices. Label partial totals “Claude usage only” when Codex usage is unavailable. Show unavailable costs as unknown. Count overlapping work time once and exclude unverified idle terminal time.

## Delivery sequence

| Milestone | Scope | Release check |
| --- | --- | --- |
| 1. Windows proof | Resolve the correct CLI, verify ChatGPT login, launch a multiline prompt in a worktree, test hook correlation, exit and resume. | Two sessions in one folder can be distinguished. Document the fallback when hooks are unavailable. |
| 2. Preserve Claude | Extract the registry, launcher and shared resume service behind existing routes. Separate interactive sessions from the Claude feature switch. | Existing settings, history, hook states, presets and resume tests pass unchanged. |
| 3. Ticket beta | Add Settings, picker, agent-labelled rows, conflict warning, retry and history fallback. Wire all ticket shortcuts through `public/ws/sprint/dialogs.js`. | Claude-only, Codex-only and dual-agent users can start a task. A missing CLI never loses a draft. |
| 4. Mixed history | Add verified exact resume, live attention where supported, handoff preview and reporting coverage. | Restart HQ, change the default, then resume each conversation correctly. No duplicate rows or misleading totals. |
| 5. Specialized workflows | Evaluate sprint planning, paired PR reviews and background runs separately. | Enable each only after verifying equivalent permission limits, required integrations and applicable time and spend controls. |

Keep planning, plugin-based PR review and headless runs explicitly labelled Claude-only in the beta. Disabling Codex should leave historical rows intact and stop new Codex launches.

## Verification

- Extend the existing demo and fake CLI tests with both providers, wrong executable, sign-in failure, missing Terminal, special characters, duplicate clicks, out-of-order events, lost hooks and server restart.
- Test mixed history with identical native IDs, a deleted worktree, stale folder lists and simultaneous starts. Check that switching agents never forwards an existing transcript or Claude flags.
- Walk through the dialog with keyboard only and at narrow widths. Ask a first-time user to start Codex from a failed build, find its terminal, then return to Claude. They should know which agent receives the prompt and whether the next action continues a chat.

## OpenAI references

Use the [CLI reference](https://developers.openai.com/codex/cli/reference/) for launch arguments, [authentication guide](https://developers.openai.com/codex/auth/) for ChatGPT and API sign-in, [session controls](https://developers.openai.com/codex/cli/features/) for resume, and [hook documentation](https://developers.openai.com/codex/hooks/) for trust and event support. Validate the installed Windows version during the proof.
