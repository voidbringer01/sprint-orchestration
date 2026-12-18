import { esc, confirm, empty, field, skeleton } from '../../ui/kit.js';

const hours = s => `${+(s / 3600).toFixed(2)} h`;
const time = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const rowHtml = (r, name) => `<div class="k-card" data-key="${esc(r.key)}" style="padding:12px">
  <label class="k-row" style="align-items:flex-start"><input type="checkbox" name="on" ${r.logged || r.error ? '' : 'checked'}>
    <span class="k-grow"><b class="mono">${esc(r.key)}</b> ${esc(r.title)}<span class="k-meta" style="display:block">${time(r.from)}–${time(r.to)}${r.logged ? ` · ${hours(r.logged)} already logged` : ''}</span></span></label>
  <div class="k-row" style="align-items:flex-start;margin-top:8px">
    <input class="k-input" style="width:90px" type="number" name="hours" step="0.25" min="0.25" max="24" required value="${r.seconds / 3600}" aria-label="Hours for ${esc(r.key)}">
    <textarea class="k-input" style="flex:1;min-width:0;padding:8px 10px" name="comment" rows="2" maxlength="2000" placeholder="Comment (optional)" aria-label="Comment for ${esc(r.key)}">${esc(r.summary)}</textarea></div>
  ${r.error ? `<p class="k-dialog-error" style="margin:8px 0 0">${esc(name)} did not say what is already logged: ${esc(r.error)}</p>` : ''}</div>`;

function leftOut({ small, offBoard }) {
  const list = [...small.map(r => `${r.key} (${r.logged ? 'already logged' : `${Math.round(r.seconds / 60)} min`})`),
    ...offBoard.map(r => `${r.key} (${hours(r.seconds)}, not on this board)`)];
  return list.length ? `<p class="k-meta">Not suggested: ${esc(list.join(', '))}</p>` : '';
}

/** Time per ticket for a day, from Claude sessions and commits, as rows to correct and post; opens at once and fills in when the server has answered. */
export function workLogDialog(ctx) {
  const now = new Date().toLocaleDateString('sv-SE');
  let draft = null, asked = 0;
  confirm({
    title: 'Log work', confirmLabel: 'Log work', body: `${field('Day', `<input type="date" name="day" value="${now}" max="${now}" required>`)}<div data-rows></div>`,
    run: async () => {
      if (!draft?.supported) { if (draft && !draft.configured) ctx.go('#/settings/services'); return true; }
      const rows = cards().filter(el => !el.dataset.saved && el.querySelector('[name=on]').checked);
      const saved = () => cards().filter(el => el.dataset.saved).length;
      if (!rows.length && !saved()) throw new Error('Tick at least one ticket.');
      day.disabled = true;
      // Cancel closes the dialog but cannot stop this loop; a new dialog replaces the form.
      const open = () => form.isConnected && form.closest('dialog').open;
      try { for (const el of rows) if (open()) await save(el); } finally { day.disabled = false; }
      return `Logged work on ${saved()} ticket${saved() > 1 ? 's' : ''} in ${draft.name}`;
    },
  });
  const form = document.querySelector('#k-dialog form'), box = form.querySelector('[data-rows]'), day = form.elements.day, submit = form.querySelector('[type=submit]');
  const cards = () => [...box.querySelectorAll('[data-key]')];

  async function save(el) {
    const r = draft.rows.find(x => x.key === el.dataset.key);
    try {
      await ctx.api('/api/tracker/worklog', { body: { sprint: draft.n, key: r.key, started: r.from, logged: r.logged,
        seconds: Math.round(Number(el.querySelector('[name=hours]').value) * 3600), comment: el.querySelector('[name=comment]').value } });
    } catch (e) {
      const saved = cards().filter(x => x.dataset.saved).length;
      throw new Error(`${r.key}: ${e.message}${saved ? ` (${saved} already logged; Log work sends the rest)` : ''}`);
    }
    el.dataset.saved = '1';
    for (const c of el.querySelectorAll('input, textarea')) c.disabled = true;
    el.querySelector('.k-meta').textContent += ' · logged';
  }

  function sync() {
    for (const el of cards()) if (!el.dataset.saved) for (const c of el.querySelectorAll('[name=hours], [name=comment]')) c.disabled = !el.querySelector('[name=on]').checked;
    const sum = cards().filter(el => el.querySelector('[name=on]').checked).reduce((a, el) => a + (Number(el.querySelector('[name=hours]').value) || 0), 0);
    const out = form.querySelector('[data-total]');
    if (out) out.textContent = `Total ${+sum.toFixed(2)} h`;
  }

  async function load() {
    const seq = ++asked;
    draft = null;
    submit.disabled = true;
    box.innerHTML = skeleton(3);
    let d;
    try { d = await ctx.api(`/api/tracker/worklog?day=${encodeURIComponent(day.value)}`); } catch (e) { d = { error: e.message }; }
    if (seq !== asked || !form.isConnected) return;
    draft = d.error ? null : d;
    submit.disabled = !!d.error || (d.supported && !d.rows.length);
    submit.textContent = d.error || d.supported ? 'Log work' : d.configured ? 'Close' : 'Open Settings';
    box.innerHTML = d.error ? `<p class="k-dialog-error" role="alert">${esc(d.error)}</p>`
      : !d.configured ? empty('The issue tracker is not set up', 'HQ logs work in your issue tracker: Settings > Services > Issue tracker.')
      : !d.supported ? empty(`${d.name} cannot log work from HQ`)
      : `${d.rows.length ? `<div style="display:grid;gap:10px">${d.rows.map(r => rowHtml(r, d.name)).join('')}</div><p data-total style="text-align:right;margin:10px 0 0"></p>`
        : empty('Nothing to log', d.small.length ? 'What you did that day on the board is already logged or too short.' : 'No session or commit of yours that day belongs to a ticket on the board.')}
        ${leftOut(d)}<p class="k-meta">Counts Claude transcripts, Codex hook activity and your commits. Please add meetings and reviews yourself. Entries are posted as you; everyone who can see the ticket can read the comment, and ${esc(d.name)} may lower the remaining estimate and email watchers.</p>`;
    sync();
  }

  day.onchange = () => { if (day.value) load(); };
  form.addEventListener('input', sync);
  load();
}
