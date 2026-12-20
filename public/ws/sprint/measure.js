import { esc, chip, btn, dialog, post, kn } from './core.js';

const fld = (label, control) => `<label class="k-field"><span>${label}</span>${control}</label>`;
const hint = html => `<p class="hint muted">${html}</p>`;
const row = (name, text) => `<div class="small"><b>${name}:</b> ${esc(text)}</div>`;
const signed = n => (n > 0 ? `+${n}` : String(n));
const goalOf = md => /^## goal[^\n]*\n+\s*(?:[-*]\s+)?([^\n#][^\n]*)/im.exec(md ?? '')?.[1].trim() ?? '';

const what = m => `${row('Task', m.task)}${row('Unit', m.unit)}${row('What counts', m.counts)}`;
const observed = (o, unit) => `${esc(String(o.value))} ${esc(unit)} on ${esc(o.at)}${o.note ? ` · ${esc(o.note)}` : ''}`;

/** The success measure in the aside of the plan tab; nothing when the feature is off. */
export function measureCard(m) {
  if (m === undefined) return '';
  const head = '<div class="k-card-head"><h2>Success measure</h2></div>';
  if (m === null) return `<section class="k-card">${head}<p class="muted small">No measure yet. Name what you will observe before the change, so it can be compared after it.</p>
    ${btn('Define a measure', { act: 'measure', sm: true })}</section>`;
  if (m.error) return `<section class="k-card">${head}<p class="small">${chip('unreadable', 'attn', 'warn')} ${esc(m.error)}</p></section>`;
  const base = m.baseline;
  return `<section class="k-card">${head}
    <div class="small">${esc(m.statement)}</div>${what(m)}
    ${row('Decision', m.decision)}${m.by ? row('Decide by', m.by) : ''}
    <div class="aside-q"><div class="small"><b>Baseline:</b> ${base ? observed(base, m.unit) : '<span class="muted">not taken yet</span>'}</div>
      ${m.followups.map(o => `<div class="small"><b>Follow-up:</b> ${observed(o, m.unit)} · ${chip(`${signed(o.change)} ${m.unit}${o.percent == null ? '' : ` (${signed(o.percent)} %)`}`, 'info')}</div>`).join('')}
      ${m.other.length ? `<details class="small"><summary>${m.other.length} not compared</summary>${hint('Taken for another task, unit or count, or before the current baseline.')}
        ${m.other.map(o => `<div>${o.kind === 'baseline' ? 'Baseline' : 'Follow-up'}: ${esc(String(o.value))} on ${esc(o.at)}${o.note ? ` · ${esc(o.note)}` : ''}</div>`).join('')}</details>` : ''}</div>
    <div class="k-row">${base ? btn('Record a follow-up', { act: 'measure-observe', sm: true, attrs: 'data-kind="followup"' }) : btn('Take the baseline', { act: 'measure-observe', sm: true, tone: 'primary', attrs: 'data-kind="baseline"' })}
      ${btn('Edit', { act: 'measure', sm: true })}</div></section>`;
}

const valueFields = (prefix, unit, required = false) => `<div class="dgrid two">${fld(`Value${unit ? ` in ${esc(unit)}` : ''}`, `<input name="${prefix}value" type="number" step="any" ${required ? 'required' : ''}>`)}
  ${fld('Measured on', `<input name="${prefix}at" type="date" value="${new Date().toLocaleDateString('sv-SE')}">`)}</div>
  ${fld('Note <span class="muted">(optional)</span>', `<input name="${prefix}note" maxlength="500" placeholder="e.g. the March export, measured by Alex">`)}`;
const observation = (f, prefix) => ({ value: f.get(`${prefix}value`), at: f.get(`${prefix}at`), note: f.get(`${prefix}note`) });

export function measureDialog(t) {
  const m = t.measure ?? {}, fixed = !!m.baseline;
  const form = dialog({
    title: `Success measure · ${t.key}`, confirm: 'Save the measure',
    body: `${fld('Success statement', `<input name="statement" required maxlength="500" value="${esc(m.statement ?? goalOf(t.md))}" placeholder="e.g. Cleaning a download takes less time">`)}
      ${fld('Task to observe', `<input name="task" required maxlength="500" value="${esc(m.task ?? '')}" placeholder="e.g. Clean one monthly download until it imports">`)}
      <div class="dgrid two">${fld('Unit', `<input name="unit" required maxlength="60" value="${esc(m.unit ?? '')}" placeholder="e.g. minutes">`)}
        ${fld('Decide by <span class="muted">(optional)</span>', `<input name="by" type="date" value="${esc(m.by ?? '')}">`)}</div>
      ${fld('What counts', `<input name="counts" required maxlength="500" value="${esc(m.counts ?? '')}" placeholder="e.g. From opening the file to a clean import; one person; the March download">`)}
      ${fld('Decision', `<input name="decision" required maxlength="500" value="${esc(m.decision ?? '')}" placeholder="e.g. Keep the new cleanup if it saves 10 minutes; otherwise look at the import again">`)}
      ${fixed ? `<div id="ms-new" hidden>${hint(`The baseline of ${esc(m.baseline.at)} fixed the task, unit and what counts. Measuring something else needs a new baseline now: what was measured before stays, marked as not compared.`)}
        ${valueFields('b-', '')}</div>` : `<details><summary class="small">Take the baseline now <span class="muted">(optional)</span></summary>${valueFields('b-', '')}</details>`}
      ${hint(`Writes <code>measures/${esc(t.key)}.json</code> in the workspace folder. Nothing is sent anywhere.`)}`,
    run: async f => {
      const fields = Object.fromEntries(['statement', 'task', 'unit', 'counts', 'decision', 'by'].map(k => [k, f.get(k)]));
      const baseline = String(f.get('b-value') ?? '').trim() && observation(f, 'b-');
      await post('/api/ticket/measure', { key: kn(t.key), ...fields, ...(baseline && { baseline }) });
      return baseline ? 'Measure saved with its baseline' : 'Measure saved';
    },
  });
  if (!fixed) return;
  const box = form.querySelector('#ms-new'), same = ['task', 'unit', 'counts'];
  const paint = () => {
    box.hidden = same.every(k => form.elements[k].value.replace(/\s+/g, ' ').trim().toLowerCase() === m[k].toLowerCase());
    box.querySelector('[name="b-value"]').required = !box.hidden;
  };
  form.addEventListener('input', paint);
  paint();
}

export function observeDialog(t, kind) {
  const m = t.measure, base = kind === 'baseline';
  dialog({
    title: `${base ? 'Baseline' : 'Follow-up'} · ${t.key}`, confirm: base ? 'Save the baseline' : 'Save the follow-up',
    body: `<div class="quote">${what(m)}</div>
      ${base ? hint('Measure it before the change ships. After the baseline, the task, unit and what counts stay fixed.')
        : hint(`Measure the same task in the same way as the baseline: ${esc(String(m.baseline.value))} ${esc(m.unit)} on ${esc(m.baseline.at)}.`)}
      ${valueFields('', m.unit, true)}
      ${hint(`Adds it to <code>measures/${esc(t.key)}.json</code> in the workspace folder. Nothing is sent anywhere.`)}`,
    run: async f => {
      await post('/api/ticket/measure/observe', { key: kn(t.key), kind, scope: m.scope, ...observation(f, '') });
      return base ? 'Baseline saved' : 'Follow-up saved';
    },
  });
}
