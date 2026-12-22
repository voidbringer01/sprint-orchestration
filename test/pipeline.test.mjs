import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PIPELINE_STEPS, evaluatePipeline, modesOf } from '../lib/pipeline.mjs';
import { createPipeline } from '../lib/services/pipeline.mjs';
import { FEATURES } from '../public/shell/features.js';
import { pipelineRow } from '../public/ws/sprint/pipeline.js';

const root = mkdtempSync(join(tmpdir(), 'hq pipeline '));
after(() => rmSync(root, { recursive: true, force: true }));
const httpError = (status, msg) => Object.assign(new Error(msg), { status });

const repo = (over = {}) => ({ index: 0, name: 'api', commit: 'a1', worked: true, dirty: false, hasPr: false, failed: null, ...over });
const flow = (implement = 'done', testplan = 'done', marked = null) => [{ id: 'implement', state: implement }, { id: 'review', state: 'passed', marked }, { id: 'testplan', state: testplan }];
const facts = (over = {}) => ({ steps: flow(), busy: false, starting: null, repos: [repo()], runs: [], ...over });
const readOnly = { implement: 'off', fixbuild: 'off', rework: 'off' };
const file = (over = {}) => ({ on: true, stopped: null, modes: modesOf(readOnly), seen: [], started: {}, skipped: {}, ...over });
const run = (kind, over = {}) => ({ id: kind, kind, repo: 'api', commit: 'a1', finishedAt: 'x', ok: true, ...over });
const found = n => ({ review: { findings: Array(n).fill({}) } });
const states = v => Object.fromEntries(v.steps.map(s => [s.id, s.state]));
const starts = v => v.starts.map(u => u.key);

test('the steps go one after the other; only finished ones let the next one start', () => {
  let v = evaluatePipeline(file(), facts({ steps: flow('current', 'todo') }));
  assert.deepEqual([states(v), starts(v)], [{ implement: 'todo', testplan: 'todo', review: 'todo', fix: 'todo', describe: 'todo', triage: 'idle' }, []]);
  v = evaluatePipeline(file({ modes: modesOf({ implement: 'ask' }) }), facts({ steps: flow('current', 'todo') }));
  assert.deepEqual(v.steps[0].ask, { session: 'implement' });
  v = evaluatePipeline(file(), facts({ steps: flow('done', 'current') }));
  assert.deepEqual([v.steps[1].state, v.steps[1].ask, starts(v)], ['waiting', { session: 'testplan' }, []]);
  v = evaluatePipeline(file(), facts());
  assert.deepEqual([v.steps[2].state, starts(v)], ['next', ['review api']]);
  v = evaluatePipeline(file(), facts({ runs: [run('review', found(2))] }));
  assert.deepEqual([v.steps[3].state, v.steps[3].ask, v.steps[3].why, starts(v)], ['waiting', { runs: [{ id: 'review', name: 'api' }] }, 'api: 2 findings. Mark them handled when they are.', []]);
  v = evaluatePipeline(file(), facts({ runs: [run('review', found(2))], steps: flow('done', 'done', 'done') }));
  assert.deepEqual([v.steps[3].state, starts(v)], ['done', ['describe api']], 'marked done by you');
  assert.deepEqual(starts(evaluatePipeline(file(), facts({ runs: [run('review', found(0))] }))), ['describe api'], 'nothing to fix');
  assert.equal(evaluatePipeline(file(), facts({ runs: [run('review', { review: null })] })).steps[3].why, 'api: read the answer. Mark them handled when they are.', 'an unreadable answer is not a clean one');
  v = evaluatePipeline(file(), facts({ runs: [run('describe'), run('review', found(0))] }));
  assert.deepEqual([states(v), starts(v)], [{ implement: 'done', testplan: 'done', review: 'done', fix: 'done', describe: 'done', triage: 'idle' }, []]);
});

test('a step runs once per repo: not again after a failure, a new commit or a restart in the middle of it', () => {
  const at = over => { const v = evaluatePipeline(file(over.file), facts(over.facts)); return [v.steps[2].state, starts(v)]; };
  assert.deepEqual(at({ facts: { runs: [run('review', { finishedAt: null, ok: undefined })] } }), ['running', []]);
  assert.deepEqual(at({ facts: { runs: [run('review', { ok: false, error: 'limit' })] } }), ['stopped', []]);
  assert.deepEqual(at({ facts: { runs: [run('review', { ok: false, error: 'limit' })], repos: [repo({ commit: 'b2' })] } }), ['stopped', []]);
  assert.deepEqual(at({ file: { started: { 'review api': 'then' } } }), ['stopped', []], 'HQ stopped during the run');
  assert.deepEqual(at({ file: { started: { 'review api': 'then' } }, facts: { starting: 'review api' } }), ['running', []]);
  assert.deepEqual(at({ file: { started: { 'review api': 'then' } }, facts: { runs: [run('review', found(0))] } }), ['done', ['describe api']], 'run again by hand: it goes on');
  const v = evaluatePipeline(file(), facts({ runs: [run('review', found(0))], repos: [repo({ commit: 'b2' })] }));
  assert.deepEqual([v.steps[2].state, v.steps[2].why], ['done', 'New commits since the review of api.']);
});

test('no run while a session works or changes are not committed; repos without a branch or with a pull request are left out', () => {
  assert.deepEqual(starts(evaluatePipeline(file(), facts({ busy: true }))), []);
  const v = evaluatePipeline(file(), facts({ repos: [repo({ dirty: true })] }));
  assert.deepEqual([v.steps[2].state, v.steps[2].why], ['todo', 'Uncommitted changes in api.']);
  const two = [repo(), repo({ index: 1, name: 'web', hasPr: true }), repo({ index: 2, name: 'lib', worked: false })];
  assert.deepEqual(starts(evaluatePipeline(file(), facts({ repos: two }))), ['review api', 'review web']);
  assert.deepEqual(starts(evaluatePipeline(file({ modes: modesOf({ review: 'off' }) }), facts({ repos: two }))), ['describe api'], 'without the review there is nothing to fix either');
  const skipped = evaluatePipeline(file({ skipped: { 'review api': 'api has no worktree' } }), facts());
  assert.deepEqual([skipped.steps[2].state, skipped.steps[2].why, starts(skipped)], ['waiting', 'api has no worktree', ['review api']], 'it says why, and is tried again');
});

test('a failed build is triaged once, next to the steps; one that had failed before is left alone', () => {
  const red = facts({ steps: flow('current', 'todo'), repos: [repo({ failed: 'ci/7' })] });
  assert.deepEqual(starts(evaluatePipeline(file(), red)), ['triage ci/7']);
  assert.deepEqual(starts(evaluatePipeline(file({ seen: ['ci/7'] }), red)), []);
  const done = { ...red, runs: [run('triage', { url: 'ci/7', ok: false, error: 'crashed' })] };
  assert.deepEqual([evaluatePipeline(file(), done).steps.at(-1).state, starts(evaluatePipeline(file(), done))], ['stopped', []]);
  assert.deepEqual(starts(evaluatePipeline(file(), { ...done, repos: [repo({ failed: 'ci/8' })] })), ['triage ci/8'], 'the next build is another one');
  const ask = evaluatePipeline(file({ modes: modesOf({ ...readOnly, triage: 'ask' }) }), red);
  assert.deepEqual([ask.steps.at(-1).ask, starts(ask)], [{ kind: 'triage', repo: 0 }, []]);
  for (const over of [{ on: false }, { stopped: { step: 'triage', why: 'limit' } }, { modes: modesOf({ triage: 'off' }) }]) assert.deepEqual(starts(evaluatePipeline(file(over), red)), []);
});

test('only background runs can be automatic and Settings starts with the same defaults', () => {
  assert.deepEqual(modesOf({ implement: 'auto', fix: 'auto', review: 'ask' }, { implement: 'ask', testplan: 'auto', review: 'off', triage: 'off' }),
    { implement: 'auto', testplan: 'ask', review: 'ask', fix: 'ask', describe: 'auto', triage: 'off', fixbuild: 'auto', rework: 'auto' });
  const fields = FEATURES.find(f => f.id === 'pipeline').fields;
  assert.deepEqual(fields.map(f => [f.path, f.options[0][0], f.options.map(o => o[0]).sort()]), PIPELINE_STEPS.map(s => [`pipeline.${s.id}`, s.mode, [...s.modes].sort()]));
});

let dirs = 0;
function setup() {
  const key = 'DEMO-1', t = { key, title: 'Export' }, sprint = { n: 57 }, log = [], started = [], dir = join(root, String(++dirs));
  const at = { facts: facts(), runs: [], terms: { runUsd: 0.5, dayUsd: 5, ticketLimit: 2, spentToday: 0, spentTicket: 0, blocked: '' }, model: 'haiku', outdated: false, error: null, ready: true, clock: Date.parse('2026-12-18T10:00:00Z') };
  const terms = async () => ({ configured: true, preferred: 'claude', minutes: 5, ...at.terms, agents: [{ id: 'claude', name: 'Claude Code', enabled: true, ready: at.ready, message: 'not found', model: at.model, command: 'claude -p', blocked: at.terms.blocked, stopsAtLimit: true }] });
  const headless = {
    terms, list: () => at.runs, active: () => at.runs.filter(r => !r.finishedAt),
    draft: async (ticket, q) => { if (at.error) throw at.error; return { ...await terms(), folder: at.facts.repos[q.repo].folder, branch: at.facts.repos[q.repo].branch, before: 'a1', about: `${q.kind} ${q.repo}`, url: q.kind === 'triage' ? at.facts.repos[q.repo].failed : null, outdated: at.outdated, prompt: 'p' }; },
    start: async (ticket, b, s, o) => {
      assert.ok(JSON.parse(readFileSync(join(dir, 'DEMO-1.json'), 'utf8')).started[b.from ? b.kind + ' ' + b.from : b.kind === 'triage' ? `triage ${b.url}` : `${b.kind} api`], 'written down before it starts');
      if (b.folder) {
        assert.ok(o.stillApproved());
        assert.deepEqual([b.folder, b.branch, b.before], ['worktree', 'feature', 'a1']);
      }
      started.push([b.kind, o.automatic]);
      at.runs.unshift({ id: `r${started.length}`, key, kind: b.kind, repairOf: b.from, repo: at.facts.repos[b.repo].name, url: b.url, commit: 'a1', automatic: true, finishedAt: null });
    },
  };
  const make = () => createPipeline({ dir, enabled: () => true, defaults: () => undefined, headless, ticketOf: () => ({ t, sprint }), factsOf: async () => at.facts,
    events: { append: async e => { log.push([e.kind, e.text]); } }, changed: () => {}, httpError, now: () => new Date(at.clock) });
  const pipeline = make();
  const turnOn = async (modes = {}, over = {}) => {
    const d = await pipeline.draft(t, sprint), r = await pipeline.turnOn(t, { agent: 'claude', runUsd: d.runUsd, models: Object.fromEntries(Object.keys(d.stepUsd).map(k => [k, at.model])), modes: { ...d.modes, ...readOnly, ...modes }, ...over }, sprint);
    await pipeline.check();
    return r;
  };
  const finish = over => { Object.assign(at.runs[0], { finishedAt: 'x', ok: true }, over); return pipeline.check(); };
  return { t, sprint, at, log, started, pipeline, make, turnOn, finish, view: () => pipeline.view(key, at.facts) };
}
const refused = (p, status, text) => assert.rejects(p, e => e.status === status && text.test(e.message));

test('off until turned on; then review and description run by themselves, one at a time, and never twice', async () => {
  const { at, started, pipeline, make, turnOn, finish, view, log } = setup();
  await pipeline.check();
  assert.deepEqual([started, view().state], [[], 'none']);
  await turnOn();
  assert.deepEqual([started, view().steps[2].state], [[['review', true]], 'running']);
  await pipeline.check();
  assert.equal(started.length, 1, 'one automatic run at a time');
  await finish({ review: { findings: [] } });
  assert.deepEqual(started.map(s => s[0]), ['review', 'describe']);
  await finish({ ok: false, error: 'Stopped at the limit' });
  await make().check();
  at.runs.length = 0;
  await make().check();
  assert.equal(started.length, 2, 'neither a failure nor a restart without the run\'s file repeats it');
  assert.deepEqual(log.map(e => e[0]), ['pipeline.run', 'pipeline.run']);
});

test('new pipelines default to all three automatic writes and preserve a saved read-only choice', async () => {
  const { at, t, sprint, pipeline, turnOn, started } = setup();
  const writeTarget = { name: 'api', folder: 'worktree', branch: 'feature' };
  at.facts = facts({ steps: flow('current', 'todo'), repos: [repo({ ...writeTarget, worked: false })] });
  const { modes } = await pipeline.draft(t, sprint);
  assert.deepEqual([modes.implement, modes.fixbuild, modes.rework], ['auto', 'auto', 'auto']);
  await turnOn(modes, { confirmWrites: true, writeTarget });
  assert.deepEqual(started, [['implement', true]]);
  await turnOn(readOnly);
  assert.deepEqual((await pipeline.draft(t, sprint)).modes, { ...modes, ...readOnly });
});

test('automatic implementation waits for the selected worktree and a current step, then leaves the commit to the user', async () => {
  const { at, turnOn, started, pipeline, finish, make, view } = setup();
  const writeTarget = { name: 'api', folder: 'worktree', branch: 'feature' };
  at.facts = facts({ steps: flow('todo', 'todo'), repos: [repo({ ...writeTarget, worked: false })] });
  await refused(turnOn({ implement: 'auto' }, { confirmWrites: true, writeTarget: { ...writeTarget, branch: 'other' } }), 409, /worktree/);
  await turnOn({ implement: 'auto' }, { confirmWrites: true, writeTarget });
  assert.deepEqual(started, []);
  at.facts.steps = flow('current', 'todo');
  at.facts.repos[0].dirty = true;
  await pipeline.check();
  assert.deepEqual(started, []);
  at.facts.repos[0].dirty = false;
  await pipeline.check();
  assert.deepEqual(started, [['implement', true]]);
  await finish({});
  await make().check();
  assert.match(view().steps[0].why, /commit/);
  assert.equal(started.length, 1);
});

for (const [kind, after] of [['fixbuild', 'triage'], ['rework', 'suggest']]) {
  test(kind + ' runs once after new successful evidence on the approved revision', async () => {
    const { at, turnOn, started, pipeline, finish, make } = setup();
    const writeTarget = { name: 'api', folder: 'worktree', branch: 'feature' };
    at.facts = facts({ repos: [repo({ ...writeTarget, failed: 'build' })] });
    const source = run(after, { branch: 'feature', url: 'build', startedAt: new Date(at.clock - 1000).toISOString() });
    at.runs.push(source);
    await turnOn({ [kind]: 'auto', review: 'off', describe: 'off' }, { confirmWrites: true, writeTarget });
    assert.deepEqual(started, []);
    at.runs.unshift({ ...source, id: 'new', commit: 'old', startedAt: new Date(at.clock + 1000).toISOString() });
    await pipeline.check();
    assert.deepEqual(started, []);
    at.runs[0].commit = 'a1';
    await pipeline.check();
    assert.deepEqual(started, [[kind, true]]);
    await finish({ ok: false, error: 'failed' });
    await make().check();
    assert.equal(started.length, 1);
  });
}

test('a budget stop keeps the manual repair linked to the original investigation', async () => {
  const { at, turnOn, started, pipeline, view } = setup();
  const writeTarget = { name: 'api', folder: 'worktree', branch: 'feature' };
  at.facts = facts({ repos: [repo(writeTarget)] });
  await turnOn({ rework: 'auto', review: 'off', describe: 'off' }, { confirmWrites: true, writeTarget });
  at.terms.blocked = 'Ticket budget exhausted';
  at.terms.confirmation = 'current spend';
  at.runs.push(run('suggest', { branch: 'feature', startedAt: new Date(at.clock + 1000).toISOString() }));
  await pipeline.check();
  assert.equal(view().state, 'stopped');
  assert.deepEqual(view().steps.find(x => x.id === 'rework').ask, { kind: 'rework', from: 'suggest' });
  assert.deepEqual(started, []);
});

test('a limit stops the pipeline and says so on Today until it is resumed; pausing hides it', async () => {
  const { t, at, started, pipeline, turnOn, view, log } = setup();
  at.terms.confirmation = 'current spend';
  at.terms.blocked = 'A run may cost $0.50, and $4.80 of $5.00 for today is used.';
  await turnOn();
  assert.deepEqual([started, view().state, log], [[], 'stopped', [['pipeline.stopped', `Pipeline stopped at Review: ${at.terms.blocked}`]]]);
  assert.deepEqual(pipeline.waiting(), [{ key: 'DEMO-1', step: 'review', label: 'Review', state: 'stopped', why: at.terms.blocked }]);
  assert.deepEqual(view().steps[2].ask, { kind: 'review', repo: 0 });
  at.terms.blocked = '';
  await pipeline.check();
  assert.deepEqual(started, [], 'it does not go on by itself when the limit is free again');
  await turnOn();
  assert.equal(started.length, 1);
  pipeline.pause(t);
  assert.deepEqual([view().state, pipeline.waiting()], ['paused', []]);
  assert.throws(() => pipeline.pause(t), e => e.status === 409);
});

test('a run that cannot start is skipped with its reason, logged once, and starts when the reason is gone', async () => {
  const { at, started, pipeline, turnOn, view, log } = setup();
  at.error = httpError(409, 'api has no worktree');
  await turnOn();
  at.clock += 61_000;
  await pipeline.check();
  assert.deepEqual([started, log, view().steps[2].why], [[], [['pipeline.skipped', 'Review did not start: api has no worktree']], 'api has no worktree']);
  assert.equal(pipeline.waiting()[0].why, 'api has no worktree');
  Object.assign(at, { error: null, outdated: true });
  await pipeline.check();
  assert.equal(log.length, 1, 'not asked again within a minute');
  at.clock += 61_000;
  await pipeline.check();
  assert.match(log[1][1], /on origin has commits that the worktree does not have/);
  at.outdated = false;
  at.clock += 61_000;
  await pipeline.check();
  assert.deepEqual([started.length, view().steps[2].state], [1, 'running']);
});

test('it runs with what the dialog showed: other settings are refused there, and stop it later', async () => {
  const { at, started, turnOn, finish, view, t, sprint, pipeline } = setup();
  await refused(turnOn({}, { runUsd: 9 }), 409, /settings changed/);
  await refused(turnOn({ implement: 'auto' }), 400, /Confirm automatic writes/);
  await refused(turnOn({}, { agent: 'codex' }), 400, /agent that is turned on/);
  await refused(pipeline.turnOn(t, {}, sprint), 400, /must be one of/);
  await turnOn();
  at.model = 'opus';
  await finish({ review: { findings: [] } });
  assert.deepEqual([started.length, view().state], [1, 'stopped']);
  assert.match(view().steps[4].why, /model or the limit per run is another one/);
  await turnOn();
  assert.equal(started.length, 2, 'resuming accepts the new one');
});

test('builds that had failed before it was turned on are left alone, a new one is triaged without the steps before it', async () => {
  const { at, started, pipeline, turnOn, view } = setup();
  at.facts = facts({ steps: flow('current', 'todo'), repos: [repo({ failed: 'ci/7' })] });
  await turnOn();
  assert.deepEqual([started, view().steps.at(-1).state], [[], 'idle']);
  at.facts.repos[0].failed = 'ci/8';
  assert.equal(view().steps.at(-1).state, 'next');
  await pipeline.check();
  assert.deepEqual(started, [['triage', true]], 'once, though the page and the observer both look');
});

test('the ticket page: by hand with one button and no off label, automated with its steps, what waits and the buttons for it; text is escaped', () => {
  assert.equal(pipelineRow(null), '');
  assert.deepEqual(pipelineRow({ state: 'none', steps: [] }).match(/data-act="[\w-]+"/g), ['data-act="pipeline"']);
  assert.doesNotMatch(pipelineRow({ state: 'none', steps: [] }), /k-chip|>off</);
  const v = evaluatePipeline(file(), facts({ repos: [repo({ name: '<api>' })], runs: [run('review', { repo: '<api>', ...found(1) })] }));
  const html = pipelineRow(v);
  assert.deepEqual(html.match(/data-act="[\w-]+"/g), ['data-act="pl-ask"', 'data-act="wf-mark"', 'data-act="pl-pause"', 'data-act="pipeline"']);
  assert.ok(html.includes('&lt;api&gt;: 1 finding') && !html.includes('<api>'));
  assert.doesNotMatch(pipelineRow({ ...v, state: 'paused' }), /pl-ask|pl-pause/);
});
