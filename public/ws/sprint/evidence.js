import { esc, get, post, STALE, toast } from './core.js';
import { button, confirm, field } from '../../ui/kit.js';

export function verdict(entry, expected, observed) {
  if (!entry || entry.freshness !== 'current' || !entry.source || !expected.trim() || !observed.trim()) return 'unknown';
  if (expected.trim() !== observed.trim()) return 'unmet';
  return entry.state === 'passed' ? 'met' : 'unknown';
}

function link(key, data, runs, criterion) {
  return confirm({
    title: 'Link a test result · ' + key, confirmLabel: 'Save link',
    body: field('Criterion', `<textarea required maxlength="400" name="criterion">${esc(criterion)}</textarea>`) +
      field('Exact test name from the TAP report', '<input required maxlength="400" name="test" list="case-names"><datalist id="case-names">' +
        [...new Set(runs.flatMap(r => (r.cases ?? []).map(c => c.name)))].map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>') +
      field('File and line or test artifact', '<input required maxlength="400" name="source">') +
      field('Current local result', '<select name="run">' + runs.map(r =>
        `<option value="${esc(r.id)}">${esc(r.repo)} · ${esc(r.task)} · ${esc(r.state)} · ${esc(r.head.slice(0, 9))} · ${esc(new Date(r.started).toLocaleString())}</option>`).join('') + '</select>') +
      '<p>Stored locally. The same criterion and test replace their previous link.</p>',
    run: form => post('/api/evidence', { key, revision: data.revision, ...Object.fromEntries(form) }),
  });
}

export async function mountEvidence(root, key) {
  try {
    const { evidence } = await get('/api/evidence?key=' + encodeURIComponent(key));
    if (!root.isConnected || !evidence) return;
    const runs = evidence.receipts.filter(r => r.freshness === 'current');
    root.innerHTML = `<section class="k-card"><strong>Acceptance evidence</strong>
      <p class="k-meta">A suite result alone cannot verify an individual assertion.</p>
      <p>HQ reads the named assertion from the saved TAP report. A recorded violation overrides a pass. Unchecked exclusions and missing, ambiguous or stale evidence stay unknown. Check that the test covers the promise.</p>
      ${evidence.criteria.map((criterion, n) => {
        const links = evidence.entries.filter(e => e.criterion === criterion);
        return `<div><strong>${esc(criterion)}</strong> ${runs.length ? `<button class="k-btn sm" data-criterion="${n}">Link evidence</button>` : ''}
          ${links.length ? links.map(e => `<fieldset><legend>${esc(e.test)} · ${esc(e.source)}</legend>
            <p>${esc(e.repo)} · ${esc(e.head.slice(0, 9))} · suite ${esc(e.state)} · ${esc(e.freshness)}</p>
            <strong>Recorded assertion · ${esc(e.assertion)}</strong>
            <details><summary>Manual comparison only · resets on refresh</summary>
            ${e.freshness === 'current' ? '<label>Expected <input autocomplete="off"></label> <label>Observed <input autocomplete="off"></label>' : ''}
            <output data-entry="${evidence.entries.indexOf(e)}">unknown</output></details></fieldset>`).join('') : '<p>Unknown · no linked assertion</p>'}</div>`;
      }).join('')}
      ${runs.length ? button('Link test result', { size: 'sm' }) : 'Run a local task on a clean ticket worktree to link evidence.'}</section>`;
    for (const output of root.querySelectorAll('[data-entry]')) {
      const box = output.closest('fieldset');
      box.oninput = () => {
        const [expected, observed] = box.querySelectorAll('input');
        output.textContent = verdict(evidence.entries[output.dataset.entry], expected.value, observed.value);
      };
    }
    for (const btn of root.querySelectorAll('button')) btn.onclick = async () => {
      if (await link(key, evidence, runs, evidence.criteria[btn.dataset.criterion] ?? '') && root.isConnected) mountEvidence(root, key);
    };
  } catch (e) { if (root.isConnected && e !== STALE) toast(e.message, 'error'); }
}
