// Runs the ticket pipelines: after each look of the observer it asks lib/pipeline.mjs what may start, and starts it as a
// background run. What the user chose and what was started is kept in <dir>/<KEY>.json, so a restart repeats nothing.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDone } from '../checks.mjs';
import { PIPELINE_STEPS, evaluatePipeline, modesOf } from '../pipeline.mjs';
import { agentShort } from '../../public/shell/features.js';

const RETRY_MS = 60_000; // a skipped start asks git and CI again at most this often
const KINDS = PIPELINE_STEPS.filter(s => s.run).map(s => s.id);

export async function retryRead(read, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); } catch (e) {
      if (attempt >= retries || !['ETIMEDOUT', 'ECONNRESET', 503].includes(e.code ?? e.status)) throw e;
      await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

export function createPipeline({ dir, enabled, defaults, headless, ticketOf, factsOf, events, changed, httpError, now = () => new Date() }) {
  const file = key => join(dir, `${key}.json`);
  const load = key => { try { return JSON.parse(readFileSync(file(key), 'utf8')); } catch { return null; } };
  function save(key, s) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file(key)}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
    renameSync(`${file(key)}.tmp`, file(key));
    changed('sessions', 0);
  }
  const keys = () => { try { return readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch { return []; } };
  const log = (kind, key, text) => events.append({ kind: `pipeline.${kind}`, key, text }).catch(e => console.warn(`[pipeline] ${e.message}`));
  const labelOf = step => PIPELINE_STEPS.find(s => s.id === step).label;

  const seen = new Map(); // key → the last look, for Today
  const skippedAt = new Map();
  let starting = null; // { key, unit } between the note in the file and the run being in headless

  const evaluated = (key, s, facts) => evaluatePipeline({ ...s, modes: modesOf(s.modes, defaults()) },
    { ...facts, runs: headless.list(key), starting: starting?.key === key ? starting.unit : null });

  /** The pipeline on the ticket page; null when the feature is off. */
  function view(key, facts) {
    if (!enabled()) return null;
    const s = load(key);
    if (!s) return { state: 'none', steps: [] };
    const { starts, ...v } = evaluated(key, s, facts);
    if (starts.length) check(); // the page can know of a build or commit before the observer looks again
    return v;
  }

  /** The pipelines that need you, from the last look. */
  const waiting = () => (enabled() ? [...seen] : []).flatMap(([key, { state, steps }]) => (state === 'paused' ? [] : steps)
    .filter(x => (state === 'stopped' ? x.state === 'stopped' : x.state === 'waiting' || x.state === 'stopped'))
    .map(x => ({ key, step: x.id, label: x.label, state: x.state, why: x.why })));

  /** What the dialog shows: the modes and, per kind of run, the command, model and limits every later one will use. */
  async function draft(t, sprint) {
    const terms = await Promise.all(KINDS.map(kind => headless.terms(t, kind, sprint)));
    if (!enabled() || !terms[0].configured) return { configured: false };
    const s = load(t.key), [{ agents, ...first }] = terms;
    return { ...first, state: s ? (!s.on ? 'paused' : s.stopped ? 'stopped' : 'on') : 'none', preferred: s?.agent ?? first.preferred, modes: modesOf(s?.modes, defaults()),
      steps: PIPELINE_STEPS.map(({ id, label, modes, run }) => ({ id, label, modes, run: !!run })),
      agents: agents.map((a, i) => ({ ...a, runs: Object.fromEntries(KINDS.map((kind, k) => [kind, (({ command, model, blocked }) => ({ command, model, blocked }))(terms[k].agents[i])])) })) };
  }

  /** Turns the pipeline on with what the dialog showed; also how a paused or stopped one goes on. */
  async function turnOn(t, b, sprint) {
    const d = await draft(t, sprint);
    if (!d.configured) throw httpError(409, 'The ticket pipeline or background runs are turned off in Settings → Agents.');
    for (const s of d.steps) if (!s.modes.includes(b.modes?.[s.id])) throw httpError(400, `${s.label} must be one of: ${s.modes.join(', ')}.`);
    const a = d.agents.find(x => x.id === b.agent);
    if (!a) throw httpError(400, 'Choose an agent that is turned on.');
    const models = Object.fromEntries(KINDS.map(kind => [kind, a.runs[kind].model]));
    if (b.runUsd !== d.runUsd || KINDS.some(kind => b.models?.[kind] !== models[kind])) throw httpError(409, 'Run settings changed. Close this dialog and open it again.');
    const facts = await retryRead(() => factsOf(t, sprint)), old = load(t.key);
    for (const id of skippedAt.keys()) if (id.startsWith(`${t.key} `)) skippedAt.delete(id);
    const before = !old || modesOf(old.modes).triage === 'off' ? facts.repos.map(r => r.failed).filter(Boolean) : [];
    save(t.key, { ...old, on: true, stopped: null, at: now().toISOString(), agent: a.id, modes: Object.fromEntries(d.steps.map(s => [s.id, b.modes[s.id]])), models, runUsd: d.runUsd,
      seen: [...new Set([...old?.seen ?? [], ...before])], started: old?.started ?? {}, skipped: {} });
    check();
    return { ok: true };
  }

  function pause(t) {
    const s = load(t.key);
    if (!s?.on) throw httpError(409, `${t.key} has no running pipeline.`);
    save(t.key, { ...s, on: false });
    seen.delete(t.key);
    return { ok: true };
  }

  function stopAt(key, step, why) {
    save(key, { ...load(key), stopped: { step, why } });
    log('stopped', key, `Pipeline stopped at ${labelOf(step)}: ${why}`);
  }

  function skip(key, unit, why) {
    skippedAt.set(`${key} ${unit.key}`, now().getTime());
    const s = load(key);
    if (s.skipped?.[unit.key] === why) return;
    save(key, { ...s, skipped: { ...s.skipped, [unit.key]: why } });
    log('skipped', key, `${labelOf(unit.step)} did not start: ${why}`);
  }

  /** Starts one unit. False when it was skipped, so another may go; true when one started or the pipeline may not go on. */
  async function begin(t, sprint, unit) {
    const { key } = t;
    if (now().getTime() - (skippedAt.get(`${key} ${unit.key}`) ?? 0) < RETRY_MS) return false;
    const refusal = e => { skip(key, unit, e.message.split('\n')[0]); return false; };
    let d;
    try { d = await headless.draft(t, { kind: unit.step, repo: unit.repo }, sprint); } catch (e) { return refusal(e); }
    const s = load(key); // paused or changed while git and CI answered
    if (!d.configured || !s?.on || s.stopped) return true;
    if (unit.step === 'triage' && d.url !== unit.url) return false;
    if (d.outdated) { skip(key, unit, `The branch of ${unit.name} on origin has commits that the worktree does not have: pull them first.`); return false; }
    const a = d.agents.find(x => x.id === s.agent);
    const why = !a ? `${agentShort(s.agent)} is turned off in Settings → Agents.` : !a.ready ? a.message : a.blocked
      || (a.model !== s.models[unit.step] || d.runUsd !== s.runUsd ? 'The model or the limit per run is another one than when you turned the pipeline on. Resume it to accept the new one.' : '');
    if (why) { stopAt(key, unit.step, why); return true; }
    starting = { key, unit: unit.key };
    const { [unit.key]: _, ...skipped } = s.skipped;
    save(key, { ...s, skipped, started: { ...s.started, [unit.key]: now().toISOString() } });
    try {
      await headless.start(t, { kind: unit.step, repo: unit.repo, url: d.url, about: d.about, agent: a.id, model: a.model, runUsd: d.runUsd, prompt: d.prompt }, sprint, { automatic: true });
    } catch (e) {
      const { [unit.key]: __, ...started } = load(key).started;
      save(key, { ...load(key), started });
      return refusal(e);
    } finally { starting = null; }
    log('run', key, `Pipeline started: ${d.about}`);
    return true;
  }

  async function look(key) {
    const s = load(key), found = s && ticketOf(key);
    if (!found || isDone(found.t)) { seen.delete(key); return; }
    const { t, sprint } = found, v = evaluated(key, s, await retryRead(() => factsOf(t, sprint)));
    seen.set(key, v);
    for (const unit of v.starts) {
      const going = headless.active();
      if (going.length >= 2 || going.some(r => r.automatic)) return;
      if (await begin(t, sprint, unit)) break;
    }
    if (v.starts.length && load(key)) seen.set(key, evaluated(key, load(key), await retryRead(() => factsOf(t, sprint))));
  }

  let checking = null, again = false;
  /** Looks at every pipeline, one look at a time; a call while one runs makes it look once more. Never throws. */
  function check() {
    if (checking) { again = true; return checking; }
    checking = (async () => {
      do {
        again = false;
        for (const key of enabled() ? keys() : []) await look(key).catch(e => console.warn(`[pipeline] ${key}: ${e.message}`));
      } while (again);
    })().finally(() => { checking = null; });
    return checking;
  }

  return { view, waiting, draft, turnOn, pause, check };
}
