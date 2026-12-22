import { protectDraft } from './protect-draft.js';

const steps = new Map([
  ['plan', 'Agree the scope of {change} and record the decision.'],
  ['implement', 'Request fresh approval before changing {repository}.'],
  ['review', 'Review the diff against {decision}.'],
  ['testplan', 'Verify {acceptance case} and record the result.'],
  ['pr', 'Request fresh approval before publishing {change}.'],
  ['feedback', 'Check CI and review feedback. If a check fails, review the repair and rerun it.'],
  ['release', 'Review release information for {audience}.'],
]);

export function playbook(a, b) {
  if (!a.done || !b.done || a.key === b.key) throw Error('Choose two different completed tickets.');
  const done = t => new Set((t.workflow?.steps ?? []).filter(s => s.state === 'done').map(s => s.id));
  const left = done(a), right = done(b);
  const lines = [...steps].flatMap(([id, line]) => left.has(id) && right.has(id) ? [line] : []);
  if (!lines.length) throw Error('No shared completed steps.');
  return lines.map(line => '- [ ] ' + line).join('\n');
}

export function mountPlaybook(el, get) {
  const host = document.createElement('section');
  host.className = 'k-card k-form';
  host.innerHTML = '<h2>Reusable checklist</h2><p>Compare two similar completed deliveries. Only shared standard steps are included.</p>' +
    '<label class="k-field">First ticket number<input></label><label class="k-field">Second ticket number<input></label>' +
    '<button type="button" class="k-btn">Compare</button><pre></pre><button type="button" class="k-btn" disabled>Copy reviewed checklist</button>';
  protectDraft(host);
  const [compare, copy] = host.querySelectorAll('button');
  const output = host.querySelector('pre');
  host.oninput = () => { copy.disabled = true; output.textContent = ''; };
  compare.onclick = async () => {
    const keys = [...host.querySelectorAll('input')].map(i => i.value.trim());
    copy.disabled = true;
    compare.disabled = true;
    try {
      if (keys.some(k => !/^L?\d+$/.test(k))) throw Error('Enter two ticket numbers.');
      const tickets = await Promise.all(keys.map(k => get('/api/playbook/ticket?key=' + k, { anySprint: true })));
      if ([...host.querySelectorAll('input')].some((i, n) => i.value.trim() !== keys[n])) return;
      output.textContent = playbook(...tickets);
      copy.disabled = false;
    } catch (e) { output.textContent = e.message; }
    finally { compare.disabled = false; }
  };
  copy.onclick = async () => {
    if (window.confirm('Copy this checklist without carrying over approvals?')) await navigator.clipboard.writeText(output.textContent);
  };
  el.querySelector('.t-below').append(host);
}
