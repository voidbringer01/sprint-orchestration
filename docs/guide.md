# Sprint HQ guide

What each page does, how the demo works, and where HQ keeps its files. The [README](../README.md) has the short
version and how to install it.

## Find a setting

Open **Settings** from the rail or Ctrl+K. Choose a section from the list or sidebar. On a narrow screen, open the menu or use **All settings** to return to the list. Each section has its own address, so you can bookmark it or use Back and Forward. The overview shows what each section is set to: a service is *connected* once an automatic check got an answer since HQ started, and *token saved* until then.

![Settings index with ten sections](screenshots/settings.png)

- **General** lets you manage profiles, your name, workspace mode, Notes and Vault. Use **Run setup again** here to reopen the wizard.
- **Projects** adds, opens and removes the projects shown together on Today.
- **Project** contains board rules, the project key, branch naming and local folders. These fields and your name apply to every profile.
- **Services** connects your tracker, wiki and code host. Import Windows tokens here if offered. **Builds** connects Jenkins and maps jobs to repositories.
- **Agents** manages coding tools, budgets and hooks. **Task presets** edits the prompts offered when starting a session.
- **Automation** controls Git fetch and startup apps and shows the latest automatic checks. **Notifications** controls desktop alerts in this browser.
- **Advanced** shows the stored profile fields in a read-only view.

Most fields save when you leave them. For a token, use **Save token**, then **Test**. Changing your profile or workspace reloads HQ.

![Project settings for the board, repositories and branches](screenshots/settings-project.png)

## Work on several projects

**Settings → Projects → Add project** takes the folder for another project's workspace: a new one, where the setup wizard
opens next, or the workspace of an existing Sprint HQ. Each project keeps its own board, plans, settings, tokens and
notes. HQ runs one server per project on this computer; the first project starts and stops the others.

- **Today** and **Waiting on me** list what waits in all projects, with the project's name on each item, blockers first
  and then oldest. Done and Snooze are kept in the project of the item, so an item you dismiss is gone in every project.
- The project list in the header switches projects and shows how much waits in each. Ctrl+K has **Switch to …** too.
- A project that does not answer is named above the list. It may still be starting; if it stays, restart Sprint HQ.
- While a page of one project is open, HQ also runs the automatic checks and approved pipelines of the others.
- **Remove** stops a project's server and takes it off the list. Its folder stays. Add and remove projects in the first one.

Meetings, the last 24 hours, jobs and desktop notifications are still those of the project you have open.

## Choose a workspace

In setup or **Settings → General → Workspace**, choose the tools for the current profile. Existing installations
keep Development enabled if Sprint was on. Profiles that had Sprint off keep **Shared tools only**.
Changing this choice reloads HQ. It leaves projects, plans, service credentials and access permissions alone.

- **Product** opens Today with shared tasks, unanswered questions and ideas ready for review.
- **Development** opens Today with the existing Sprint tools. Old ticket links still work.
- **Both** starts in Development. Use the header or **Ctrl+K → Switch to Product** to change context.
  HQ remembers the last workspace and each workspace's page for this project and profile in this browser.
  Notes and Settings are shared and leave your place in each workspace intact.

To try a handoff with the DEMO fixture, choose **Both**, filter the Sprint board, then switch to Product.
Open **New idea**, type some notes and switch back to Development to see the same board filter.
Return to Product, enter `DEMO-4122` and choose **Open in Development**. HQ opens the newest local board
containing that key. **Back to Product draft** appears on the matching ticket when the draft has text.
Opening a ticket never creates or schedules work. A missing key leaves the draft open.

## From a customer request to a ticket

1. In Product, choose **New idea** or find it with **Ctrl+K**. Enter a title, the original request and an
   optional source. **Save idea** confirms a local Markdown file in `product/ideas/`. Unsaved input survives
   workspace switches in the same tab but is cleared on reload. Treat the idea folder as customer data.
2. Open **Inbox** and select the idea. **Shape with agent** starts a session of the agent you choose in the workspace.
   It reads project code and updates the brief, questions and drafts in that file. Use **Refresh** after it
   finishes. You can also use **Edit brief**, **Add question** and **Add draft** manually.
3. Answer open questions and check each ticket. Include a story, Given/When/Then criteria, a size, repositories
   and code impact. Split XL tickets. Warnings allow review. Errors block tracker publishing.
4. With Jira connected in **Settings → Services**, choose **Review and push**. Check possible duplicates,
   destination, issue type, summary, description and labels. Only **Create ticket** sends the reviewed ticket.
   The original evidence stays local unless you include it in a published field. Review each draft separately.
5. Open **Tickets** and select the idea to check status and sprint assignment. New tickets are unscheduled.
   With Both enabled, **Open in Development** shows the linked tracker ticket until it joins a local board.
   A separate developer can pick it up from Jira with the existing sprint planning workflow. HQ lists issues
   assigned to that developer in the selected sprint.

### Build an idea locally

Enable **Both** workspaces. On an idea without drafts, choose **Build locally** to create one item. To split an idea, use **Add draft** for each part and choose **Build locally** on each draft. You can build before the draft meets the requirements for tracker publishing.

Review the title, brief and repositories. Choose an existing sprint or use the continuous board. With no sprint, the dialog explains the switch to Kanban. **Plan first** and **Start implementation** open the session preview in Development. **Save for later** keeps you in Product. Use **Open in Development** and **Open Product idea** to move between the linked files. The plan captures the brief as submitted. Later edits to the idea do not rewrite it or publish anything.

**Contract examples** settle what should come out before an agent guesses it. "The CSV contains the orders I can see" can mean the visible page or
every matching order; *page size 2 · export the filtered orders → all 5 matching orders* cannot. Add them on the idea, with made-up data. They stay in
the idea file. **Build locally** lists them: the ticked ones go into a *Contract examples* table in the ticket's test plan, as ⏳ not run yet, and a
session or a background Implement run is told to build for those results and not to change them. Untick what belongs to another draft. Examples you
add or edit later do not reach a ticket that is already built, and **Review and push** does not send them to the tracker. Turn the card on in
**Settings → General → Contract examples**.

**When the brief changes after the handoff.** HQ keeps the *Success measure* and *Out of scope* as they were when you built the
ticket. When you edit them later, every ticket built from the idea before that edit shows **The Product brief changed after this plan was made**,
with the text before and after for each changed line. Formatting, the order of lines and line breaks do not count. For each change, on each ticket:

- **Accept into the plan** replaces the earlier text in the plan's Goal or Acceptance criteria with the new one, or removes it.
  Nothing else in the plan changes, so check that the criteria and steps still fit. It changes the scope, so earlier answers come back for
  review (see [Answer the agent's questions](#6-answer-the-agents-questions)).
- **Add to the plan** shows instead when the plan no longer has the earlier text, for example after a developer edited it. It adds the new
  text and leaves what is there. When a line should go and HQ cannot find it, or it has lines under it such as *Must exclude*, edit the plan yourself.
- **Keep the plan** hides the change on that ticket until the brief says something else.

A recorded *Must exclude* check stays under a line you accept a change for: check it again. The card needs both workspaces and does not show on
done tickets, on tickets pushed to the issue tracker, or on tickets built before HQ kept the submitted text.

Try the demo with **Product → Questions → Include every matching page?**. Answer the question and review
the export ticket. The demo uses a simulated Jira.

## Using Development day to day

The screenshots use the made-up `DEMO` project: none of the tickets, repos or people are real.

### Start from a feature description

Choose **Board → New work**, enter a title and describe the outcome you want. Select any repositories you already know about. You can leave the issue tracker disconnected. If you have no sprint, creating your first item switches the workspace to a continuous Kanban board. Otherwise HQ uses the selected board.

HQ saves a Markdown plan and a **Local** row. For example, `DEMO-L1` can sit alongside imported `DEMO-1`. The two have separate plans, branches and sessions. Tracker comparisons, updates and work logs skip local work.

With an agent enabled, choose **Plan first** to ask for an implementation plan and wait for approval, **Start implementation** to work directly from your brief, or **Save for later**. Review the prompt and choose an agent before launching. Cancelling the launch leaves the work on your board.

### 1. Start with what waits on you

![Today: what waits on you](screenshots/today.png)

**Today** starts with PRs awaiting your review, agent sessions that finished their turn or need approval, and open questions in plans.
For Codex sessions launched by HQ, approval alerts require a permission hook to report a request that stays pending for five seconds.
For other agents, a tool call that stays quiet for two minutes can also trigger an alert.

**Jobs** at the top right shows what is running without you: background agent runs, sessions that are working, local tasks,
CI builds of your ticket branches, jobs started from HQ and git fetches. They are grouped by ticket, tickets with a failure first; what finished today is folded under its ticket, and the buttons on top show one kind only. A run or local task can be stopped there. A session that waits for you leaves Jobs and shows on Today.

Press **Ctrl+K** to find a page or run a command. The tickets you opened last are on top of the list. After two characters, **Search** also looks for the phrase in
the selected sprint's tickets and plans, Notes, recent agent conversations and tracked files in the repos' main
checkouts. Use the arrow keys to select a result and Enter to open it. A code match shows the file and line
and opens the filtered repo list.

![Searching from Ctrl+K](screenshots/search.png)

Search shows up to eight matches per category. It checks the last 65,536 characters of conversation per session
and gives slow sources about a second to respond, so some matches may be missing.

**Log work** suggests the day's time per ticket from agent sessions and commits, with the commit subjects as the
comment. You correct the rows, and HQ adds them to the tracker. Time you already logged that day is taken off.

### 2. Read the board

![The sprint board](screenshots/board.png)

The **board** has one card per ticket, in lanes by status: planned, in progress, PR, blocked (when a ticket is) and done.

With two or more unfinished tickets, expand the file overlap check above the board to see which tickets plan to edit the same files. The warning never blocks a session. If both tickets change the same logic, consider finishing one first.

In the ticket plan’s **Repositories** table, add a **Planned files** column. Enter comma-separated paths relative to that repository, such as `src/cart.js, test/cart.test.js`. Leave it blank when unknown. The board compares exact file names within each repository, ignoring completed and hidden tickets. Missing lists count as incomplete. A shared file does not guarantee a merge conflict.

**Table** shows the same tickets as rows, with more detail and a filter per status; HQ remembers which one you use.
Drag a card to another lane, or use **Move** on the card, to change its status: a dialog shows what is written before anything changes,
and the status in Jira stays as it is. The board shows the status in the sprint README and in Jira, each
repo's stage from git (planned → branch → commits → pushed → merged), PRs with approvals and requested changes,
Jenkins results, sessions, open questions, and plan checks such as "no executed test plan before the PR".
The numbers at the top filter the board: click *stuck* or *plan checks* to see only those tickets.
The **Planning** row opens the ticket to start next, the deadlines of prerequisites, the reviewer capacity, and **Board vs Jira**,
which flags tickets that drifted apart or are missing from the board. The question mark in a card explains the lines it reads from a plan.

**GitHub Issues** works with one GitHub.com repository per profile. In setup or **Settings → Services → Issue tracker**,
choose GitHub Issues and enter a repository URL such as `https://github.com/owner/repo`. Create a fine-grained personal
access token restricted to that repository with **Issues → Read-only**. Save it and use **Test** in Settings to check
your account, repository and Issues access. GitHub and Jira tokens are stored separately in the encrypted file.
For sprint planning with an agent, sign in to the GitHub CLI separately. The prompt uses `gh issue view` with the
selected repository and the numeric part of each ticket key. HQ keeps the saved token out of prompts.
In the demo, select GitHub Issues, enter `https://github.com/demo/shop` and save a dummy token such as `demo`.
Open DEMO-4033 and expand **Details** to see the sample description and comment.

Profiles share tokens for the same provider. Switching providers requires saving a token again.

Open an existing local ticket such as `HQ-42` to read issue #42, including its Markdown description and comments.
The status links to GitHub. Reads are cached for five minutes. The selected repository determines which issue
you see. Pull requests are excluded. Sprint dates and plans stay local. GitHub access defaults to read only.

### Comment, close or reopen

To enable writes for this profile, grant your fine-grained token **Issues → Read and write** for the selected
repository. Save the token and select **Read and write** under **Issue access**. The connection test checks read
access. GitHub checks write permission when you submit. Changing repositories in Settings resets access to read only.

In **Add ticket** or **Plan a new sprint**, expand **Create an issue**. Check the repository, enter a title and
an optional Markdown body, then choose **Create on GitHub**. HQ shows the new issue link and selects it for
**Import selected issues**. You can also close the dialog to leave the issue on GitHub only. If import fails,
keep the link and retry **Import selected issues**. If you closed the dialog, find the issue by its URL.
If creation itself times out, check the repository before creating another issue.

Open a ticket linked through the picker. Choose **More → Comment** for a Markdown comment, or use the release or test
tab to review and post a summary. **More** also has **Close issue** when open and **Reopen issue** when closed.
Check the repository and issue number in the dialog before confirming. These actions leave your local card in place.

HQ checks the issue again before posting. If the request fails, the dialog keeps your draft. If the outcome is
uncertain, check the issue on GitHub before submitting again. HQ never retries a write automatically.

### Pick GitHub issues for a board or sprint

Choose **Add ticket** on the board or **Plan next sprint** to start a local sprint. The picker lists all open issues,
including unassigned work. Use **Assigned to me** to narrow the list, or enter `42`, `#42` or the full issue URL from
the connected repository and choose **Find**. Direct lookup also accepts closed issues. Selections persist while you
change filters. **All open** returns to the full list.

Choose **Import selected issues** to add planned rows and starter plans. You can also switch the ticket source to
**Plan with an agent** for the existing prompt workflow. Importing again leaves existing rows, plans and dates untouched.
If a key already exists, confirm the link before importing. Keep `ref/issue-links.json` with the workspace plans.
It records the GitHub URL for each imported key across sprints and Kanban. A profile connected to another repository
can still open the original link, but must switch back to read the issue. Changing profiles never reassigns the key.

### Compare linked issues

On a sprint or Kanban board, **Board vs GitHub** checks only tickets linked through the picker. The comparison
includes unassigned issues. It flags a closed issue when the local work is unfinished and an open issue when
the ticket is done locally. An open issue can be planned, in progress or in review. A closed issue shows the
closure reason when GitHub supplies one.

HQ polls the current board every five minutes. Use **Rescan** to refresh sooner. A missing or inaccessible
issue appears as unavailable until HQ can read it again. If GitHub limits requests, HQ waits for the retry time
even after a rescan. Checking an issue never changes the local status or writes to GitHub.

**Stuck** (a filter, and a count above the board) lists only the tickets that wait on something, the longest wait
first, each with a link to the tab that unblocks it. A ticket is stuck when it is blocked, a build is red, a PR has
changes requested or no review after 2 working days, a question is open, it is in progress without a commit or a
session for 3 working days, or the sprint ends in 2 working days and it has no PR. The age comes from the PR, the last
commit or session, or HQ's event log. A reason without an age either has no time (an open question), or it started before HQ saw it.
HQ logs only while it runs.

### 3. Plan the sprint with an agent

![Plan a new sprint](screenshots/plan-sprint.png)

**Plan next sprint** takes the next sprint's tickets and dates from Jira and writes the prompt. Choose the
agent: it starts in the workspace, reads every ticket and repo without changing anything, and shows you the board and a
plan per ticket. It writes the files only after you approve them. Claude Code starts in plan mode and Codex with a
read-only sandbox. Copilot starts in plan mode when its version has that option; otherwise it asks before each write.

### 4. Work a ticket

**Test plan warnings** keeps unfinished results visible in the workflow. Use the template’s Result column.
At least one pass is required, with no pending, unreadable or failing cases. Skip the step to defer it
and record a reason, or mark it done manually. Undo restores the check. Turning off Test plan warnings
in Settings → Automation restores the check for failures alone.

![A ticket page](screenshots/ticket.png)

The ticket page opens on **Next step**: the workflow with the step the ticket stands at and what you can do there, then
**Needs you** (waiting sessions, red builds, PR feedback, open questions, plan checks) and what the step works on. The plan
is there while you plan; later it is under **Plan**. The panel on the right shows the ticket's status, repos, changed
lines and links, and opens the other views, such as Repos, Changes, Test plan, Sessions and Timeline. **Panel** hides it, and
HQ remembers that. In a narrow window **Panel** opens it over the page. **Start session** has
task presets: implement, write and run the test plan, review, PR description, fix the build, address PR comments,
post-completion task, refresh from the tracker, clarify the requirements. Their texts are editable in **Settings → Task presets**, and a Markdown file
of your own there becomes an extra task. Choose Claude Code, Codex or Copilot. Changing agents keeps your prompt, task and folder. Confirm sharing if another session may be using the folder. Start opens Windows Terminal, where you review permission requests. **Copy prompt** works even when setup is incomplete.

Under **Settings → Agents**, choose the default for new tickets. Without one, HQ offers the first agent that is ready. HQ remembers the last successful start on each ticket. To use your ChatGPT subscription, sign in to Codex and click **Check again**. If another tool is named codex, set the server environment variable `HQ_CODEX` to the full path of OpenAI's `codex.exe` and restart HQ. The demo simulates all three agents.

**Start with Codex** or **Start with Claude Code** on a session opens a new conversation. Review the handoff and add notes before starting. It references the plan and ticket context. Previous messages stay in the original conversation. HQ links new launches to tickets even when you edit the first line.

![A test plan with a failing case](screenshots/test-plan.png)

### 5. Keep an eye on every session

At launch, list paths you expect to edit. For 30 minutes another launch in the folder shows the
owner and claim before sharing. The normal active-session warning still applies after expiry.
Claims are advisory. Editors and processes outside HQ can still change those files.

The **Agents** workspace opens on **Live agents**. Each open board ticket can have several sessions. A session linked to multiple tickets gets one card with links to each ticket. Waiting and approval requests appear before working sessions. Cards lead with the last reply, followed by branch, pull request and build status, and today's usage when available.

![Live agents](screenshots/agents.png)

If another session needs attention outside the open board tickets, **Show them in All sessions** lists every session that needs you, including those on done tickets. Idle and closed sessions appear only in **All sessions**.

![All sessions](screenshots/sessions.png)

**All sessions** lists active and past conversations for the current sprint or Kanban time window. It includes Claude Code, Codex and Copilot sessions, also those you started yourself in a terminal, desktop app or editor, read from the transcripts each agent keeps on this PC. Filter by agent, state or board membership, or search by ticket, folder or reply. Turn off **Hide done tickets** to include completed work. Your filters stay when you leave and come back; a search or attention link applies only to that visit. Terminal open means the CLI was launched. Check terminal means HQ lost the status signal. A closed session says nothing about ticket completion.

HQ reads the state, tokens and conversation ID of a session from its transcript. For Codex updates at once, expand **Codex hooks for exact resume and live activity** under **Settings → Agents**. Merge the displayed entries into your Codex hooks file and review the HQ commands in `/hooks`. The optional hooks record the root session ID, state, timestamps and pending tool name. Refresh older hook configurations to enable permission alerts. For HQ launches, a Codex PermissionRequest triggers attention after five seconds unless the tool finishes first. Silence alone never triggers a Codex approval alert. Work log uses confirmed activity, excluding idle terminal time. When HQ finds no conversation ID, **Open Codex history** lets you pick a chat in its original folder.

Sessions use these states: *working now*, *waiting for
you*, *approval?* (a permission request, or for other agents a tool call quiet for two minutes) or *idle*. Each row shows the last
reply, the branch, the last local build and the tokens used. **Resume** reopens the session in Windows Terminal.

**Live session state** (Settings → Agents) adds Claude Code hooks: a session then tells HQ when it
starts a turn, stops, or shows a permission prompt, and the state changes within a second — *needs approval* comes from
the prompt itself, and a long build stays *working*. Sessions HQ starts get the hooks automatically; for sessions you
start yourself, the card has a snippet for your own `~/.claude/settings.json`.

![Agent usage per day, ticket and session](screenshots/usage.png)

**Agent usage** adds up the tokens of all agents per day, ticket and session. Copilot writes its tokens when a session ends. Click a bar to see one day; the numbers of each day are under **As a table**. The board row and the ticket page show a ticket's tokens
with their cost at the API list prices; with a budget per ticket (Settings → Agents → Background runs and budget) that chip turns
amber at 80 % of it and red above it, and sessions still start. Background runs have their own cost column on the page.

**Background runs** count against the same ticket budget. The dialog lets you choose the agent.
A run answers one question: **Triage** a failed build, **Suggest fix** for a review comment, **Review** a branch, or write its
**PR description** (the last two are on the ticket's Changes tab). A review lists findings with severity, file and line: tick the
ones to fix, and **Fix in session** puts them into a session's prompt. A description is saved into the repo's part of
`<KEY>-pr.md`, where **Create PR** picks it up. All three agents can only read: Claude Code and Copilot with their reading tools alone, Codex in its read-only sandbox, where it
can read files outside the worktree too. Claude Code stops at the run limit. Codex and Copilot report no cost, so they
stop only at the time limit and each run counts with the whole run limit.

Under **Settings → Agents → Background runs and budget**, choose a Claude model for each kind of run,
or leave it at the CLI default. Codex and Copilot use their own default model. Before you start, the dialog shows
the model and the remaining budgets at API list prices.

By default, HQ reserves $10 per read-only run. Each ticket has $100 per sprint for sessions and runs together.
All background runs share a $500 daily limit. Existing explicit settings take precedence.
Set defaults by step in **Settings → Agents → Background runs and budget**. Open **More → Budgets** on a ticket
to override its total or the maximum for each execution of a step. Clear an override to inherit the default.
A zero ticket budget uses the background-only limit ($100 across saved runs). Zero for a step disables that step.

When the next run would exceed the ticket or daily limit, automation stops. **Start manually** opens a preview
with projected spending. Confirm the extra spending for that run only. The run limit still applies.
Use **Resume** separately to restart automation. Delegated and competing groups still require the full budget. Set the daily limit to zero to disable all background runs. Run costs come from the saved runs in
`workspace/runs/`. Deleting those files resets the corresponding totals.

**Write runs** default to $25 per run. Start them manually or approve specific automatic steps on a ticket. Set the write limit to zero to disable them. Claude Code can edit one clean worktree
with no shell access. The default time limit is 20 minutes. The dialog shows the folder, prompt and command.
Start **Implement in the background** from the Implement step after approving the plan. Open a Triage answer for
**Fix it in the background**, or a Suggest fix answer for **Apply in the background**. A successful rework with
changes opens a reply draft for the original thread. **Review reply** reopens it. Only **Post reply** sends it.

Use **See the changes** to review the diff, then test, commit and push manually. After a build fix, the first
finished build on a descendant commit gives the branch a green or red verdict. HQ checks recent Jenkins Git
revisions during the normal build poll. Missing revision data can leave the verdict pending.
When three read-only attempts fail with the same error, prompt and revision, the next preview suggests
pausing for new evidence. A changed commit, updated prompt or successful run resets the warning.

Each triage or suggestion allows one background repair on the same revision. Open the repair result
and choose **Verify with a local task**. Confirm the command that reproduces the failure. A local
result does not replace CI. If the repair fails, investigate again before another attempt.

**The ticket pipeline** lets HQ start the next step of a ticket. You start each step yourself until you press
**Automate steps** under the workflow on the ticket page. The steps are fixed: implement, test plan, review, fix the findings, PR description; the triage of failed builds
runs next to them. Per step you choose *off*, *ask me* (it shows on Today with a button that opens its dialog) or, for background runs, *automatic*. HQ's own code decides when a step is done, so deciding costs no tokens. Each step runs
once per repo and each failed build is triaged once, one automatic run at a time, within the limits above and with no second try
after a failure. At a limit the pipeline stops and says so on Today until you press **Resume**. A step that needs a worktree, or
whose worktree is behind origin, waits and says why. **Pause** stops the whole pipeline. Pushing, creating the pull request and
merging are never automatic. The modes a ticket starts with are in Settings → Agents → Ticket pipeline.

**Automatic writes** are selected by default for new Claude Code pipelines with a ticket worktree and positive write limits.
In **Automate steps**, check the selected worktree or choose one if there are several. **Turn on with automatic edits**
approves the displayed steps for that worktree. Existing pipelines keep their saved choices. Implementation waits for the Implement step and an in-progress plan.
**Repair after triage** and **Apply PR suggestions** act on successful investigations started after approval,
on the selected branch and revision. Enable automatic triage separately if you want new failed builds investigated too.
Each investigation allows one repair attempt. A dirty worktree waits for review. Review and commit edits yourself.
Pausing prevents new starts. Use Sessions to stop a run already in progress.

**Agents → Live agents** shows active background runs across all tickets, followed by results for runs started
today. The daily total includes reservations for active runs started today. A run that crosses midnight stays
visible while active and counts toward the day it started. Choose **Open answer** to read a result or **Stop**
to confirm stopping an active run. The ticket's **Sessions** tab keeps the full history.

If you stop a run or it times out, HQ counts the full per-run limit against both budgets because the CLI didn't
report a final cost.

### 6. Answer the agent's questions

![Answering a question](screenshots/answer.png)

When the agent needs a decision, it writes the question into the plan's *Open questions* together with who to ask.
**Answer** ticks the question and writes `ANSWERED (scope …, date): …` under it. Then resume the session and tell it to go on.
The **Questions** page groups all open questions by person, which is handy before you meet the product owner.

**Clear up vague requirements before coding.** On the ticket's **Questions** tab, **Ask a question** adds one of your own with
who to ask. **Clarify the requirements** on the Plan step starts a session that looks for requirements with more than one
reading and writes a question for each. It changes no code.

The `scope` mark in an answer stands for the plan's *Goal* and *Acceptance criteria* at that moment. When their wording changes,
the answer turns into an open question again, marked **review answer**, on the ticket, the board, Today and in what agents read.
**Review answer** shows the earlier answer: save it again if it still holds, or write the new one. Both stay in the plan.
HQ cannot tell which answers a change affects, so all marked answers of that ticket come back. Formatting, ticked criteria,
recorded exclusion checks and the rest of the plan do not count as a change; a new *Must exclude* line does. A change in the tracker counts once the plan has it (**Refresh plan**), and
an answer without the mark, such as one an agent wrote into the plan, never comes back. The switch is **Settings → General →
Clarify requirements** (on by default). Off, answers have no mark and stay answered.

### Say what a correct result must not contain

A result can meet a criterion and still be wrong: an export with every order that also shows the hidden columns. The
**Acceptance criteria** card below the plan lists the criteria of the plan. **Add must exclude** writes the forbidden outcome
under its criterion:

```markdown
## Acceptance criteria
- Export CSV: one row per order that matches the filter
  - Must exclude: Hidden columns
    - VIOLATED (by hand, 2026-12-20): the file has the column internal_margin
```

Open the result, then choose **Record check** and say whether it contains the excluded thing and what you looked at. HQ
does not check the result itself. The card shows **not checked**, **violated** or **not found** beside the criterion, with who
recorded it and when. A violation is also a plan check, so it shows on the board, even when every test case passes. With the ticket in PR,
the lines nobody checked are listed there too. The last check counts and earlier ones stay in the plan. After a
change to the code, check again: HQ does not know that a check is out of date.

**Name a wrong result.** Numbers are easy to meet by accident: a file with 86 copies of the first order still has 86 rows. Under
a criterion with an amount (*86 rows*, *within 2 seconds*, *one row per order*) the card asks which wrong result would still meet
it. What you enter becomes an ordinary *Must exclude* line, here `- Must exclude: 86 copies of the first order`, and
the question goes away. It is only a question: it blocks nothing and is not a plan check. HQ does not ask under criteria without an
amount, where the number only names something (a date, a ticket key, a version, HTTP 404), where something is excluded already, or on a done ticket.
A new line changes the scope, so name wrong results before you answer the open questions, or the answers come back for review.

The lines go to agents as well. **Review** looks for changes that can produce a forbidden outcome and lists them with its findings,
and the test plan gets a case per line. Neither marks a line as checked.

HQ reads the criteria from the list or the paragraphs under `## Acceptance criteria`, or else from the list under `## Goal`. You can
also type the lines in the plan, or in the criteria of a Product draft before you build it locally. A plan without criteria
shows no card. The switch is **Settings → Project → Forbidden outcomes**. When it is off, HQ ignores the lines and leaves them in the files.

### Check a change against the ticket

A change can work and still not be what the ticket asked for. Turn on **Settings → Project → Requirement check**, and an agent review
also answers for each acceptance criterion and each *Must exclude* line:

- **not met**, first in the table. It is among the findings too, so you can fix it, note it or save it for later like any other.
- **cannot tell**: the agent did not see enough, gave no answer, or said *met* without naming a line. On a ticket with several repos, what belongs to another repo is here.
- **met**, with the file and line that show it.

Below that, **Not asked for** lists changes that belong to no criterion. The table is above the findings: in the answer under **Sessions**, in
**Agent review** on the Changes tab, and on the review of a pull request. A pull request is checked when its branch has the key of a ticket of the sprint.

HQ takes the criteria from the plan. Without a plan it reads the list under an *Acceptance criteria* heading in the ticket's description. When there are
none, the review says so and otherwise runs as usual. A new commit, or a change of the goal or the criteria, marks the table as out of date; ticks and status changes do not.
Edits you have not committed do not mark it. With *Forbidden outcomes* off, the *Must exclude* lines are left out.

This is an agent's reading of the code, not a test result. It does not change the verdicts under **Test plan → Acceptance evidence**, and HQ posts nothing by itself. When you
post the review of a pull request, what is not met is in the comment that the dialog shows you.

### Look for security problems only

A general review spreads its attention. Turn on **Settings → Agents → Security review** for a second review that looks only for what an attacker could use because of the change:

- On a ticket: **Security review · Agent** on the **Changes** tab, next to **Review · Agent**.
- On a pull request: **Security review** on its changes, or under **More** in the list. HQ checks out the pull request in the folder it also uses for **Review with agent**.

The agent only reads files. Each finding says who could attack, how, what they get and the smallest fix. One that names no attacker or no steps is marked **unproven**: check it before you act on it.
An empty list is a normal answer, and it is not proof that the change is safe.

The findings show on their lines, together with those of the general review, and you can note, dismiss or save them in the same way. In the Findings inbox their title starts with *Security:*.
**HQ never posts them to a pull request**: **Post to …** leaves them out, because a way to attack should not be public before it is fixed.

When a change touches files whose names speak of authentication, permissions, secrets, uploads or dependencies, the review screen suggests this review until one has read the newest commit. HQ starts it only when you confirm.
The suggestion goes by file names alone, so no suggestion does not mean there is no risk.

Each run has its own limit and model in **Settings → Agents**, and its cost counts for the ticket. A pull request without a ticket of the sprint counts on its own. The review does not scan the whole repository, attack anything or look up known vulnerabilities of dependencies.

### Try the values around a limit

Mistakes hide next to a limit: a list with a page size of 50 works for 12 matches and shows an empty second page for exactly 50.
**Boundary cases** under a criterion on the Plan tab suggests what to try for three kinds of limit:

- **Page size**: 0, 1, one less, exactly the size and one more. For 50 that is 0, 1, 49, 50 and 51.
- **A count**: 0, 1, and the numbers around the smallest and the largest allowed.
- **A date range**: the end of the day before, the start of the first day, the end of the last day, the start of the day after, and a 29 February in between.

When the criterion states exactly one limit (*page size of 50*, *at most 10 files*, *from 2026-03-01 to 2026-03-31*), HQ fills it in for you to
check. Otherwise it leaves the fields empty and you enter the limit. For a date range it always asks whether the last date belongs to it.
Dates are calendar days. HQ does not know the time zone of your app, so add cases for clock changes yourself.

Each case has an expected result that you can change. HQ suggests one only when it follows from the limit, and leaves it empty when the
criterion does not say, such as what a list with no matches shows. Tick the cases you confirm: only those are written, as ⏳ not run yet,
to a *Boundary cases* table under *Test cases* in the ticket's test plan. HQ creates that file when there is none. The rows already there and the plan do
not change, and the same case is not added twice for one criterion. A session that writes and runs the test plan is told to keep your expected
results. While no case in a test plan was run, the *Test plan* step is not done.

The switch is **Settings → Project → Boundary cases**. It needs *Forbidden outcomes*, which shows the criteria. Off, the button is gone and the cases stay in the test plans.

### 7. Follow PRs and builds

![Repos, PRs and Jenkins builds of a ticket](screenshots/ticket-repos.png)

The **Repos** tab shows each repo's branch, how far it is ahead of or behind the base branch, its worktree and last
commit, the Bitbucket PR with its reviews and comments, and the branch's last Jenkins build. From here you can create
worktrees and start the artifact or deploy job.

#### Run a local test, lint or build

For an npm project with a package lock, choose **Dependency audit** to run `npm audit --json`.
This sends dependency information to the configured registry. HQ never applies fixes. With Local task
history on, the latest dated severity summary and top five affected packages appear in Repos.
Local test history also stores up to 200 top-level TAP test names and outcomes from the retained
console tail per test run. Repos flags conflicting outcomes at the same clean revision, platform,
architecture, Node version and time zone. These are leads for investigation. Other inputs can differ.

With **Local task history** enabled, expand **Task history** in Repos to see results after a restart.
HQ keeps the latest 200 task records across the workspace in `.config/task-history.json`, without console
output. An interrupted run had no recorded finish when HQ restarted. Check the process before retrying.
Disabling the feature hides history and stops new records. Delete the file with HQ stopped to clear it.
When you reopen Repos, a different commit calls for a rerun. An unavailable checkout or local changes
at launch or inspection leave the result unverified. A pass describes the original run only.

On **Test plan → Acceptance evidence**, link a criterion and a named assertion to a current task
and a source line or artifact. Links live in `.config/evidence`. Changes to the plan, test plan or
checkout invalidate the link. A missing or expired receipt leaves the evidence unknown.
List promises under **## Acceptance criteria** in the plan. Each named assertion starts as unknown.
Compare the expected value against the observed output yourself. HQ checks exact text after trimming
outer spaces. A match requires a current passing task, a mismatch shows unmet. This read-only comparison
stays in the browser and resets on refresh. It does not certify the source or mark the ticket done.

Add an optional **Required checks** column to the repository table in `REPOS.md`. Enter task names
such as `test, lint` or `build`. With Local task history enabled, Repos shows the latest result for
each required task and its revision. Missing results and unavailable commands stay visible.
These checks are advisory. They never launch commands or merge changes.

#### Read a change and send notes to the agent

![A ticket's change with a note on a line](screenshots/changes.png)

**Changes** on a ticket shows one repo's branch against its base branch, one file at a time, with new and uncommitted files.
**Guided** order puts the code to read closely first, then tests, configuration and documentation. Generated files,
renames and changes of indentation come last. These groups come from file names and the diff itself, not from an agent.
Press `j` and `k` for the next and previous file and `s` for side by side.

With **Review tools** enabled in Settings → Automation:

- **Mark read** (`v`) opens the next unread file. The mark belongs to the content: a commit or a rebase keeps it, an edit
  turns it into *changed again*.
- Select a line number to write a note. Shift and a second line number make it a range. Notes stay after a restart.
- **Send notes** opens the session dialog with the notes, the worktree and the task *Address my review notes*. The agent
  finds them with their code in `context/<KEY>.md`, or through the `review_notes` MCP tool. If the files changed while
  you were writing, HQ asks you to look at the new version first.
- **New since my review** then shows only what changed after you sent the notes, or after you marked the last file read. Each
  note says whether its lines changed, something nearby changed, or nothing did. **Resolve** removes the note, **Ask again**
  puts it in the next batch. A changed line does not prove that the note was followed, so read it.

When an agent has reviewed the branch (**Review · Agent** above the code), its findings are on their lines. **Add to my notes** turns
one into a note that you can edit and send, **Dismiss** hides it until the next review. A finding whose line has changed since is at the
top of its file, with the line it was about. The full review stays under **Sessions**.

Above the code are the commits that changed the file. With **Local task history** enabled, it also names the acceptance criteria that
have a linked test in the file, with *met*, *unmet* or *unknown*. Link tests under **Test plan → Acceptance evidence**.

HQ never refreshes the code while you read: a message offers the new version. Marks, notes and a copy of the version
you read are in `local-reviews/` in the workspace, which Git ignores. **Clean up** on a merged ticket deletes them with the worktree.

#### More review tools

**Review with agent** holds paired verdicts until both reports are complete. An optional extra case
goes to the second prompt only. The agents still share local filesystem access, so this is not a
security boundary. Uncheck the hold option to use the previous single-result behavior.
For tickets with multiple branches, **Changes → Review together** links each PR to its repository
and the shared test plan. Use **Move earlier** to keep the reading order in this browser. Each PR
retains its own approval.
For up to 20 committed `*.schema.json` changes, enter supported old and new consumers as
`Importer: orderId, date`. The browser compares top-level field names against the merge base
and branch head without executing either version. Names alone cannot verify types, nested objects,
required fields or runtime behavior. Added, deleted or unreadable schemas can leave results unknown.
With Review tools and Local task history enabled, **Changes → Which tests should run first?**
accepts a local JSON coverage map. Include `changed` file names and `failures` from a previous full
run to replay the selection. The ten suggestions prioritize previous failures. Always run full CI.
For an offline comparison use **Test plan → Compare two export captures** with the same scenario
identifier and two sanitized local response samples. HQ compares IDs, duplicate counts and order.
The two isolated builds must produce the captures separately.
The PR changes page groups overlapping current human and agent notes by line. Expand the perspectives
below the diff to save a decision and evidence in this browser for that revision. Clearing and saving
removes the local decision. The original findings and comments stay intact.

On **Repos**, choose **Run task** next to a repository. Create the ticket worktree first if needed. Choose the task and check the command, script text, folder, branch and uncommitted changes. Confirm **Run** only for a project you trust. Build tools, plugins, wrappers and npm lifecycle hooks run as your Windows user and can change files or access the network. HQ does not install dependencies for you.

![Local test result and console on the Repos tab](screenshots/local-tasks.png)

- For npm projects, HQ reads the root `package.json`. It prefers `test:ci` over `test` and offers `lint` and `build` when present. Angular, React, TypeScript and Fastify use the same rule. Use a one-shot script for watch-based tools. Tasks have no interactive input.
- For a root `pom.xml`, HQ offers `mvn -B test` and `mvn -B package`. Package can run the tests again. HQ prefers the worktree's `mvnw.cmd` over Maven on PATH.
- To override detection, add **Test**, **Lint** and **Build** columns to the repository table in `REPOS.md`. A blank cell detects the command. A dash disables it. For a mixed project, specify the command for any ambiguous task.

| Repo | Path | Base | What it is | Test | Lint | Build |
| --- | --- | --- | --- | --- | --- | --- |
| web | `C:\code\web` | main | Frontend | `npm run test:ci` | | `npm run build:prod` |
| orders | `C:\code\orders` | main | API | | `mvn -B checkstyle:check` | `mvn -B verify` |

Overrides accept a named npm script or a Maven goal (test, package, verify or plugin:goal) with optional -B. Use an npm script for additional flags. HQ passes a limited build environment and skips the user npm configuration. Install dependencies separately if your registry needs credentials.

One task can run per repository across its worktrees. **Stop** asks for confirmation and ends the process tree. HQ also attempts to stop tasks after 30 minutes. Navigation leaves tasks running. The latest console per ticket and repository is available until HQ restarts. The console keeps up to 256 KiB per run with an 8 MiB total limit. Avoid printing secrets. HQ masks known integration tokens, but other sensitive output can still appear. Only action summaries enter the timeline. Local tasks leave Jenkins status and workflow steps unchanged.

Try **DEMO-4033 → Repos → web-app** in the demo. Test passes, Lint fails intentionally and Build runs for 45 seconds so you can try Stop.

#### Create a PR or investigate a build

A pushed branch without an open PR has **Create PR**: the dialog starts with the title and description the **PR
description** session wrote to `<KEY>-pr.md`, the repo's base branch, and the reviewers: the default ones and the
owners of the changed files in `CODEOWNERS`. Change what you want, then create it.
**Merge PR** shows Bitbucket's merge checks, the approvals and the builds first. It merges only when no check blocks and
the PR is still the one you looked at.

![Fix a failing build](screenshots/fix-build.png)

When Jenkins is red, **Fix failing build** puts the failed stage, the failing tests and the log's error lines into the
prompt, so the agent starts from the real failure. **Address PR comments** does the same with unresolved review comments.

### 8. Review other people's PRs

For a connected host with Code Insights, choose **Quality reports** on the PR list or ticket’s
Repos tab. HQ requests the current PR head and shows up to 20 reports with up to five annotations
each. No report means no published evidence. It does not imply a pass.

![Pull requests to review](screenshots/prs.png)

![An agent's review of a PR](screenshots/pr-review.png)

**Pull requests** lists the PRs waiting on your review. Open one to read its changes in HQ, on the same screen as the changes of a
ticket: one file at a time, with read marks. The open comments are next to the lines they are about, and you **Reply** to them there.
After you marked the last file read, **New since my review** shows what later commits changed. HQ takes that from your clone, so
it needs both commits there. After a rewritten branch all changes show, and files whose changes are the same stay read. Lines
between the changes can be opened when the PR's commit is in your clone. The findings of an agent review are on their lines
until the PR gets a new commit. When the PR is for a ticket of the sprint, **Start
session** starts an agent on that one comment. **Save for later** keeps a thread in the [findings inbox](#all-features) instead of
handling it now. Files of more than 5,000 lines are left to Bitbucket. **Review with agent** checks the PR
out into its own worktree and runs two read-only review sessions. Their findings come back per file, the file with the worst one first, with
line and a suggested fix. A line number opens the changes at that line. Reply, approve, request changes, decline or post the review to Bitbucket, each through a dialog.

### 9. Standup and sprint review

![Standup: what to say, ticket by ticket](screenshots/standup.png)

**Standup** gives you sentences to say, ticket by ticket: Status, Next and Waiting, with problems first. HQ makes them from
what changed since your last workday: status changes from the workspace's git history, commits on ticket branches, PRs and CI.
**Copy as Markdown** and paste them into chat. The full report is under **If someone asks**.
**Regenerate with agent** has a background run reword the lines: say what should be different, for example "shorter". Claude Code
uses Haiku unless you choose another model in Settings → Agents. The run counts toward the limits per run and per day, not toward a ticket. It
only rewords what HQ knows, and a ticket that changes afterwards goes back to HQ's wording.

**Sprint review** works the same way for the whole sprint: a bar with how far it got, then what to say per ticket, finished work first,
then what is still open and what holds it up. Commits, pull requests and builds are under **If someone asks**. **After the release** has the optional
parts you turn on in Settings: release notes to share, new errors after a release (Sentry) and feature flags to remove.

![Flow: where each ticket spent its days](screenshots/flow.png)

**Flow** has one bar per ticket of the sprint: working, waiting for a first review, in review, and the waits you marked, all on
the same scale, so the longest wait stands out. The numbers are under **As a table**, with the medians per sprint below.

## Try it on the demo

`npm run demo` builds this demo and runs the app on it at http://127.0.0.1:4790. It creates the workspace, git repos
with ticket branches and session transcripts in `%TEMP%\hq-demo\<port>` (wiped and rebuilt on every run; `HQ_DEMO_ROOT`
picks another folder, `PORT` another port). Bitbucket, Jenkins, Jira, Confluence, Sentry and Grafana answer from made-up data inside the
server process, and the demo repos push and fetch local bare repos under `demo\_remote\`, so nothing leaves your machine and
your own tokens are not read. A control port at PORT+1 (http://127.0.0.1:4791/__mock/writes) lists what HQ asked the
fakes to write and can reset them or make them fail. The agents are fakes too (`scripts/demo/fake-claude.mjs`, `fake-codex.mjs`, `fake-copilot.mjs`): background
runs answer from it, and a session opens in Windows Terminal, writes a transcript and, once **Live session state** is on, sends the hooks a
real one would. `npm run demo -- --kanban` builds the same tickets as one Kanban board, with the cycle times of earlier
tickets in the event log, so aging work, Delivered and archiving old done rows have something to show.

Features that are off by default are on in the demo, except GitHub (it would replace Bitbucket) and the Codex app. Places to start:

- **Product**: open *Export filtered orders* for demand, trials, assumptions and a proposed split. *Order again from the order history* has
  two customers behind it, so **Scout one draft** finds a proposal.
- **DEMO-4109**: a success measure with a check-in that is due, a reply to the requester and a flag to review. Compare 4109 with 4031 under
  **Reusable checklist**.
- **DEMO-4033 → Decisions**: a decision to revisit, and a learned note it may contradict.
- **Sprint review**: release notes to share, feature flags to remove, and the errors of release `orders-service@2.4.0`.
The `verify-demo` skill (`.claude/skills/`) walks a change through all of it; [plan-demo-mocks.md](plan-demo-mocks.md)
has the design. `npm run demo:screenshots` builds it in `C:\code` (the paths the pictures show), captures
the pictures above into `docs/screenshots/` with headless Edge or Chrome, and stops.

To set up an empty workspace of your own without touching your real one, start the app with `HQ_WORKSPACE` pointing
at an empty folder and `HQ_FETCH_MINUTES=0`; the setup wizard opens.

## Workspace

Everything the app writes lives in `workspace/` inside the app folder (git-ignored here; `HQ_WORKSPACE` points
elsewhere). The setup wizard asks for your project key, branch naming, the folder your repos are cloned into, the issue
tracker and Jenkins, then creates:

```
workspace/
  CLAUDE.md, REPOS.md, templates/   working rules and plan / test plan / release info templates (from workspace-template/)
  sprint-<N>/                       README.md board + <KEY>-<n>.md plan per ticket (+ -test-plan.md, -post-task.md, -pr.md, -pages.json)
  notes/, reviews/
  wiki-cache/                       copies of linked wiki pages for agent sessions (git-ignored; safe to delete)
  events/                           what HQ saw and did, per month (git-ignored)
  events/usage/                     starts, retries and outcomes of tasks, workflow scripts and background runs: no ticket, text or path;
                                    never sent anywhere; HQ_USAGE=0 turns it off
  runs/                             answers of background runs (git-ignored; safe to delete)
  pipelines/                        the tickets whose pipeline you turned on, and what it started (git-ignored)
  findings/                         problems noticed outside the active ticket, one file each (git-ignored)
  errors/                           production errors HQ showed you or you decided on, with masked log lines (git-ignored)
  context/                          what HQ gathered per ticket for agent sessions (git-ignored; safe to delete)
  .config/                          settings.json, secrets.bin, vault.bin (DPAPI-encrypted; git-ignored in the workspace too)
  .mcp.json                         the sprint-hq MCP server for sessions started here (written by HQ; other entries kept)
```

The workspace can be its own local git repository (the wizard offers it): plan history, standup "then → now" and
**Commit plans** use it. Nothing is ever pushed.

## All features

- **Board**: the latest `sprint-<N>/README.md`, as lanes by status or as a table. Per ticket: stage per repo from git (planned → branch → commits →
  pushed → merged), plan checks, linked agent sessions (working / waiting for you), last build, open questions.
  The Stuck filter: why a ticket waits, since when, and the tab that unblocks it.
- **Ticket**: Plan · Timeline · Repos · Changes · Test plan · Sessions · Questions · Checks · History · Post-completion,
  opened from the panel on the right. **Next step** comes first: where the ticket stands and what to do there. Once the ticket is
  done, confirm the release there to draft replies and schedule the success check-in.
- **Write actions**, each behind a dialog: set status, ask or answer a question, add and check a "Must exclude" line, add boundary cases to the test plan, create / clean up worktrees, fetch all,
  commit plans, start or resume an agent session with task presets (implement, test plan, review, PR description, fix
  build, PR comments, post-completion task, refresh from the tracker, clarify the requirements), plan the next sprint, add tickets to a sprint.
- **Triage** on a failed build (ticket → Changes) and **Suggest fix** on a review comment (Pull requests → a PR's changes):
  the agent you choose reads the branch's worktree in the background and says why the build failed, or suggests a change and a reply. The
  answer is on the ticket's Sessions tab. The run can only read files and stops after five minutes or at its cost limit.
- **HQ tools for agents** (Settings → Agents, on by default): HQ registers itself in the workspace's `.mcp.json`, next to
  any servers already there. A session in the HQ folder can then read a ticket, its plan, open questions,
  PR comments and the last failed build, add an open question to the plan (it shows in the inbox), and save a finding. Claude Code asks
  once before it starts the project's server. HQ must be running; turning the switch off removes only its entry.
- **Findings** (Sprint → Findings; switch in Settings → Agents, on by default): problems noticed outside the ticket at hand,
  with where they are and how to reproduce them. They come from agent sessions (the `save_finding` tool), from a background
  review (**Save ticked for later** in its answer), from a pull request and from you (**Save a finding**, also in Ctrl K). The same problem
  reported again joins the finding that is there and keeps both origins; **Merge** joins two that are worded differently.
  **Dismiss** asks for a reason and lasts, also when the problem is reported again. Only **Create local work** makes a
  ticket of one. No finding changes the ticket it was noticed on.
  **Save for later** on an open thread of a pull request asks for the problem in one line and which other open threads of that
  PR have the same cause; they become one finding that links to each thread. For the same cause in another PR, choose the same
  problem line or use **Merge**. A thread is saved once, also when its text was edited or its finding was merged, dismissed or
  made local work. Resolved threads are not offered; when the code host does not say which those are, the dialog tells you. HQ sends nothing
  to the code host, and does not look again: a thread that is resolved later stays in the inbox until you dismiss it.
  With **Review reminders** on (Settings → Agents, off by default), **Remember a resolved thread** on the changes of a PR keeps a
  resolved thread as a reminder: what to check next time, in one line, and the paths it applies to, as in CODEOWNERS. Later
  PRs of that repo show it above each changed file it covers, with a link to the original discussion. It expires, and is then
  listed apart, when none of its paths are on the PR's target branch any more or when the CODEOWNERS owners of the files it
  covers there differ from the owners when it was kept. Kept in `findings/`; nothing is sent to the code host.
- **Production errors** (Settings → Services → Production errors, off by default): the errors in your logs that are worth a look, on top of
  Findings. HQ reads them through Grafana, from an OpenSearch or Elasticsearch data source. Set it up once:
  1. In Grafana open Explore, choose the log data source and search for the errors of your services in production only. Run it, copy
     the whole address of the page into **Explore link of your error logs**. A shortened link does not hold the query.
  2. Save the token of a service account with the role Viewer. Enter the names of your fields if they are not `service.name`,
     `service.version`, `message` and `error.stack_trace`, then press **Test**: it shows the newest error, or which field is missing.
  3. Optional: an Explore link of Prometheus in the same Grafana. HQ then shows which pods of the service restarted and why.

  Every 5 minutes, while a page is open, HQ reads the new lines, and after a pause everything since the last look (up to 14 days). Lines that
  differ only in ids, numbers or quoted values are one error. It is shown when it is **new** (at least 3 lines, and fewer than 3 in the 14 days
  before), **much louder** (at least 50 lines today and three times the busiest of those days), **back after its fix**, or an **alert** that fires in
  Grafana. Everything else stays under **Loudest known errors today**, where you can take one up. An error that stops leaves after 7 days.
  Today has one row for all of them; Done and Snooze hold until a newer one comes.
  - **Investigate** starts a read-only background run in a checkout of the version in the logs (a tag or commit), or of the base branch when Git does not
    know that version. The dialog shows the whole prompt. It may cost $1, and all investigations of a day $5; change both in Settings → Agents.
    Nothing starts by itself.
  - **Create local work** makes a ticket with the error and the answer. **Expected behaviour** asks for a warning in the log instead. The error comes
    back when a new version logs it after the ticket is done.
  - **Not a problem** hides it at once, with Undo, until it gets three times louder. An alert stays hidden until you restore it.

  HQ replaces mail and IP addresses, tokens, IBANs and long numbers before it saves or sends a line. Names in free text stay, so read the
  prompt before you start a run. HQ is no alarm: it sees only what is logged or alerted, reads at most the newest 500 lines per look, and says when there were more.

  ![Production errors on the Findings page](screenshots/production.png)
- **Security review** (Settings → Agents, off by default, needs background runs): a read-only review of a branch or a pull request that looks only for
  what an attacker could use, with who, how, impact and fix for each finding. HQ suggests it when a change touches files such as authentication or
  dependencies, and never posts its findings. See *Look for security problems only* above.
- **Repo guides** (Settings → Agents, off by default, needs background runs): on **Repositories**, **Write guide** has an agent write one page
  about a repo from its base branch: purpose, main parts, how they connect, how to contribute. You read and edit the answer before
  it is saved as `ref/repos/<folder>.md` in the HQ folder; nothing changes in the repo. HQ compares each guide with the base branch as of
  the last fetch. When a folder or file it names is gone, a new folder stands next to one it names, or more than half of the files it covers changed,
  the row and Today say it may be out of date. The agent then either finds it still right or writes a new one. After two
  replacements in 90 days HQ offers a shorter guide, without the parts that kept changing, and you can delete it. Planning sessions
  hear only about guides that nothing speaks against.
- **Issue tracker** (Settings → Services): Jira Cloud or Data Center. Board vs the active sprint, ticket status and
  transitions, posting RELEASE INFO and test results as comments, and the next sprint's tickets in **Plan next sprint**.
  Trackers plug in through `lib/tracker/index.mjs` (one adapter per vendor).
- **Wiki** (Settings → Services): Confluence Cloud. Search for a page or paste its address to link it to a ticket; linked
  pages are on the ticket's Plan tab and in Ctrl K, and the ticket's agent sessions get them as Markdown files to read.
  The Test plan tab and old release notes publish their text as a page, or update the page published before, after a preview.
- **Bitbucket**: PRs per ticket branch, review state, create a PR with description and reviewers,
  approve / request changes / decline, merge, PR list with reviews, the changes of a PR with its open comments, replies.
- **Jenkins**: per repo (Settings → Builds) a CI job (multibranch or one job), an artifact job (or "CI
  builds the artifact") and a deploy job, with parameters (`{branch}` = base branch). Branch build results, why a build
  failed, and starting the artifact or deploy job from the ticket's Repos tab.
- **Standup**, **Sprint review**, **Flow**, **Questions** by person, **Repos**, **Agents**, **Sessions**, **Agent usage**.
- **Sync**: one line says whether everything works or what needs a look, with the details of each connection and check below.
- **Notes**: lists, topics, learning and reviews, Quick add (Ctrl Shift A); ticket keys in an entry link to the ticket.
  **Vault**: DPAPI-encrypted logins and tokens with an audit log.
- **Settings**: instance (project key, folders, branch naming), profiles with a switch per workspace and service, tokens
  stored encrypted and never sent back to the page.

### Rehearse a conflict locally

From the HQ checkout, run `node scripts/rehearse.mjs prepare <trusted-repository> <left-branch> <right-branch>`. Read both commit lists, then inspect the reported disposable clone. It has no origin. In diff3 markers compare each change with the common base. For example, preserve both stable ordering and pagination by sorting before slicing.

Cancel by leaving the clone and discarding only that temporary folder after checking its path. To continue, resolve conflicts and commit inside the clone. Run `node scripts/rehearse.mjs check <clone> <trusted-test-executable> [arguments]`. Review that the test covers both intents. A passing command checks only the reported SHA. No result is applied to either source branch. Discard the clone after review. Use trusted local code only. The clone isolates files but runs tests with your account's permissions.

The rehearsal shows proposed values for independently changed top-level JSON properties. Inspect each suggestion before editing the disposable copy. Overlapping edits to the same property stay unresolved. Verification checks that both original tips are ancestors of the tested commit.
