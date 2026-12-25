import { agentPicker } from '../../../ui/agents.js';
import { esc, get, post, dialog, kn } from '../core.js';
import { fld, hint, fail } from './shared.js';
import { sessionDialog } from './session.js';
import { runDialog, runResultDialog } from './runs.js';

/** Opens what a pipeline step waits for: its session, its background run, or an answer to read (`run`, else the first). */
export async function pipelineStepDialog(t, id, run) {
  const { ask } = t.pipeline.steps.find(x => x.id === id);
  if (ask.session) return sessionDialog(t, ask.session);
  if (ask.kind) return runDialog(t, ask);
  try { runResultDialog((await get(`/api/runs?key=${kn(t.key)}`)).runs.find(r => r.id === (run || ask.runs[0].id))); } catch (e) { fail(e); }
}

const MODE_LABEL = { off: 'Off', ask: 'Ask me', auto: 'Automatic' };
const MODE_SUMMARY = { auto: 'HQ does', ask: 'HQ asks you first', off: 'Stays with you' };
/** Turns the pipeline of a ticket on, changes it, or lets a paused or stopped one go on: this dialog is the consent for every run it starts later. */
export async function pipelineDialog(t) {
  const key = kn(t.key), usd = n => `$${n.toFixed(2)}`;
  let p;
  try { p = await get(`/api/pipeline?key=${key}`); } catch (e) { return fail(e); }
  if (!p.configured) return fail(new Error('Turn on an agent, background runs and the ticket pipeline in Settings → Agents.'));
  const targets = t.repos.filter(r => r.state.worktree && r.state.branch).map(r => ({ name: r.name, folder: r.state.worktree, branch: r.state.branch }));
  const action = { none: 'Turn on', on: 'Save' }[p.state] ?? 'Resume';
  const target = p.writeTarget ?? (targets.length === 1 ? targets[0] : null);
  const picker = agentPicker(p), stopped = t.pipeline?.steps.find(x => x.state === 'stopped' && x.why);
  if (p.state === 'none') {
    for (const step of p.steps) {
      if (step.write && p.modes[step.id] === 'auto' && (!targets.length || picker.agent.id !== 'claude' || !picker.agent.ready || !p.stepUsd[step.id]))
        p.modes[step.id] = 'off';
    }
  }
  const form = dialog({
    title: `Automate steps · ${t.key}`, confirm: action,
    body: `${p.state === 'stopped' && stopped ? `<p class="hint attn-text">Stopped at ${esc(stopped.label)}: ${esc(stopped.why)}</p>` : ''}
      <div id="pl-summary"></div>
      <div id="pl-write" hidden>
        ${fld('Worktree for automatic edits', `<select name="writeTarget" required disabled><option value="">Choose a ticket worktree</option>${targets.map((r, i) =>
          `<option value="${i}" ${r.folder === target?.folder && r.branch === target.branch ? 'selected' : ''}>${esc(r.name)} · ${esc(r.branch)} · ${esc(r.folder)}</option>`).join('')}</select>`)}
        ${hint(targets.length ? 'Implementation follows the approved plan. Repairs use new successful triage or PR suggestion runs on the same revision. Review changes and commit them yourself.' : 'Create a ticket worktree in Repos first.')}

      </div>
      <details ${p.state === 'on' ? 'open' : ''}><summary>Change steps, agent or see the commands</summary>
        <div class="dgrid two">${p.steps.map(s => fld(esc(s.label), `<select name="${s.id}">${s.modes.map(m => `<option value="${m}" ${m === p.modes[s.id] ? 'selected' : ''}>${s.id === 'implement' && m === 'off' ? 'You start it' : MODE_LABEL[m]}</option>`).join('')}</select>`)).join('')}</div>
        ${picker.html}
        <div id="pl-runs"></div>
        ${hint(`${usd(Math.max(0, p.ticketLimit - p.spentTicket))} left for ${esc(t.key)} · ${usd(Math.max(0, p.dayUsd - p.spentToday))} left today. How it works, and the steps a ticket starts with: Settings → Agents → Ticket pipeline. Saved in <code>pipelines/${esc(t.key)}.json</code> in the HQ folder.`)}
      </details>`,
    run: async f => {
      const { agent } = picker;
      await post('/api/pipeline', { key, confirmWrites: f.has('writeTarget'), writeTarget: targets[f.get('writeTarget')], agent: agent.id, runUsd: p.runUsd, stepUsd: p.stepUsd, modes: Object.fromEntries(p.steps.map(s => [s.id, f.get(s.id)])),
        models: Object.fromEntries(Object.entries(agent.runs).map(([kind, r]) => [kind, r.model])) });
      return `HQ starts the next steps of ${t.key}`;
    },
  });
  const paint = () => {
    const a = picker.agent, auto = p.steps.filter(s => s.run && form.elements[s.id].value === 'auto');
    const writes = auto.some(s => s.write);
    form.querySelector('#pl-write').hidden = form.elements.writeTarget.disabled = !writes;
    form.querySelector('[type=submit]').textContent = writes ? action + ' with automatic edits' : action;
    form.querySelector('[type=submit]').disabled = writes && (a.id !== 'claude' || !targets.length || !a.ready);
    const blocked = auto.length && !a.ready ? a.message : auto.map(s => a.runs[s.id].blocked).find(Boolean);
    const inMode = m => p.steps.filter(s => form.elements[s.id].value === m).map(s => esc(s.label)).join(', ');
    form.querySelector('#pl-summary').innerHTML = `${Object.entries(MODE_SUMMARY).map(([m, label]) => (inMode(m) ? `<p><b>${label}:</b> ${inMode(m)}</p>` : '')).join('')}
      ${auto.length ? hint(`${writes ? 'Claude Code can edit files. Changes stay uncommitted.' : 'Automatic runs only read files.'} Per run · ${auto.map(s => esc(s.label) + ' ' + usd(p.stepUsd[s.id])).join(' · ')}.`) : ''}
      ${blocked ? `<p class="hint attn-text">Would stop at once: ${esc(blocked)}</p>` : ''}`;
    form.querySelector('#pl-runs').innerHTML = auto.length ? `${hint('Starts by itself, in the worktree of the repo, with the prompt as input:')}
      <pre class="cmd mono" style="word-break:normal">${[...Map.groupBy(auto, s => a.runs[s.id].command || 'not available')].map(([command, steps]) => `${esc(steps.map(s => s.label).join(', '))}\n  ${esc(command)}`).join('\n')}</pre>
      ${hint(`Model · ${auto.map(s => `${esc(s.label)}: ${esc(a.runs[s.id].model || 'CLI default')}`).join(' · ')}. ${a.stopsAtLimit ? `Read limit · ${p.minutes} minutes${writes ? ' · Write limit · ' + p.writeMinutes + ' minutes' : ''}. Dollar limits also apply.` : `Each stops after ${p.minutes} minutes. ${esc(a.name)} reports no cost, so the whole run limit counts.`}`)}` : '';
  };
  picker.bind(form, paint);
  form.addEventListener('change', paint);
}

export function pipelinePauseDialog(t) {
  dialog({
    title: `Pause automated steps · ${t.key}`, confirm: 'Pause',
    body: `<p>HQ starts and asks nothing more for ${esc(t.key)} until you resume it.</p>${hint('A run that is going goes on; stop it in the Sessions tab.')}`,
    run: async () => { await post('/api/pipeline/pause', { key: kn(t.key) }); return 'Automated steps paused'; },
  });
}
