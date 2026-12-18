# Split Settings into subsections

Proposal for [#84](https://github.com/voidbringer01/sprint-orchestration/issues/84).

## How it should work

Open **Settings** from the rail or command palette to see a short list of sections. Each row has a title and one line describing what you can change. Selecting a row opens just that section. For example, **Builds** opens Jenkins connection settings followed by the job mappings for each repository.

Use the existing workspace sidebar for the same ordered list, with the current section highlighted. On narrow screens, use the shell's menu button and an **All settings** link above the section heading. Keep the active profile visible and show the existing immediate-save guidance on editing pages. Use ordinary links so keyboard navigation, bookmarks, reload and browser Back and Forward work.

## Sections

Use `#/settings` for the index. Keep `#/settings/general` working as the General page. The other paths below also start with `#/settings/`.

| Menu item | Path | Controls |
| --- | --- | --- |
| General | `general` | Profile selection and management, your name, workspace mode, Notes and Vault |
| Project | `project` | Scrum or Kanban, retention and WIP limits, project key, branch names and prefixes, repo and worktree folders, Bitbucket workspace or GitHub owner |
| Services | `services` | Issue tracker, wiki, code host selection, provider credentials and connection tests, Windows token import |
| Builds | `builds` | Jenkins switch, connection, credentials, test and per-repo jobs |
| Agents | `agents` | Claude Code, Codex and Copilot, default agent, sign-in and status, Claude budgets, models, MCP and live session hooks |
| Task presets | `presets` | Built-in and custom prompts, placeholders, edit, reset and delete |
| Automation | `automation` | Automatic Git fetch, polling status and apps or tabs opened at startup |
| Notifications | `notifications` | Browser desktop notification permission and switch |
| Advanced | `advanced` | Read-only view of the existing stored profile fields |

Show **Services** and **Builds** even when disconnected so users can enable them. Keep the existing dependency checks for fields within each section. If no agents are enabled, Task presets should explain why and link to Agents. When Windows tokens are detected, add a hint on the Services index row. Keep token values out of the index, URLs and profile preview.

## Implementation sequence

1. **Register the sections.** Define one ordered list in `public/shell/settings.js` with each section's ID, title, description and renderer. Derive the sidebar, index links, page titles and page registry from it. Register the index first because the shell uses the first page for a bare hash. Reuse the shell's active-link handling and existing list styles.
2. **Distribute the controls.** Reuse the existing card and field helpers. Split the instance fields between General and Project. Assign the feature definitions from `public/shell/features.js` to sections, keeping the combined workspace selector and code host selector. Reuse the existing change and click handlers across pages. Preserve confirmation dialogs, validation, save payloads and reload rules. Keep shared tokens and profile-specific switches distinct.
3. **Load data only where needed.** Agents requests agent status and relevant hooks, Builds requests repositories when Jenkins is enabled, Task presets requests presets when agents are enabled, and Automation loads polls and listens for updates. Handle enabling a feature while its section is open. Guard late responses with `ctx.stale()`, release obsolete listeners and update only the affected panel so background responses cannot clear a field being edited. Keep unrelated sections usable if a request fails.
4. **Update entry points.** Send tracker and wiki prompts, Product publishing help, work log setup and PR connection help to Services. Send Jenkins setup to Builds and board creation guidance to Project. Keep generic Settings links on the index. Update guidance in the setup wizard, agent dialogs and user guide to match the new labels. Capture the index and one populated section in the demo.

## Acceptance checks

- Add shell tests for index and menu order, unique routes, page titles and coverage of all instance fields and features. Count grouped controls once. Verify that only the selected section's controls and requests appear.
- Exercise direct links, reload, keyboard navigation, Back and Forward, and the mobile menu in the demo. Check Product, Development and combined workspace modes. Switching sections must leave the active workspace unchanged.
- Verify profile changes, invalid input, workspace confirmation and cancellation, code host switching, connection tests, Jenkins job edits, preset reset, notifications and polling. Use demo credentials only. Check that a delayed response after navigation cannot repaint the next page or duplicate a save.
- Run the shell and settings tests, then `npm test`. Confirm the existing setup wizard and saved profiles still work without migration.

This change covers navigation and rendering. Keep the current settings API, storage format, feature defaults and save behavior. Leave settings search and a setup wizard redesign for separate work.
