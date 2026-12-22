import { mountIncidents } from './incidents.js';
import { mountFlags } from './release-flags.js';
import { isOn } from '../../shell/features.js';
import { state } from './core.js';

const fields = [
  ['owner', 'Recovery owner'],
  ['previous', 'Previous verified version'],
  ['reverse', 'How to restore it'],
  ['irreversible', 'Irreversible migrations and data to preserve (write none if checked)'],
  ['verify', 'Concrete check after reversal and expected result'],
];

export function recovery(values) {
  if (fields.some(([key]) => !values[key]?.trim())) throw new Error('Complete the recovery checklist first.');
  return fields.map(([key, label]) => label + ' — ' + values[key].trim()).join('\n');
}

export function mountRelease(root, ticket) {
  const parent = root.querySelector('#release-plan');
  parent.innerHTML = `<details class="k-card k-form"><summary>Local recovery draft</summary>
    <p>Verify the prior version independently. Restoring a binary does not reverse a data migration.</p>
    <form>${fields.map(([key, label]) => '<label class="k-field">' + label + '<input required maxlength="600" name="' + key + '"></label>').join('')}
    <button type="submit" class="k-btn">Save local draft</button>
    <button type="button" class="k-btn" id="discard">Discard</button></form>
    <pre class="cmd"></pre><p role="status"></p></details>`;
  parent.insertAdjacentHTML('beforeend', `<details class="k-card k-form"><summary>Preview rollout order</summary>
    <p>One job per line. After a colon list prerequisite jobs separated by commas. Check each pause against the compatibility grid and recovery draft.</p>
    <label class="k-field">Jobs<textarea rows="4" maxlength="2000" placeholder="UI: API&#10;API"></textarea></label>
    <button type="button" class="k-btn" id="order">Preview only</button><output style="white-space:pre-wrap;display:block"></output></details>`);
  parent.querySelector('#order').onclick = () => {
    const output = parent.querySelector('output');
    try { output.textContent = rollout(parent.querySelector('textarea').value).join('\n'); } catch (e) { output.textContent = e.message; }
  };
  mountIncidents(parent, ticket);
  if (isOn(state.ctx.settings, 'flagreviews')) mountFlags(parent, ticket);
  const form = parent.querySelector('form'), preview = parent.querySelector('pre'), message = parent.querySelector('[role=status]');
  const key = 'hq.recovery.' + ticket.key;
  try {
    const prior = JSON.parse(localStorage.getItem(key));
    if (prior) {
      for (const [name] of fields) form.elements[name].value = prior[name];
      preview.textContent = recovery(prior);
    }
  } catch { message.textContent = 'Local draft unavailable.'; }
  form.onsubmit = e => {
    e.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(form));
      const text = recovery(values);
      localStorage.setItem(key, JSON.stringify(values));
      preview.textContent = text;
      message.textContent = 'Saved in this browser. Copy the reviewed text into the release file.';
    } catch (err) { message.textContent = err.message; }
  };
  form.querySelector('#discard').onclick = () => {
    localStorage.removeItem(key);
    form.reset();
    preview.textContent = message.textContent = '';
  };
}

export function rollout(text) {
  const pending = new Map(), done = [], rows = [];
  for (const line of text.split('\n').map(s => s.trim()).filter(Boolean)) {
    const [job, deps = '', extra] = line.split(':').map(s => s.trim());
    if (!job || pending.has(job) || extra !== undefined) throw new Error('Use one unique job per line.');
    pending.set(job, deps.split(',').map(d => d.trim()).filter(Boolean));
  }
  while (pending.size) {
    const ready = Array.from(pending).find(([, deps]) => deps.every(d => done.includes(d)));
    if (!ready) throw new Error('Cycle or missing prerequisite for ' + Array.from(pending.keys()).join(', '));
    done.push(ready[0]);
    pending.delete(ready[0]);
    rows.push(done.length + '. ' + ready[0] + ' → updated ' + done.join(', ') + ' · still old ' + (Array.from(pending.keys()).join(', ') || 'none'));
  }
  return rows;
}
