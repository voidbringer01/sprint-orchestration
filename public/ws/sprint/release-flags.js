import { esc, get, post, kn } from './core.js';

export async function mountFlags(parent, ticket) {
  const box = document.createElement('details');
  box.className = 'k-card k-form';
  box.innerHTML = '<summary>Feature flags to remove</summary><p>A temporary feature flag should not stay in the code forever. Each flag here has an owner, a date to check it again and the condition for removing it. HQ reminds you on Today when the date comes.</p><p class="muted small">Saved in the release notes of the ticket. HQ never changes a flag in your application.</p><div></div><p role="status"></p>';
  parent.append(box);
  const list = box.querySelector('div'), status = box.querySelector('[role=status]');
  function editor(row) {
    const form = document.createElement('form');
    form.innerHTML = `<h4>${row ? esc(row.key + ' · Sprint ' + row.sprint + ' · ' + row.name + (row.due ? ' · Check due' : '')) : 'Add a flag'}</h4>
      <div class="dgrid two">
      <label class="k-field">Flag name<input name="flag" required maxlength="80" pattern="[a-zA-Z0-9_.\\-]+" value="${esc(row?.name ?? '')}" ${row ? 'readonly' : ''}></label>
      <label class="k-field">Owner<input name="owner" required maxlength="80" value="${esc(row?.owner ?? '')}"></label>
      <label class="k-field">Check again on<input name="review" type="date" required value="${esc(row?.review ?? '')}"></label>
      <label class="k-field">Can be removed when<input name="condition" required maxlength="300" value="${esc(row?.condition ?? '')}" placeholder="All tenants have migrated"></label></div>
      <button class="k-btn" type="submit">${row ? 'Save changes' : 'Add flag'}</button>
      ${row ? '<button class="k-btn" type="button">Mark as removed</button>' : ''}`;
    const submit = async removed => {
      const f = new FormData(form);
      const entry = removed ? row : { name: f.get('flag').trim(), owner: f.get('owner').trim(), condition: f.get('condition').trim(), review: f.get('review') };
      const key = row?.key ?? ticket.key;
      if (!removed && !window.confirm('Add this flag entry to the release notes of ' + key + '?\n' + entry.name + ' · ' + entry.owner + ' · ' + entry.review + '\n' + entry.condition)) return;
      if (removed && !window.confirm('Is ' + row.name + ' already removed from your application? HQ only notes it in the release notes of ' + key + '.')) return;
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
      if (!list.childElementCount) list.textContent = ticket ? 'Create the release notes first: flags are saved in them.' : 'No flags to remove.';
      if (!ticket && totals.length) {
        const history = document.createElement('p');
        history.textContent = totals.map(x => 'Sprint ' + x.sprint + ' · ' + x.renewals + ' postponed · ' + x.removed + ' removed').join(' / ');
        list.append(history);
      }
      box.querySelector('summary').textContent = 'Feature flags to remove · ' + rows.filter(r => r.due).length + ' due';
      if (unreadable.length) status.textContent = 'Partial results. Cannot read ' + unreadable.join(', ');
      if (!ticket && (unreadable.length || rows.some(r => r.due))) box.open = true;
    } catch (e) { status.textContent = e.message; }
  }
  await refresh();
}
