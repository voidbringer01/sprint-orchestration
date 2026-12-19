// The ticket pipeline: a fixed list of steps, each run once, and the triage of failed builds next to them. HQ's own code
// decides here whether the next step may start; no agent does. Pure.
const RUN_MODES = ['off', 'ask', 'auto'], SESSION_MODES = ['off', 'ask'];

/** `modes[0]`… are what a ticket can choose, `mode` is the default. Only read-only background runs (`run`) can be automatic: only those have a hard cost limit. */
export const PIPELINE_STEPS = [
  { id: 'implement', label: 'Implement', session: 'implement', modes: SESSION_MODES, mode: 'off' },
  { id: 'testplan', label: 'Test plan', session: 'testplan', modes: SESSION_MODES, mode: 'ask' },
  { id: 'review', label: 'Review', run: true, modes: RUN_MODES, mode: 'auto' },
  { id: 'fix', label: 'Fix findings', modes: SESSION_MODES, mode: 'ask' },
  { id: 'describe', label: 'PR description', run: true, modes: RUN_MODES, mode: 'auto' },
  // The last one: it runs next to the others, not after them.
  { id: 'triage', label: 'Failed builds', run: true, modes: RUN_MODES, mode: 'auto' },
];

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
  const again = u => ({ kind: step, repo: u.repo });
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
    implement: session('implement', 'implement'),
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

  let first = true;
  const steps = PIPELINE_STEPS.slice(0, -1).map(({ id, label }) => {
    const mode = s.modes[id];
    if (mode === 'off' && id !== 'implement') return { id, label, mode, state: 'off', why: '' };
    const at = first ? look[id](mode) : { state: 'todo', why: '' };
    if (at.state !== 'done') first = false;
    return { id, label, mode, ...at };
  });
  const failed = units('triage', f.repos.filter(r => r.failed && !s.seen?.includes(r.failed)));
  const builds = s.modes.triage === 'off' ? { state: 'off', why: '' } : failed.length ? runStep('triage', s.modes.triage, failed, '') : { state: 'idle', why: 'Waits for a failed build.' };
  steps.push({ id: 'triage', label: PIPELINE_STEPS.at(-1).label, mode: s.modes.triage, ...builds });

  const state = !s.on ? 'paused' : s.stopped ? 'stopped' : 'on';
  const starts = state === 'on' ? [...steps.at(-1).starts ?? [], ...steps.slice(0, -1).flatMap(x => x.starts ?? [])] : [];
  return { state, starts, steps: steps.map(({ starts: _, ...x }) => (state === 'stopped' && x.id === s.stopped.step ? { ...x, state: 'stopped', why: s.stopped.why, ask: undefined } : x)) };
}
