// Where each ticket stands in its workflow: the state machine of lib/workflow.mjs over the ticket's facts, plus the steps
// the user marked done or skipped and the moves from step to step, kept in <dir>/<KEY>.json and the event log.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MARKS, WORKFLOW_STEPS, evaluate, workflowSteps } from '../workflow.mjs';

const HISTORY = 50;
const RUN_MS = 120_000;

export function createWorkflow({ usage, dir, events, httpError, registry = WORKFLOW_STEPS, postTask = () => true, now = () => new Date(), testWarnings = () => true }) {
  const file = key => join(dir, `${key}.json`);
  const load = key => {
    try { return { marks: {}, history: [], ...JSON.parse(readFileSync(file(key), 'utf8')) }; } catch { return { marks: {}, history: [] }; }
  };
  const save = (key, s) => { mkdirSync(dir, { recursive: true }); writeFileSync(file(key), `${JSON.stringify(s, null, 2)}\n`); };
  const steps = () => workflowSteps(registry).filter(s => s.id !== 'posttask' || postTask());
  const stepOf = id => {
    const s = steps().find(x => x.id === id);
    if (!s) throw httpError(400, `No workflow step "${id}".`);
    return s;
  };

  /** The machine for one ticket; a move to another step is kept, and logged unless it is the first look. */
  function view(facts) {
    const s = load(facts.key);
    const w = evaluate(steps(), { ...facts, testWarnings: testWarnings() }, s.marks);
    if (!('current' in s) || s.current !== w.current) {
      const at = now().toISOString();
      if ('current' in s) {
        const label = w.steps.find(x => x.id === w.current)?.label;
        events.append({ kind: 'workflow.step', key: facts.key, text: label ? `Workflow: ${label} is next` : 'Workflow: every step is done', data: { from: s.current, to: w.current } })
          .catch(e => console.warn(`[workflow] ${e.message}`));
      }
      Object.assign(s, { current: w.current, since: at, history: [{ at, from: s.current ?? null, to: w.current }, ...s.history].slice(0, HISTORY) });
      save(facts.key, s);
    }
    return { ...w, since: s.since, releaseEvidence: !!facts.release || s.marks.release?.state === 'done' };
  }

  /** Marks a step done or skipped for this ticket; state null takes the mark away. */
  function mark(facts, id, state, reason) {
    // Legacy delivery confirmation remains independent of generic task results.
    if (id !== 'release') stepOf(id);
    if (state != null && !MARKS.includes(state)) throw httpError(400, `A step is marked ${MARKS.join(' or ')}.`);
    const s = load(facts.key);
    const note = id === 'testplan' && state === 'skipped' && typeof reason === 'string' ? reason.trim() : '';
    if (note.length > 300) throw httpError(400, 'Keep the reason within 300 characters.');
    if (state) s.marks[id] = { state, at: now().toISOString() };
    else delete s.marks[id];
    if (note) s.marks[id].reason = note;
    save(facts.key, s);
    return view(facts);
  }

  /** Runs the script action of a step (a step kept in the workspace); it gets the facts and ctx and answers a text. */
  async function run(facts, id, index, ctx) {
    const a = stepOf(id).actions?.[index];
    if (typeof a?.run !== 'function' || !(a.when?.(facts) ?? true)) throw httpError(400, 'That step has no such script action now.');
    const end = usage?.('workflow');
    let timer;
    try {
      const r = await Promise.race([a.run({ ...ctx, facts }), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer after ${RUN_MS / 1000} s`)), RUN_MS); })]);
      const result = { label: a.label, text: String(r?.text ?? r ?? 'Done.').slice(0, 4000) };
      end?.('completed');
      return result;
    } catch (e) {
      end?.('failed');
      throw httpError(502, `${a.label}: ${e.message}`);
    } finally { clearTimeout(timer); }
  }

  return { view, mark, run };
}
