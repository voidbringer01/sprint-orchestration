// The ticket workflow as a state machine: steps from plan to post-completion, each done when the ticket's facts say so
// (plan, git, PRs, CI) or when the user marks it done or skipped. Every step is a registry entry { label, create }, the
// same shape as an adapter, so steps kept outside the app (workspace/adapters/workflow/<id>.mjs) slot in at start.
import { isLocalKey } from './project.mjs';
import { isDone, statusWord } from './checks.mjs';

const WORKED = ['commits', 'pushed', 'merged'];
const worked = f => f.repos.filter(r => WORKED.includes(r.stage));
const prsOf = f => worked(f).map(r => r.pr);
const open = p => p?.state === 'OPEN';
const ciRed = f => f.repos.some(r => ['FAILED', 'STOPPED'].includes(r.ci));
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const step = (label, def) => ({ label, create: () => def });

function testResults(text) {
  if (text == null) return null;
  const result = { passed: 0, failed: 0, pending: 0 };
  let column = -1;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('|')) { column = -1; continue; }
    const cells = line.trim().slice(1).replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());
    const header = cells.findIndex(c => /^result$/i.test(c));
    if (header >= 0) { column = header; continue; }
    if (cells.every(c => /^:?-+:?$/.test(c))) continue;
    const value = column >= 0 ? cells[column] : cells.at(-1);
    if (value === '✅') result.passed++;
    else if (value === '❌') result.failed++;
    else if (value === '⏳') result.pending++;
    else if (value !== '➖' && (column >= 0 || /^T?\d+$/i.test(cells[0]))) result.unknown = (result.unknown ?? 0) + 1;
  }
  return result;
}

function testWarning({ testPlan: p, testWarnings }) {
  if (!p) return null;
  if (p.failed) return count(p.failed, 'failing case');
  if (testWarnings === false && (p.passed || !p.pending)) return null;
  if (p.pending) return count(p.pending, 'pending case');
  if (p.unknown) return count(p.unknown, 'unrecognized result');
  return p.passed ? null : 'No verified cases';
}

/** What the steps decide on: plain data from the ticket, its repos and their remote state. */
export function factsOf(t, repos, remotes, ciState, build = null) {
  return {
    key: t.key,
    status: statusWord(t.plan?.status ?? t.status),
    done: isDone(t),
    hasPlan: !!t.plan,
    openQuestions: t.plan?.questions.filter(q => q.open).length ?? 0,
    testPlan: testResults(t.testPlan),
    release: !!t.release, postResult: !!t.result?.trim(),
    localBuildFailed: build?.ok === false,
    repos: repos.map((r, i) => {
      const p = remotes[i]?.status?.prs?.[0];
      return {
        name: r.name, stage: r.state.stage, dirty: r.state.dirty ?? 0, ci: ciState(remotes[i]), lastCommit: r.state.stage === 'branch' ? null : r.state.lastCommit?.date ?? null,
        pr: p ? { state: p.state, approvals: p.approvals?.length ?? 0, changes: p.changesRequested?.length ?? 0, comments: p.comments ?? 0, conflicts: !!p.conflicts, created: p.created ?? null } : null,
      };
    }),
  };
}

/**
 * A step: { after?, hint?, loop?, done(facts), attention?(facts) → text | null, actions: [action] }.
 * An action: { label, primary?, when?(facts) } and one of: session (a task preset id), tab (a ticket tab),
 * act + data (a page action), or run(ctx) with shows (what it does, shown before it runs).
 */
export const WORKFLOW_STEPS = {
  plan: step('Plan', {
    hint: 'The agent writes the plan from the ticket; you answer its questions and approve it by moving the ticket to in progress.',
    done: f => f.hasPlan && (f.status !== 'planned' || worked(f).length > 0),
    attention: f => (f.openQuestions ? count(f.openQuestions, 'open question') : null),
    actions: [
      { label: 'Answer questions', tab: 'questions', primary: true, when: f => f.openQuestions > 0 },
      { label: 'Clarify the requirements', session: 'clarify', when: f => !!f.clarify && f.status === 'planned' },
      { label: 'Approve: set in progress', act: 'status', data: { status: 'in progress' }, when: f => f.status === 'planned' },
      { label: 'Plan first', session: 'local-plan', when: f => isLocalKey(f.key) },
      { label: 'Refresh plan from the tracker', session: 'refresh', when: f => !isLocalKey(f.key) },
    ],
  }),
  implement: step('Implement', {
    hint: 'The agent works through the plan in the ticket worktrees and commits.',
    done: f => worked(f).length > 0 && !f.repos.some(r => r.dirty),
    attention: f => [
      f.localBuildFailed && 'local build failed',
      (n => n && `${count(n, 'repo')} with uncommitted changes`)(f.repos.filter(r => r.dirty).length),
    ].filter(Boolean).join(' · ') || null,
    actions: [
      { label: 'Implement the plan', session: 'implement', primary: true },
      { label: 'Implement in the background', act: 'implement-run', data: {}, when: f => !!f.writesOn },
      { label: 'Fix the failing build with subagents', session: 'fixbuild', primary: true, when: f => f.localBuildFailed },
      { label: 'See the changes', tab: 'changes' },
    ],
  }),
  review: step('Review', {
    hint: 'Before the PR, the agent reviews and fixes the branches in rounds. HQ cannot see when that is finished: mark it done.',
    done: () => false,
    actions: [{ label: 'Review the branch', session: 'review', primary: true }],
  }),
  testplan: step('Test plan', {
    hint: 'The agent writes the test plan from the template and runs every case that can run before merge.',
    done: f => !!f.testPlan && !testWarning(f),
    attention: testWarning,
    actions: [
      { label: 'Write and run the test plan', session: 'testplan', primary: true },
      { label: 'Open the test plan', tab: 'tests', when: f => !!f.testPlan },
    ],
  }),
  pr: step('Pull request', {
    hint: 'Write the description, then open a pull request in each repo with commits.',
    done: f => worked(f).length > 0 && prsOf(f).every(p => p && ['OPEN', 'MERGED'].includes(p.state)),
    actions: [{ label: 'Write the PR description', session: 'pr', primary: true }, { label: 'Create the PRs', tab: 'repos' }],
  }),
  feedback: step('Review & CI', {
    hint: 'Colleagues review and CI builds. Comments or a red build send the ticket round the fix loop until it is approved and green.',
    loop: 'fix loop',
    done: f => prsOf(f).length > 0 && !ciRed(f) && !f.repos.some(r => r.ci === 'INPROGRESS')
      && prsOf(f).every(p => p?.state === 'MERGED' || (open(p) && p.approvals > 0 && !p.changes && !p.conflicts)),
    attention: f => [
      ciRed(f) && 'CI failed',
      prsOf(f).some(p => open(p) && p.changes) && 'changes requested',
      (n => n && count(n, 'PR comment'))(prsOf(f).reduce((a, p) => a + (open(p) ? p.comments : 0), 0)),
      prsOf(f).some(p => open(p) && p.conflicts) && 'merge conflicts',
    ].filter(Boolean).join(' · ') || null,
    actions: [
      { label: 'Fix PR comments with subagents', session: 'prcomments', primary: true, when: f => prsOf(f).some(p => open(p) && (p.comments || p.changes)) },
      { label: 'Fix the failing build with subagents', session: 'fixbuild', primary: true, when: f => ciRed(f) || f.localBuildFailed },
      { label: 'Open the PRs', tab: 'repos' },
    ],
  }),
  done: step('Done', {
    hint: 'Approved and green: merge, then move the ticket to done.',
    done: f => f.done,
    actions: [{ label: 'Set status to done', act: 'status', data: { status: 'done' }, primary: true }],
  }),
  posttask: step('Post-completion task', {
    hint: 'Run the workspace prompt, review the saved result or skip this task.',
    done: f => f.done && f.postResult,
    actions: [
      { label: 'Run task', session: 'posttask', primary: true, when: f => f.done && !f.postResult },
      { label: 'Run again', session: 'posttask', when: f => f.done && f.postResult },
      { label: 'Open result', tab: 'posttask', when: f => f.postResult },
      { label: 'Task settings', tab: 'posttask', when: f => !f.postResult },
    ],
  }),
};

/** The steps in order: each one goes after the step it names in `after` (after the steps already there), else last. */
export function workflowSteps(registry = WORKFLOW_STEPS) {
  const steps = [];
  for (const [id, { label, create }] of Object.entries(registry)) {
    let s;
    try { s = { ...create(), id, label }; } catch { continue; }
    if (s.after === 'release') s.after = 'posttask';
    let at = steps.findIndex(x => x.id === s.after);
    if (at < 0) { steps.push(s); continue; }
    while (steps[at + 1]?.after === s.after) at++;
    steps.splice(at + 1, 0, s);
  }
  return steps;
}

export const MARKS = ['done', 'skipped'];
const safe = fn => { try { return fn(); } catch { return null; } };
const publicAction = ({ label, primary, session, tab, act, data, run, shows }, index) => ({
  label: String(label), index, primary: !!primary,
  ...(session ? { session } : tab ? { tab } : act ? { act, data: data ?? {} } : run ? { run: true, shows: String(shows ?? '') } : {}),
});

/**
 * Where the ticket stands. A step is done when its facts say so or it is marked done; a step before the furthest done
 * one that is neither shows as passed; the first step still to do is the current one.
 * → { steps: [{ id, label, hint, loop, state: done|passed|skipped|current|todo, marked, attention, actions }], current, blocked }
 */
export function evaluate(steps, facts, marks = {}) {
  const done = steps.map(s => marks[s.id]?.state === 'done' || !!safe(() => s.done?.(facts)));
  const furthest = done.lastIndexOf(true);
  const out = steps.map((s, i) => {
    const marked = MARKS.includes(marks[s.id]?.state) ? marks[s.id].state : null;
    const state = marked === 'skipped' ? 'skipped' : done[i] ? 'done' : i < furthest ? 'passed' : 'todo';
    return {
      id: s.id, label: s.label, hint: s.hint ?? '', loop: s.loop ?? null, state, marked,
      reason: marks[s.id]?.reason,
      attention: state === 'skipped' ? null : safe(() => s.attention?.(facts)) || null,
      actions: (s.actions ?? []).map(publicAction).filter((a, i) => safe(() => s.actions[i].when?.(facts) ?? true)),
    };
  });
  const current = out.find(s => s.state === 'todo');
  if (current) current.state = 'current';
  return { steps: out, current: current?.id ?? null, blocked: facts.status === 'blocked' };
}
