# Thread A follow-up checks

These steps use an isolated profile and test repositories. The automated tests use disposable Git history, local provider fixtures and fake terminals. No production credentials are required for the tests.

## #142 · Verify a repair

1. In a ticket worktree, triage a failed Jenkins branch build or GitHub Actions workflow. The provider must identify the failed commit. Confirm one background fix. Review the diff and run any local checks separately.
2. Commit the exact repair and push manually. Keep the branch clean. A change to the contents, branch, workflow, or failed revision prevents a match. Older repair records without the original job and tree require new triage.
3. In the run result choose **Check original CI job again**. HQ looks for a later run of the same job and workflow on the repaired revision. If no matching run exists and the remote tracking ref matches, HQ can offer one separately confirmed dispatch. Jenkins needs a multibranch job. Actions needs a dispatchable workflow with no required inputs and Actions write access. The original failure must still be visible in recent history.
4. Check the build number and revision. A second failure ends the attempt. If a dispatch response is lost, inspect the provider directly. HQ reserves the attempt before sending and will not repeat it. Branch-based dispatch can race with a remote push. A build of another revision cannot satisfy verification.

## #175 and #179 · Guide and hand off work

1. Stop an HQ session in a ticket worktree while preserving local edits. Choose **Resume** for the exact conversation and add optional guidance. Check the session ID, working directory, branch, commit, pending changes and text before sending. If HQ can only open history, select the conversation manually there.
2. Try changing the branch before confirming. HQ should refuse. Restore the branch and resume, then try starting a second writer while the terminal is active. Check for a sharing warning. Close the first writer before handing off.
3. Choose the other agent, review the destination and edit the handoff prompt. The new conversation receives this prompt and has access to the selected folder. It does not inherit private transcript messages.
4. Use the [instrumented local preview](local-preview.md) to compare the running app with a clean commit. A dirty worktree can still receive guidance, but cannot verify a walkthrough. Changing the port, folder or viewport clears the capture.

## #19 · Connect a release to an incident

Enable Sentry under **Settings → Services**. Enter one Sentry Cloud organization slug and project slug, optionally map the project to an HQ repository, then save a token with event:read and test access. The token uses the existing encrypted secret store. Disable Sentry to stop live queries. Manual imports remain available.

Open **Sprint review**, enter an exact release such as `checkout@1.2.3+42` and choose **Look up errors**. HQ uses the [organization issues endpoint](https://docs.sentry.io/api/events/list-an-organizations-issues/) and [firstRelease filter](https://docs.sentry.io/concepts/search/searchable-properties/issues/). The view shows up to 100 issues with activity over 90 days and flags partial results. Counts are lifetime totals.

Review each title for sensitive information before linking it locally to a sprint ticket. Link the same issue twice to refresh its count without duplicating it. Open the ticket’s Release tab to review, trace or remove links. Links live in the current browser. No issue is created in Sentry or the tracker.
