// A ticket's success measure: a broad statement made observable as a task, a unit and what counts, a baseline before the
// change, follow-ups after it and a decision point. Pure.
//
// Stored as measures/<KEY>.json in the workspace:
//   { key, statement, task, unit, counts, decision, by: 'YYYY-MM-DD' | '',
//     observations: [{ kind: 'baseline' | 'followup', at: 'YYYY-MM-DD', value: number, note, scope }] }
// An observation's scope is scopeOfMeasure() of the task, unit and what counts it was taken for. Only a follow-up with the
// scope of the current baseline is compared with it; observations of another scope stay, marked as not comparable.
import { createHash } from 'node:crypto';

export const FIELDS = { statement: 'the success statement', task: 'the task to observe', unit: 'the unit', counts: 'what counts', decision: 'the decision to take' };
const SCOPED = ['task', 'unit', 'counts'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const problem = (status, message) => Object.assign(new Error(message), { status });
const norm = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Which population a measure observes: changes when the task, unit or what counts changes, not with spacing or case. */
export const scopeOfMeasure = m => createHash('sha256').update(JSON.stringify(SCOPED.map(f => norm(m[f]).toLowerCase()))).digest('hex').slice(0, 12);

export const baselineOf = m => m?.observations.findLast(o => o.kind === 'baseline' && o.scope === scopeOfMeasure(m)) ?? null;

function observation(kind, input, scope, today) {
  const value = typeof input.value === 'string' && input.value.trim() ? Number(input.value) : input.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw problem(400, 'Enter the value as a number.');
  const at = input.at || today;
  if (!DATE.test(at)) throw problem(400, 'Enter the date as YYYY-MM-DD.');
  if (at > today) throw problem(400, 'Record what was measured, not a date in the future.');
  return { kind, at, value, note: norm(input.note).slice(0, 500), scope };
}

/**
 * The measure with the fields as entered. Once there is a baseline, the task, unit and what counts stay fixed: measuring
 * something else needs a new baseline in the same step, and what was measured before is no longer compared.
 */
export function defineMeasure(old, key, fields, today) {
  const m = { key };
  for (const [f, label] of Object.entries(FIELDS)) {
    m[f] = norm(fields[f]).slice(0, 500);
    if (!m[f]) throw problem(400, `Enter ${label}.`);
  }
  m.by = norm(fields.by);
  if (m.by && !DATE.test(m.by)) throw problem(400, 'Enter the decision date as YYYY-MM-DD.');
  m.observations = old?.observations ?? [];
  const scope = scopeOfMeasure(m), before = baselineOf(old);
  if (before && before.scope !== scope && fields.baseline == null) {
    throw problem(409, `The baseline of ${before.at} fixed the task, unit and what counts. To measure something else, take a new baseline with it.`);
  }
  if (fields.baseline != null) {
    if (before?.scope === scope) throw problem(409, `There is a baseline for this already, from ${before.at}.`);
    m.observations = [...m.observations, observation('baseline', fields.baseline, scope, today)];
  }
  return m;
}

/** The measure with one more observation. `scope`: what the page showed, so a changed measure is refused, not mixed in. */
export function observe(m, kind, input, today) {
  if (!m) throw problem(404, 'This ticket has no success measure.');
  const scope = scopeOfMeasure(m), base = baselineOf(m);
  if (input.scope && input.scope !== scope) throw problem(409, 'What this measure observes changed meanwhile. Reload and check it.');
  if (kind === 'baseline' && base) throw problem(409, `There is a baseline for this already, from ${base.at}.`);
  if (kind === 'followup' && !base) throw problem(409, 'Take a baseline before a follow-up.');
  const o = observation(kind, input, scope, today);
  if (kind === 'followup' && o.at < base.at) throw problem(400, `A follow-up comes after the baseline of ${base.at}.`);
  return { ...m, observations: [...m.observations, o] };
}

/** The measure as the page shows it: the follow-ups compared with the baseline, and what was measured for something else. */
export function compareMeasure(m) {
  const scope = scopeOfMeasure(m), baseline = baselineOf(m);
  const same = baseline ? m.observations.filter(o => o.kind === 'followup' && o.scope === scope && o.at >= baseline.at) : [];
  const followups = same.map(o => ({ ...o, change: o.value - baseline.value, percent: baseline.value ? Math.round((o.value - baseline.value) / Math.abs(baseline.value) * 100) : null }));
  return { ...m, scope, baseline, followups, other: m.observations.filter(o => o !== baseline && !same.includes(o)), comparable: followups.length > 0 };
}
