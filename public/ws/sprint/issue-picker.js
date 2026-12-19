import { esc, get, post, state, STALE } from './core.js';

function issueCreator(picker, s, submit, mode, onCreated) {
  const types = s.issueTypes?.filter(t => !t.subtask);
  if (!types?.length) return;
  picker.insertAdjacentHTML('afterbegin', `
    <details data-create>
      <summary>Create an issue in ${esc(s.issueRepo)}</summary>
      <label class="k-field"><span>Type</span><select>${types.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>
      <label class="k-field"><span>Title</span><input data-title></label>
      <label class="k-field"><span>Body (Markdown, optional)</span><textarea rows="4"></textarea></label>
      <button type="button" class="k-btn">Create on GitHub</button>
      <p class="attn-text" role="alert"></p>
    </details>`);
  const box = picker.querySelector('[data-create]'), button = box.querySelector('button');
  const title = box.querySelector('[data-title]'), error = box.querySelector('[role=alert]');
  title.onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
  button.onclick = async () => {
    if (!title.value.trim()) { error.textContent = 'Enter an issue title.'; title.focus(); return; }
    error.textContent = '';
    button.disabled = submit.disabled = mode.disabled = true;
    try {
      const issue = await post('/api/tracker/issues', { repository: s.issueRepo, type: box.querySelector('select').value,
        summary: title.value, description: box.querySelector('textarea').value });
      // Replace the remote action permanently. Submit and retries only import the selection.
      box.outerHTML = `<p role="status">Created <a href="${esc(issue.url)}" target="_blank" rel="noopener">${esc(s.issueRepo)}#${issue.number}</a>.
        ${issue.blocked ? 'This key already links to another issue.' : 'Choose Import selected issues to add it locally.'}</p>`;
      onCreated(issue);
    } catch (e) {
      if (e !== STALE) error.textContent = e.message;
    } finally {
      button.disabled = submit.disabled = mode.disabled = false;
    }
  };
}

// Keep the existing prompt workflow available alongside direct local imports.
export function issuePicker(form, s, newSprint = false) {
  if (!s.issueRepo) return null;
  const prompt = form.querySelector('[data-prompt]');
  const submit = form.querySelector('[type=submit]');
  const importLabel = 'Import selected issues';
  let original;
  prompt.insertAdjacentHTML('beforebegin', `
    <label class="k-field"><span>Ticket source</span><select data-mode>
      <option value="github">GitHub · ${esc(s.issueRepo)}</option>
      <option value="prompt">Plan with an agent</option>
    </select></label>
    <section data-picker>
      <div class="drow">
        <label class="k-field" style="flex:1"><span>Issue number or URL</span><input data-ref placeholder="#42, 42 or GitHub issue URL"></label>
        <button class="k-btn" type="button" data-find>Find</button>
        <button class="k-btn" type="button" data-all>All open</button>
      </div>
      <label><input type="checkbox" data-mine> Assigned to me</label>
      <div data-results style="max-height:32vh;overflow:auto;margin:10px 0" aria-live="polite"></div>
      <p class="hint" data-selection></p>
      <label data-confirm hidden><input type="checkbox"> Link the existing local tickets listed above to these GitHub issues</label>
      <p class="hint muted">Saves local board rows and starter plans. Existing plans and dates are preserved.</p>
    </section>`);
  const mode = form.querySelector('[data-mode]'), picker = form.querySelector('[data-picker]');
  const ref = picker.querySelector('[data-ref]'), mine = picker.querySelector('[data-mine]');
  const results = picker.querySelector('[data-results]'), summary = picker.querySelector('[data-selection]');
  const confirm = picker.querySelector('[data-confirm]');
  const selected = new Map();
  let request = 0;
  function update() {
    const items = [...selected.values()];
    summary.textContent = items.length ? 'Selected · ' + items.map(i => i.collision ? i.key + ' (existing)' : i.key).join(', ') : 'Choose one or more issues.';
    confirm.hidden = !items.some(i => i.collision);
    confirm.querySelector('input').checked = false;
  }
  async function load(lookup = '') {
    const id = ++request;
    results.textContent = 'Loading issues…';
    try {
      const data = await get('/api/tracker/issues?' + new URLSearchParams({ lookup, mine: mine.checked ? '1' : '0' }));
      if (request !== id) return;
      if (data.repository !== s.issueRepo) throw new Error('Repository changed. Reopen this dialog.');
      results.innerHTML = data.issues.map(i => `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
        <label><input type="checkbox" value="${i.number}" ${selected.has(i.number) ? 'checked' : ''} ${i.blocked ? 'disabled' : ''}>
          <strong>#${i.number}</strong> ${esc(i.title)}</label>
        <a href="${esc(i.url)}" target="_blank" rel="noopener">Open</a>
        <div class="muted small">${esc(i.assignees.map(a => '@' + a).join(', ') || 'Unassigned')} · ${esc(i.labels.join(', ') || 'No labels')}</div>
        ${i.blocked ? `<div class="attn-text">${esc(i.key)} already links to ${esc(i.linked)}</div>`
          : i.collision ? `<div class="attn-text">Existing ticket ${esc(i.key)} requires confirmation.</div>`
          : i.linked ? `<div class="muted small">Linked to ${esc(i.key)}</div>` : ''}
      </div>`).join('') || 'No matching issues.';
      results.onchange = e => {
        const number = Number(e.target.value);
        if (e.target.checked) selected.set(number, data.issues.find(i => i.number === number));
        else selected.delete(number);
        update();
      };
    } catch (e) { if (id === request && e !== STALE) results.textContent = e.message; }
  }
  function toggle() {
    const direct = mode.value === 'github';
    prompt.disabled = prompt.hidden = direct;
    picker.hidden = !direct;
    if (direct && submit.textContent !== importLabel) original = submit.textContent;
    submit.textContent = direct ? importLabel : original;
  }
  mode.onchange = toggle;
  issueCreator(picker, s, submit, mode, issue => {
    if (!issue.blocked) selected.set(issue.number, issue);
    update();
    mine.checked = false;
    ref.value = '#' + issue.number;
    load(ref.value);
  });
  picker.querySelector('[data-find]').onclick = () => load(ref.value.trim());
  ref.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); load(ref.value.trim()); } };
  mine.onchange = () => { ref.value = ''; load(); };
  picker.querySelector('[data-all]').onclick = () => { ref.value = ''; mine.checked = false; load(); };
  toggle();
  update();
  load();
  return async f => {
    if (mode.value !== 'github') return null;
    if (!selected.size) throw new Error('Choose at least one issue.');
    if (!confirm.hidden && !confirm.querySelector('input').checked) throw new Error('Confirm the existing ticket links first.');
    const payload = { repository: s.issueRepo, issues: [...selected.keys()],
      link: [...selected.values()].flatMap(i => i.collision ? [i.number] : []) };
    if (newSprint) Object.assign(payload, { num: Number(f.get('num')), start: f.get('start'), end: f.get('end') });
    else payload.sprint = s.n;
    const r = await post(newSprint ? '/api/newsprint' : '/api/addticket', payload);
    state.n = r.n;
    return r.added || r.linked ? `Tickets added · ${r.added} · New links · ${r.linked}` : 'Already on this board.';
  };
}
