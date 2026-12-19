import { esc } from './kit.js';

export const agentRadios = (agents, picked) => agents.length > 1
  ? agents.map(a => `<label class="k-btn"><input type="radio" name="agent" value="${a.id}" ${a === picked ? 'checked' : ''}> ${esc(a.name)}</label>`).join('')
  : `${esc(agents[0]?.name ?? 'None enabled')} · <span class="muted">Manage agents in Settings → Agents</span>`;

/** The agent choice of a dialog that starts one: put `html` in its body, then bind() the form. onPick runs at once and on every change. */
export function agentPicker({ agents: all, preferred }) {
  const agents = all.filter(a => a.enabled);
  const picker = {
    agent: agents.find(a => a.id === preferred) ?? agents[0] ?? null,
    bind(form, onPick = () => {}) {
      const paint = () => {
        form.querySelector('[data-agent-status]').textContent = picker.agent?.message ?? 'Turn on an agent in Settings → Agents.';
        onPick(picker.agent);
      };
      form.querySelectorAll('[name=agent]').forEach(r => { r.onchange = () => { picker.agent = agents.find(a => a.id === r.value); paint(); }; });
      paint();
    },
  };
  picker.html = `<div class="drow" role="radiogroup" aria-label="Agent"><b>Agent</b> ${agentRadios(agents, picker.agent)}</div>
    <p class="hint" data-agent-status role="status"></p>`;
  return picker;
}
