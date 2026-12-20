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
  parent.innerHTML = `<details class="k-card"><summary>Local recovery draft</summary>
    <p>Verify the prior version independently. Restoring a binary does not reverse a data migration.</p>
    <form>${fields.map(([key, label]) => '<label style="display:block">' + label + '<input required maxlength="600" name="' + key + '"></label>').join('')}
    <button type="submit" class="k-btn">Save local draft</button>
    <button type="button" class="k-btn" id="discard">Discard</button></form>
    <pre class="cmd"></pre><p role="status"></p></details>`;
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
