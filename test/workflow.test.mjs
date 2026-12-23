import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WORKFLOW_STEPS, evaluate, factsOf, workflowSteps } from '../lib/workflow.mjs';
import { createWorkflow } from '../lib/services/workflow.mjs';
import { loadAdapters } from '../lib/runtime/adapters.mjs';
import { pickStep, workflowCard, workflowLine } from '../public/ws/sprint/workflow.js';

const facts = (over = {}) => ({ key: 'DEMO-1', status: 'in progress', done: false, hasPlan: true, openQuestions: 0, testPlan: null, release: false, postResult: false, localBuildFailed: false, repos: [], ...over });

test('written plans need positive results without pending or unreadable cases', () => {
  const plan = (text, testWarnings = true) => evaluate(workflowSteps(), {
    ...factsOf({ key: 'DEMO-1', testPlan: text }, [], [], () => null), testWarnings,
  }).steps.find(s => s.id === 'testplan');
  const table = '| # | Result |\n|---|---|\n| T1 | ✅ |\n| T2 | ✅ |\n';
  for (const text of ['', 'No results', '| T1 | ⏳ |', table + '| T3 | ⏳ |', table + '| T3 | ? |', table + '| T3 | |']) {
    assert.notEqual(plan(text).state, 'done');
    assert.ok(plan(text).attention);
  }
  assert.equal(plan(table + '| T3 | ➖ |').state, 'done');
  assert.equal(plan(table + '| T3 | ⏳ |', false).state, 'done');
  assert.equal(plan(null).attention, null);
});
const repo = (stage, pr = null, extra = {}) => ({ name: 'api', stage, dirty: 0, ci: null, pr, ...extra });
const pr = (over = {}) => ({ state: 'OPEN', approvals: 0, changes: 0, comments: 0, conflicts: false, ...over });
const states = w => Object.fromEntries(w.steps.map(s => [s.id, s.state]));
const steps = workflowSteps();

test('implementation runs are opt-in', () => {
  for (const writesOn of [false, true]) {
    const w = evaluate(steps, facts({ writesOn }));
    assert.equal(w.steps[1].actions.some(a => a.act === 'implement-run'), writesOn);
  }
});

test('the built-in steps run from plan to post-completion task', () => {
  assert.deepEqual(steps.map(s => s.id), ['plan', 'implement', 'review', 'testplan', 'pr', 'feedback', 'done', 'posttask']);
});

test('a planned ticket stands at the plan, with its open questions to answer', () => {
  const w = evaluate(steps, facts({ status: 'planned', openQuestions: 2 }));
  assert.equal(w.current, 'plan');
  const plan = w.steps[0];
  assert.equal(plan.attention, '2 open questions');
  assert.deepEqual(plan.actions.map(a => a.tab ?? a.act ?? a.session), ['questions', 'status', 'refresh']);
  const clarify = f => evaluate(steps, facts({ clarify: true, ...f })).steps[0].actions.some(a => a.session === 'clarify');
  assert.deepEqual([clarify({ status: 'planned' }), clarify({})], [true, false], 'asked before coding, when the switch is on');
});

test('review has nothing to see: it is next after the commits until marked, then the test plan is', () => {
  const f = facts({ repos: [repo('commits')] });
  assert.equal(evaluate(steps, f).current, 'review');
  const w = evaluate(steps, f, { review: { state: 'done' } });
  assert.equal(w.current, 'testplan');
  assert.equal(w.steps.find(s => s.id === 'review').marked, 'done');
});

test('a test plan with only cases nobody ran, such as confirmed boundary cases, does not finish the step, also without test warnings', () => {
  const at = testPlan => evaluate(steps, facts({ testPlan, testWarnings: false, repos: [repo('commits')] }), { review: { state: 'done' } }).current;
  assert.equal(at({ passed: 0, failed: 0, pending: 5 }), 'testplan');
  assert.equal(at({ passed: 1, failed: 0, pending: 5 }), 'pr');
});

test('a step passed by later ones still shows what is wrong with it, not a check mark', () => {
  const w = evaluate(steps, facts({ status: 'pr', testPlan: { passed: 2, failed: 1, pending: 1 }, repos: [repo('pushed', pr())] }));
  assert.equal(w.steps.find(s => s.id === 'testplan').state, 'passed');
  const html = workflowCard({ key: 'DEMO-1', workflow: w }, '1');
  const node = /<li class="wf-step passed attn">[\s\S]*?<\/li>/.exec(html)?.[0] ?? '';
  assert.match(node, /Test plan/);
  assert.match(node, /needs a look/);
  assert.doesNotMatch(node, />passed</);
  pickStep('DEMO-1', 'testplan');
  const panel = /<div class="k-card wf-now">[\s\S]*$/.exec(workflowCard({ key: 'DEMO-1', workflow: w }, '1'))[0];
  assert.match(panel, /needs a look/);
  assert.match(panel, /1 failing case/);
});

test('Next step shows the current step and its actions, or the step that was picked; the other views have it in one line', () => {
  const w = evaluate(steps, facts({ testPlan: { passed: 3, failed: 0, pending: 0 }, repos: [repo('pushed', pr({ comments: 2 }), { ci: 'FAILED' })] }));
  const ask = { id: 'describe', label: 'PR description', state: 'waiting', ask: {} };
  const t = { key: 'DEMO-2', workflow: w, pipeline: { state: 'on', steps: [ask] } };
  const card = () => workflowCard(t, '2');
  assert.match(card(), /<div class="k-card wf-now">[\s\S]*<h2>Review &amp; CI<\/h2>[\s\S]*CI failed · 2 PR comments[\s\S]*data-act="session"/);
  assert.match(card(), /class="wf-head">[\s\S]*data-state="done" aria-label="Mark done"[\s\S]*data-state="skipped" aria-label="Skip"[\s\S]*class="t-actions"/, 'the marks are icons next to the title');
  pickStep('DEMO-2', 'plan');
  assert.match(card(), /<div class="k-card wf-now"><div class="wf-done">[\s\S]*<h2>Plan<\/h2>[\s\S]*class="t-actions"/, 'a done step is one row with its actions');
  assert.ok(!card().split('wf-done')[1].includes(w.steps[0].hint), 'without the explanation');
  pickStep('DEMO-2', null);
  assert.match(card(), /<h2>Review &amp; CI<\/h2>/);
  assert.doesNotMatch(card(), /wf-done/);
  const line = workflowLine(t, '2');
  assert.match(line, /href="#\/sprint\/t\/2\/next"/);
  assert.match(line, /6\/8 Review &amp; CI/);
  assert.match(line, /CI failed · 2 PR comments/);
  assert.match(line, /data-act="session"/);
  assert.match(line, /data-act="pl-ask"[^>]*data-step="describe"/);

  const over = { ...w, current: null, steps: w.steps.map(s => ({ ...s, state: 'done', attention: null })) };
  for (const show of [workflowCard, workflowLine]) assert.match(show({ key: 'DEMO-3', workflow: over }, '3'), /Every step is done/);
});

test('a step that was finished since the last look is marked fresh once, never on the first look', () => {
  const card = f => workflowCard({ key: 'DEMO-4', workflow: evaluate(steps, f) }, '4');
  const open = facts({ repos: [repo('commits')] }), later = facts({ repos: [repo('commits')], testPlan: { passed: 1, failed: 0, pending: 0 } });
  assert.doesNotMatch(card(open), / fresh"/);
  assert.match(card(later), /<li class="wf-step done fresh">[\s\S]*?Test plan/);
  assert.doesNotMatch(card(later), / fresh"/);
});

test('an open PR with comments and a red build: the fix loop with a subagent fix for each, earlier steps passed', () => {
  const w = evaluate(steps, facts({ testPlan: { passed: 3, failed: 0, pending: 0 }, repos: [repo('pushed', pr({ comments: 2 }), { ci: 'FAILED' })] }));
  assert.deepEqual(states(w), { plan: 'done', implement: 'done', review: 'passed', testplan: 'done', pr: 'done', feedback: 'current', done: 'todo', posttask: 'todo' });
  const fb = w.steps.find(s => s.id === 'feedback');
  assert.equal(fb.attention, 'CI failed · 2 PR comments');
  assert.equal(fb.loop, 'fix loop');
  assert.deepEqual(fb.actions.map(a => a.session ?? a.tab), ['prcomments', 'fixbuild', 'repos']);
});

test('a failed local build: the implement step says so and offers the fix, also in the fix loop', () => {
  const f = facts({ localBuildFailed: true, repos: [repo('commits', null, { dirty: 2 })] });
  const impl = evaluate(steps, f).steps.find(s => s.id === 'implement');
  assert.equal(impl.attention, 'local build failed · 1 repo with uncommitted changes');
  assert.deepEqual(impl.actions.map(a => a.session ?? a.tab), ['implement', 'fixbuild', 'changes']);
  const fb = evaluate(steps, { ...f, repos: [repo('pushed', pr())] }).steps.find(s => s.id === 'feedback');
  assert.ok(fb.actions.some(a => a.session === 'fixbuild'));
});

test('post-completion task: generate until it exists, then regenerate or open it', () => {
  const rel = over => evaluate(steps, facts({ done: true, ...over })).steps.at(-1).actions.map(a => a.label);
  assert.deepEqual(rel({}), ['Run task', 'Task settings']);
  assert.deepEqual(rel({ postResult: true }), ['Run again', 'Open result']);
});

test('approved and green moves on to done; done leaves the post-completion task; skipping it finishes the machine', () => {
  const ok = facts({ repos: [repo('pushed', pr({ approvals: 1 }), { ci: 'SUCCESSFUL' })] });
  assert.equal(evaluate(steps, ok).current, 'done');
  assert.equal(evaluate(steps, { ...ok, repos: [repo('pushed', pr({ approvals: 1 }), { ci: 'INPROGRESS' })] }).current, 'feedback');
  const done = { ...ok, done: true, repos: [repo('merged', pr({ state: 'MERGED' }))] };
  assert.equal(evaluate(steps, done).current, 'posttask');
  const w = evaluate(steps, done, { posttask: { state: 'skipped' } });
  assert.equal(w.current, null);
  assert.equal(w.steps.at(-1).state, 'skipped');
});

test('facts from the ticket view: status word, test results, the first PR and CI per repo, last commit and PR opened', () => {
  const t = { key: 'DEMO-1', status: 'PR', plan: { status: 'PR — api #7', questions: [{ open: true }, { open: false }] }, testPlan: '| 1 | ✅ |\n| 2 | ❌ |', release: null };
  const f = factsOf(t, [{ name: 'api', state: { stage: 'pushed', dirty: 1, lastCommit: { date: '2026-12-02T09:00:00+01:00', subject: 'x' } } }],
    [{ status: { prs: [{ state: 'OPEN', approvals: ['a'], changesRequested: [], comments: 3, conflicts: false, created: '2026-12-01T10:00:00.000Z' }] } }], () => 'FAILED', { ok: false });
  assert.deepEqual(f, { key: 'DEMO-1', status: 'pr', done: false, hasPlan: true, openQuestions: 1, testPlan: { passed: 1, failed: 1, pending: 0 }, release: false, postResult: false, localBuildFailed: true,
    repos: [{ name: 'api', stage: 'pushed', dirty: 1, ci: 'FAILED', lastCommit: '2026-12-02T09:00:00+01:00',
      pr: { state: 'OPEN', approvals: 1, changes: 0, comments: 3, conflicts: false, created: '2026-12-01T10:00:00.000Z' } }] });
  const fresh = factsOf(t, [{ name: 'api', state: { stage: 'branch', lastCommit: { date: '2026-11-01T09:00:00Z', subject: 'base' } } }], [{}], () => null);
  assert.equal(fresh.repos[0].lastCommit, null, 'a branch with no commits of its own has the base branch\'s last commit');
});

test('a step from a script goes after the step it names, after others placed there; a broken one is left out', () => {
  const registry = {
    ...WORKFLOW_STEPS,
    e2e: { label: 'E2E', create: () => ({ after: 'testplan', done: f => f.e2e }) },
    perf: { label: 'Perf', create: () => ({ after: 'testplan', done: () => false }) },
    broken: { label: 'Broken', create: () => { throw new Error('no'); } },
    last: { label: 'Last', create: () => ({ done: () => { throw new Error('bad facts'); } }) },
  };
  const list = workflowSteps(registry);
  assert.deepEqual(list.map(s => s.id), ['plan', 'implement', 'review', 'testplan', 'e2e', 'perf', 'pr', 'feedback', 'done', 'posttask', 'last']);
  const w = evaluate(list, facts({ done: true, postResult: true }));
  assert.equal(w.current, 'last');
});

test('a step file in the workspace loads into the workflow registry like an adapter, never over a built-in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-wf-'));
  try {
    mkdirSync(join(dir, 'workflow'));
    writeFileSync(join(dir, 'workflow', 'e2e.mjs'), "export default { label: 'E2E', create: () => ({ after: 'testplan', done: () => false, actions: [] }) };");
    writeFileSync(join(dir, 'workflow', 'review.mjs'), "export default { label: 'Mine', create: () => ({}) };");
    const registry = { ...WORKFLOW_STEPS };
    const r = await loadAdapters(dir, { workflow: registry });
    assert.deepEqual(r.loaded, [{ kind: 'workflow', id: 'e2e', label: 'E2E' }]);
    assert.match(r.failed[0].error, /built in/);
    assert.equal(workflowSteps(registry)[4].id, 'e2e');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('service: keeps the current step and its moves, logs a move but not the first look; marks; runs a script action', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-wf-'));
  const logged = [];
  const used = [], usage = workflow => { used.push(workflow); return outcome => used.push(outcome); };
  const httpError = (status, msg) => Object.assign(new Error(msg), { status });
  const registry = {
    ...WORKFLOW_STEPS,
    e2e: { label: 'E2E', create: () => ({ after: 'testplan', done: () => false, actions: [
      { label: 'Run e2e', run: async ctx => ({ text: `ran for ${ctx.key}` }), shows: 'npm run e2e' },
      { label: 'Fails', run: async () => { throw new Error('boom'); } },
    ] }) },
  };
  try {
    const wf = createWorkflow({ usage, dir, httpError, registry, events: { append: async e => logged.push(e) } });
    const f = facts({ repos: [repo('commits')] });
    assert.equal(wf.view(f).current, 'review');
    assert.equal(logged.length, 0);
    const w = wf.mark(f, 'review', 'done');
    assert.equal(w.current, 'testplan');
    assert.deepEqual(logged.map(e => [e.kind, e.text]), [['workflow.step', 'Workflow: Test plan is next']]);
    const saved = JSON.parse(readFileSync(join(dir, 'DEMO-1.json'), 'utf8'));
    assert.equal(saved.marks.review.state, 'done');
    assert.deepEqual(saved.history.map(h => h.to), ['testplan', 'review']);
    wf.view(f);
    assert.equal(logged.length, 1, 'no move, nothing logged');
    assert.equal(wf.mark(f, 'review', null).current, 'review');
    assert.throws(() => wf.mark(f, 'nope', 'done'), { status: 400 });
    assert.throws(() => wf.mark(f, 'review', 'later'), { status: 400 });
    wf.mark(f, 'testplan', 'skipped', ' Wait for staging ');
    const deferred = wf.view(f).steps.find(s => s.id === 'testplan');
    assert.equal(deferred.reason, 'Wait for staging');
    assert.equal(deferred.state, 'skipped');
    assert.equal(wf.mark(f, 'testplan', null).steps.find(s => s.id === 'testplan').reason, undefined);
    assert.deepEqual(await wf.run(f, 'e2e', 0, { key: 'DEMO-1' }), { label: 'Run e2e', text: 'ran for DEMO-1' });
    await assert.rejects(wf.run(f, 'e2e', 1, {}), { status: 502, message: 'Fails: boom' });
    await assert.rejects(wf.run(f, 'review', 0, {}), { status: 400 });
    assert.deepEqual(used, ['workflow', 'completed', 'workflow', 'failed']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('post-completion can be disabled and its result never confirms a release', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-posttask-'));
  try {
    let enabled = true;
    const wf = createWorkflow({ dir, postTask: () => enabled, events: { append: async () => {} } });
    const done = facts({ done: true });
    assert.equal(wf.view(done).current, 'posttask');
    const saved = wf.view({ ...done, postResult: true });
    assert.equal(saved.current, null);
    assert.equal(saved.releaseEvidence, false);
    enabled = false;
    assert.equal(wf.view(done).current, null);
    assert.ok(!wf.view(done).steps.some(s => s.id === 'posttask'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
