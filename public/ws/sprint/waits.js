import { esc, chip, btn, dialog, post, kn } from './core.js';

const WAIT_FOR = ['customer', 'decision', 'CI', 'review', 'other'];
const PHASES = { working: 'Working', pickup: 'Waiting for review', review: 'In review' };
const fld = (label, control) => `<label class="k-field"><span>${label}</span>${control}</label>`;
const hint = html => `<p class="hint muted">${html}</p>`;
const day = iso => new Date(iso).toLocaleDateString('sv-SE');
const today = () => new Date().toLocaleDateString('sv-SE');
const NO_NAMES = 'Say what it waits for, not who: no one is named with a wait.';
const LOCAL = 'Adds one line to the event log in the workspace folder (<code>events/</code>). Nothing is sent to the tracker.';

/** Where a ticket's time went, waits by reason and the open wait, in the aside of the plan tab; nothing when the feature is off. */
export function waitCard(w) {
  if (w === undefined) return '';
  const open = w.marked.find(x => !x.to), p = w.phases;
  const split = p && [...Object.entries(PHASES).filter(([k]) => p[k] != null).map(([k, label]) => [label, p[k]]),
    ...p.waits.map(x => [x.reason, x.days]), ['Unknown', p.unknown]];
  return `<section class="k-card"><div class="k-card-head"><h2>Waiting</h2>${open ? chip('waiting', 'attn') : ''}</div>
    ${w.marked.map(x => `<div class="aside-q"><div class="small"><b>${esc(x.reason)}</b></div>
      <div class="small muted">${esc(day(x.from))} → ${x.to ? esc(day(x.to)) : 'still waiting'} · ${x.days} d</div></div>`).join('') || '<p class="muted small">No wait marked.</p>'}
    ${split ? `<div class="small">${split.map(([label, d]) => `${esc(label)} <b>${d} d</b>`).join(' · ')}</div>
      ${hint('Workdays since HQ saw the ticket start. Unknown is time it was blocked with no reason marked.')}` : ''}
    ${open ? btn('The wait ended', { act: 'wait-end', sm: true, tone: 'primary' }) : btn('Mark waiting', { act: 'wait', sm: true })}</section>`;
}

export function waitDialog(t) {
  dialog({
    title: `Mark waiting · ${t.key}`, confirm: 'Mark waiting',
    body: `<div class="dgrid two">${fld('Waiting for', `<select name="for" required>${WAIT_FOR.map(f => `<option value="${f}">${f}</option>`).join('')}</select>`)}
        ${fld('Since', `<input name="since" type="date" max="${today()}" value="${today()}">`)}</div>
      ${fld('What is missing <span class="muted">(optional)</span>', '<input name="note" maxlength="200" placeholder="e.g. missing sample file">')}
      ${hint(`${NO_NAMES} Since today means from now on.`)}${hint(LOCAL)}`,
    run: async f => {
      await post('/api/ticket/wait', { key: kn(t.key), for: f.get('for'), note: f.get('note'), since: f.get('since') });
      return 'Wait marked';
    },
  });
}

export function waitEndDialog(t) {
  const open = t.waits.marked.find(x => !x.to);
  dialog({
    title: `The wait ended · ${t.key}`, confirm: 'End the wait',
    body: `<p><b>${esc(open.reason)}</b> <span class="muted small">since ${esc(day(open.from))}</span></p>
      ${fld('Ended on', `<input name="until" type="date" min="${esc(day(open.from))}" max="${today()}" value="${today()}">`)}
      ${hint('Today means now.')}${hint(LOCAL)}`,
    run: async f => {
      await post('/api/ticket/wait/end', { key: kn(t.key), until: f.get('until') });
      return 'Wait ended';
    },
  });
}
