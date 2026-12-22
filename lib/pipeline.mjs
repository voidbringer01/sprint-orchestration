// The ticket pipeline: a fixed list of steps, each run once, and the triage of failed builds next to them. HQ's own code
// decides here whether the next step may start; no agent does. Pure.
const RUN_MODES = ['off', 'ask', 'auto'], SESSION_MODES = ['off', 'ask'];

/** `modes[0]`… are what a ticket can choose, `mode` is the default. Write steps require separate ticket approval. */
export const PIPELINE_STEPS = [
  { id: 'implement', label: 'Implement', session: 'implement', run: true, write: true, modes: RUN_MODES, mode: 'auto' },
  { id: 'testplan', label: 'Test plan', session: 'testplan', modes: SESSION_MODES, mode: 'ask' },
  { id: 'review', label: 'Review', run: true, modes: RUN_MODES, mode: 'auto' },
  { id: 'fix', label: 'Fix findings', modes: SESSION_MODES, mode: 'ask' },
  { id: 'describe', label: 'PR description', run: true, modes: RUN_MODES, mode: 'auto' },
  // These steps run alongside the sequence.
  { id: 'triage', label: 'Failed builds', run: true, modes: RUN_MODES, mode: 'auto' },
  { id: 'fixbuild', label: 'Repair after triage', run: true, write: true, after: 'triage', modes: ['off', 'auto'], mode: 'auto' },
  { id: 'rework', label: 'Apply PR suggestions', run: true, write: true, after: 'suggest', modes: ['off', 'auto'], mode: 'auto' },
];

const SEQUENCE = PIPELINE_STEPS.filter(s => !s.after && s.id !== 'triage');
const PAST = ['done', 'passed', 'skipped'];
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = names => names.join(', ');

/** The modes of a ticket: what it chose, else the settings, else the defaults above. */
export const modesOf = (chosen, settings) => Object.fromEntries(PIPELINE_STEPS.map(s =>
  [s.id, [chosen?.[s.id], settings?.[s.id]].find(m => s.modes.includes(m)) ?? s.mode]));

/** What a run step is about: one repo's branch, or one failed build. `key` is what makes a second automatic run impossible. */
const unitKey = (step, r) => (step === 'triage' ? `triage ${r.failed}` : `${step} ${r.name}`);

function unitOf(step, r, s, f) {
  const run = f.runs.find(x => x.kind === step && x.repo === r.name && (step !== 'triage' || x.url === r.failed));
  const unit = { step, repo: r.index, name: r.name, key: unitKey(step, r), url: r.failed, run };
  if (run) return { ...unit, state: !run.finishedAt ? 'running' : run.ok ? 'done' : 'stopped', why: run.finishedAt && !run.ok ? `${r.name}: ${run.error}` : '' };
  if (f.starting === unit.key) return { ...unit, state: 'running', why: '' };
  if (s.started?.[unit.key]) return { ...unit, state: 'stopped', why: `${r.name}: HQ stopped during the run, so its answer is lost.` };
  return { ...unit, state: 'open', why: s.skipped?.[unit.key] ?? '' };
}

/** A step of background runs from its units. An open one waits for a click, or may start: then it is in `starts`. */
function runStep(step, mode, units, hold) {
  const of = state => units.filter(u => u.state === state), open = of('open'), stopped = of('stopped');
  const again = u => u.from ? undefined : { kind: step, repo: u.repo };
  if (of('running').length) return { state: 'running', why: list(of('running').map(u => u.name)) };
  if (stopped.length) return { state: 'stopped', why: stopped[0].why, ask: again(stopped[0]), starts: step === 'triage' && mode === 'auto' ? open : [] };
  if (!open.length) return { state: 'done', why: '' };
  if (hold) return { state: 'todo', why: hold };
  if (mode === 'ask') return { state: 'waiting', why: list(open.map(u => u.name)), ask: again(open[0]) };
  const skipped = open.filter(u => u.why);
  return { state: skipped.length === open.length ? 'waiting' : 'next', why: skipped.map(u => u.why).join(' '), starts: open };
}

/**
 * Where the pipeline of a ticket stands.
 * s = its file: { on, stopped: { step, why } | null, modes, seen: [url], started: { unit: at }, skipped: { unit: why } }
 * f = { steps: the workflow's steps, busy: a session of the ticket works, starting: unit | null, runs: newest first,
 *       repos: [{ index, name, commit, worked, dirty, hasPr, failed: url of its failed last build | null }] }
 * → { state: on|paused|stopped, steps: [{ id, label, mode, state: done|running|waiting|next|stopped|todo|idle|off, why, ask? }], starts: [unit] }
 * ask = what the step's button opens: { session } a task preset, { kind, repo } a background run, { runs: [{ id, name }] } the answers of some.
 */
export function evaluatePipeline(s, f) {
  const wf = id => f.steps.find(x => x.id === id) ?? {};
  const reviewed = !!wf('review').marked, worked = f.repos.filter(r => r.worked), dirty = worked.filter(r => r.dirty);
  const hold = f.busy ? 'A session is working on the ticket.' : dirty.length ? `Uncommitted changes in ${list(dirty.map(r => r.name))}.` : '';
  const units = (step, repos) => repos.map(r => unitOf(step, r, s, f));
  const session = (id, preset) => mode => PAST.includes(wf(id).state) ? { state: 'done', why: '' }
    : f.busy ? { state: 'todo', why: hold }
    : mode === 'ask' ? { state: 'waiting', why: '', ask: { session: preset } } : { state: 'todo', why: 'You start it.' };

  const look = {
    implement: mode => {
      if (mode !== 'auto' || PAST.includes(wf('implement').state)) return session('implement', 'implement')(mode);
      if (!target) return { state: 'waiting', why: 'Choose a worktree in Automate steps.' };
      const unit = unitOf('implement', target, s, f);
      if (unit.state === 'done') return { state: 'waiting', why: 'Review the implementation and commit the changes before continuing.' };
      return runStep('implement', mode, [unit], hold || (target.dirty ? 'Review uncommitted changes first.' : wf('implement').state !== 'current' ? 'Waiting for the implementation step.' : ''));
    },
    testplan: session('testplan', 'testplan'),
    review: mode => {
      if (reviewed) return { state: 'done', why: 'Marked by you.' };
      const all = units('review', worked), out = runStep('review', mode, all, hold);
      const old = all.filter(u => u.state === 'done' && u.run.commit !== worked.find(r => r.index === u.repo).commit);
      return out.state === 'done' && old.length ? { ...out, why: `New commits since the review of ${list(old.map(u => u.name))}.` } : out;
    },
    fix: () => {
      const left = units('review', worked).filter(u => u.run?.ok && u.run.review?.findings.length !== 0);
      if (reviewed || s.modes.review === 'off' || !left.length) return { state: 'done', why: reviewed ? 'Marked by you.' : '' };
      const why = left.map(u => `${u.name}: ${u.run.review ? count(u.run.review.findings.length, 'finding') : 'read the answer'}`).join(', ');
      return f.busy ? { state: 'todo', why: hold } : { state: 'waiting', why: `${why}. Mark them handled when they are.`, ask: { runs: left.map(u => ({ id: u.run.id, name: u.name })) } };
    },
    describe: mode => {
      const all = units('describe', worked.filter(r => !r.hasPr)), out = runStep('describe', mode, all, hold);
      return out.state === 'done' && all.length ? { ...out, why: 'Read and save it in the Sessions tab.' } : out;
    },
  };

  const target = f.repos.find(r => s.writeTarget && r.name === s.writeTarget.name && r.branch === s.writeTarget.branch && r.folder === s.writeTarget.folder);
  let first = true;
  const steps = SEQUENCE.map(({ id, label }) => {
    const mode = s.modes[id];
    if (mode === 'off' && id !== 'implement') return { id, label, mode, state: 'off', why: '' };
    const at = first ? look[id](mode) : { state: 'todo', why: '' };
    if (at.state !== 'done') first = false;
    return { id, label, mode, ...at };
  });
  const failed = units('triage', f.repos.filter(r => r.failed && !s.seen?.includes(r.failed)));
  const builds = s.modes.triage === 'off' ? { state: 'off', why: '' } : failed.length ? runStep('triage', s.modes.triage, failed, '') : { state: 'idle', why: 'Waits for a failed build.' };
  const parallel = [{ id: 'triage', label: PIPELINE_STEPS.find(x => x.id === 'triage').label, mode: s.modes.triage, ...builds }];
  for (const { id, label, after } of PIPELINE_STEPS.filter(x => x.after && s.modes[x.id] === 'auto')) {
    const sources = target ? f.runs.filter(r => r.kind === after && r.ok && r.repo === target.name && r.branch === target.branch &&
      r.startedAt >= s.writeSince?.[id] && r.commit === target.commit && (after !== 'triage' || r.url === target.failed)) : [];
    const units = sources.map(source => {
      const key = id + ' ' + source.id, run = f.runs.find(r => r.repairOf === source.id);
      const state = run ? (!run.finishedAt ? 'running' : run.ok ? 'done' : 'stopped') :
        f.starting === key ? 'running' : s.started?.[key] ? 'stopped' : 'open';
      return { step: id, key, name: target.name, repo: target.index, from: source.id, state,
        why: state === 'stopped' ? run?.error || 'Check the previous write before continuing.' : s.skipped?.[key] };
    });
    const status = units.length ? runStep(id, 'auto', units, hold || (target.dirty ? 'Review uncommitted changes first.' : '')) :
      { state: target ? 'idle' : 'waiting', why: target ? 'Waiting for a new successful investigation.' : 'Choose a worktree in Automate steps.' };
    parallel.push({ id, label, mode: 'auto', ...status });
  }

  const state = !s.on ? 'paused' : s.stopped ? 'stopped' : 'on';
  const starts = state === 'on' ? [...parallel, ...steps].flatMap(x => x.starts ?? []) : [];
  return { state, starts, steps: [...steps, ...parallel].map(({ starts: pending, ...x }) => {
    if (state !== 'stopped' || x.id !== s.stopped.step) return x;
    if (s.stopped.budget) {
      if (!pending?.length) return x;
      return { ...x, state: 'stopped', why: s.stopped.why, ask: pending[0].from ? { kind: x.id, from: pending[0].from } : { kind: x.id, repo: pending[0].repo }, manual: true };
    }
    return { ...x, state: 'stopped', why: s.stopped.why, ask: undefined };
  }) };

}
