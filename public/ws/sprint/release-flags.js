import { esc, get, post, kn } from './core.js';

export async function mountFlags(parent, ticket) {
  const box = document.createElement('details');
  box.className = 'k-card k-form';
  box.innerHTML = '<summary>Temporary flag reviews</summary><p>Records decisions in release notes. Only a person can remove a flag in the application.</p><div></div><p role="status"></p>';
  parent.append(box);
  const list = box.querySelector('div'), status = box.querySelector('[role=status]');
  function editor(row) {
    const form = document.createElement('form');
    form.innerHTML = `<h4>${row ? esc(row.key + ' · Sprint ' + row.sprint + ' · ' + row.name + (row.due ? ' · Review due' : '')) : 'Register a flag'}</h4>
      <div class="dgrid two">
      <label class="k-field">Flag name<input name="flag" required maxlength="80" pattern="[a-zA-Z0-9_.\\-]+" value="${esc(row?.name ?? '')}" ${row ? 'readonly' : ''}></label>
      <label class="k-field">Owner<input name="owner" required maxlength="80" value="${esc(row?.owner ?? '')}"></label>
      <label class="k-field">Review date<input name="review" type="date" required value="${esc(row?.review ?? '')}"></label>
      <label class="k-field">Remove when<input name="condition" required maxlength="300" value="${esc(row?.condition ?? '')}" placeholder="All tenants have migrated"></label></div>
      <button class="k-btn" type="submit">${row ? 'Update review' : 'Add to release notes'}</button>
      ${row ? '<button class="k-btn" type="button">Record completed removal</button>' : ''}`;
    const submit = async removed => {
      const f = new FormData(form);
      const entry = removed ? row : { name: f.get('flag').trim(), owner: f.get('owner').trim(), condition: f.get('condition').trim(), review: f.get('review') };
      const key = row?.key ?? ticket.key;
      if (!removed && !window.confirm('Append this review to ' + key + ' release notes?\n' + entry.name + ' · ' + entry.owner + ' · ' + entry.review + '\n' + entry.condition)) return;
      if (removed && !window.confirm('Confirm that ' + row.name + ' has already been removed from ' + key + '. This only records the decision.')) return;
      try {
        await post('/api/release/flag', { ...entry, key: kn(key), ...(row && { sprint: row.sprint, expected: row }), revision: row?.revision ?? 0, state: removed ? 'removed' : 'pending' });
        status.textContent = 'Recorded in ' + key + ' release notes.';
        await refresh();
      } catch (e) { status.textContent = e.message; }
    };
    form.onsubmit = e => { e.preventDefault(); submit(false); };
    if (row) form.querySelector('[type=button]').onclick = () => submit(true);
    list.append(form);
  }
  async function refresh() {
    try {
      const { flags, totals, unreadable = [] } = await get('/api/release/flags');
      const rows = flags.filter(f => !ticket || f.key === ticket.key);
      list.replaceChildren();
      for (const row of rows) editor(row);
      if (ticket?.release) editor();
      if (!list.childElementCount) list.textContent = ticket ? 'Create release notes first.' : 'No pending flag reviews.';
      if (!ticket && totals.length) {
        const history = document.createElement('p');
        history.textContent = totals.map(x => 'Release sprint ' + x.sprint + ' · ' + x.renewals + ' renewals · ' + x.removed + ' removed').join(' / ');
        list.append(history);
      }
      box.querySelector('summary').textContent = 'Temporary flag reviews · ' + rows.filter(r => r.due).length + ' due';
      if (unreadable.length) status.textContent = 'Partial results. Cannot read ' + unreadable.join(', ');
      if (!ticket && (unreadable.length || rows.some(r => r.due))) box.open = true;
    } catch (e) { status.textContent = e.message; }
  }
  await refresh();
}
