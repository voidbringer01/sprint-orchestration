// What a background run is about: the failed build, review comment, branch or plan, checked against the worktree as it is now, with its prompt.
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { statusWord } from '../checks.mjs';
import { describePrompt, reviewPrompt, securityPrompt, suggestPrompt, triagePrompt, writePrompt } from '../prompts.mjs';
import { writes } from '../run-rules.mjs';

export function createRunSubjects({ list, implementPreset, ticketRepos, ciDetail, ci, reviewThread, worktreeNow, hasCommit, requirementsOf, securityOn = () => false, httpError }) {
  /** The repo with the state its worktree has now, or why a run cannot read there. */
  async function inWorktree(r) {
    if (!r?.state.branch) throw httpError(400, 'Unknown repo, or it has no branch for this ticket.');
    if (!r.state.worktree) throw httpError(409, `${r.name} has no worktree for ${r.state.branch}: create it in the Repos tab first.`);
    if (!existsSync(r.state.worktree)) throw httpError(409, `The worktree folder of ${r.name} is gone: ${r.state.worktree}. \`git worktree prune\` in the repo cleans that up; then create it again.`);
    return { ...r, state: { ...r.state, ...await worktreeNow(r.state) } };
  }

  /** The failed CI build of a ticket repo that has a worktree to read in. */
  async function failedBuild(t, { repo }) {
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    const { job, last, failure } = await ciDetail(r);
    if (!last || !ci().isFailed(last.state)) throw httpError(409, `The last build of ${r.state.branch} in ${r.name} did not fail.`);
    const outdated = r.state.behind > 0;
    return { r, job, failedSha: last.sha, build: last.number, workflow: last.workflow, failure, about: `Triage of ${r.name} ${ci().name} #${last.number}`, url: last.url, outdated, promptWith: diff => triagePrompt(t, r, { last, failure, outdated, diff }, ci().name) };
  }

  /** An open review comment of the pull request that the worktree of a ticket repo is for; `repo` is the folder name, as on the PR page. */
  async function openComment(t, { repo, pr: id, comment }) {
    const r = await inWorktree((await ticketRepos(t)).find(x => basename(x.path) === repo));
    const thread = await reviewThread(repo, id, comment), { pr } = thread;
    if (pr.source !== r.state.branch) throw httpError(409, `${r.name} #${pr.id} is for ${pr.source}, and the worktree of ${t.key} is on ${r.state.branch}.`);
    const outdated = !!pr.commit && !await hasCommit(r.state.worktree, pr.commit);
    return { r, pr: pr.id, thread, about: `Suggested fix for ${r.name} PR #${pr.id}${thread.path ? `, ${thread.path}${thread.line ? `:${thread.line}` : ''}` : ''}`,
      url: pr.url, comment: thread.id, outdated, promptWith: diff => suggestPrompt(t, r, { thread, outdated, diff }) };
  }

  async function implement(t, { repo }) {
    if (!t.plan || !statusWord(t.plan.status) || statusWord(t.plan.status) === 'planned') throw httpError(409, 'Approve the plan first by setting the ticket in progress.');
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    return { r, about: 'Implement the plan in ' + r.name, url: null, promptWith: async () => writePrompt(await implementPreset(t, r)) };
  }

  async function followUp(t, { kind, from }) {
    const fix = kind === 'fixbuild';
    const history = list(t.key);
    const previous = history.find(x => x.id === from && x.ok && x.kind === (fix ? 'triage' : 'suggest'));
    if (!previous) throw httpError(409, 'Open a successful answer on this ticket first.');
    if (history.some(x => x.repairOf === from)) throw httpError(409, 'Already attempted. Check the result and start a fresh investigation before another repair.');
    const subject = fix ? await failedBuild(t, { repo: (await ticketRepos(t)).findIndex(r => r.name === previous.repo) })
      : await openComment(t, { repo: previous.folder, pr: previous.pr, comment: previous.comment });
    if (fix && (subject.job !== previous.job || subject.workflow !== previous.workflow || subject.build !== previous.build ||
        !subject.job || !subject.failedSha || subject.failedSha !== previous.failedSha || subject.failedSha !== previous.commit))
      throw httpError(409, 'The failed CI job or revision changed or is unknown. Refresh CI and investigate again.');
    if (subject.url !== previous.url || subject.r.name !== previous.repo || subject.r.state.branch !== previous.branch ||
        (!fix && (subject.comment !== previous.comment || subject.outdated))) throw httpError(409, 'The build or pull request changed. Get a new answer first.');
    const reply = fix ? undefined : previous.result.split(/^Reply:/im)[1]?.split(/^Not checked:/im)[0].trim();
    const about = subject.about.replace(fix ? 'Triage of' : 'Suggested fix for', fix ? 'Fix' : 'Rework');
    const evidence = fix ? JSON.stringify(subject.failure) : subject.thread.text;
    return { ...subject, about, reply, expectedCommit: previous.commit, promptWith: () => writePrompt(about, evidence, previous.result) };
  }

  /** The branch of a ticket repo as its worktree has it: `about` names the commit, so a later one is another subject. */
  const onBranch = (what, promptOf, reads, asks) => async (t, { repo }) => {
    const r = await inWorktree((await ticketRepos(t))[Number(repo)]);
    if (!reads(r.state)) throw httpError(409, `${r.state.branch} in ${r.name} has no ${r.state.stage === 'merged' ? 'unmerged ' : ''}changes against ${r.state.baseRef ?? 'its base'}.`);
    const outdated = r.state.behind > 0, requirements = await asks?.(t);
    return { r, about: `${what} ${r.name} at ${r.state.localSha.slice(0, 7)}`, url: null, outdated, ...requirements && { facts: { requirements } }, promptWith: diff => promptOf(t, r, { outdated, diff, asked: requirements?.items }) };
  };
  const hasCommits = s => ['commits', 'pushed'].includes(s.stage), hasChanges = s => hasCommits(s) || s.dirty > 0;
  const branchSecurity = onBranch('Security review of', securityPrompt, hasChanges);
  /** Of a ticket's branch, or of a pull request that services/security-review.mjs brings along. */
  async function security(t, q) {
    if (!securityOn()) throw httpError(409, 'Security reviews are turned off in Settings.');
    return t.subject ?? branchSecurity(t, q);
  }

  async function ownSubject(t) {
    if (!t.subject) throw httpError(400, 'Start this from its own page: Standup, Sprint review, Repositories or Findings.');
    return t.subject;
  }

  const SUBJECTS = { standup: ownSubject, guide: ownSubject, investigate: ownSubject, triage: failedBuild, suggest: openComment, implement, fixbuild: followUp, rework: followUp,
    review: onBranch('Review of', reviewPrompt, hasChanges, requirementsOf), security,
    describe: onBranch('PR description for', describePrompt, hasCommits) };
  async function subjectOf(t, q) {
    if (!Object.hasOwn(SUBJECTS, q.kind ?? '')) throw httpError(400, `kind must be one of: ${Object.keys(SUBJECTS).join(', ')}.`);
    const subject = await SUBJECTS[q.kind](t, q);
    if (writes(q.kind)) {
      const { state } = subject.r;
      if (q.kind !== 'implement') Object.assign(state, await worktreeNow(state));
      if (q.kind !== 'implement' && (!subject.expectedCommit || subject.expectedCommit !== state.localSha || subject.outdated))
        throw httpError(409, 'The revision changed. Investigate the current worktree before repairing it.');
      if (state.dirty !== 0) throw httpError(409, 'Commit or set aside uncommitted changes first.');
      if (state.checkedBranch !== state.branch) throw httpError(409, 'The worktree branch changed. Rescan first.');
    }
    return subject;
  }

  return { subjectOf };
}
