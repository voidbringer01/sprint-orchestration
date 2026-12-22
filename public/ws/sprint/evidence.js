import { esc, get, post, STALE, toast } from './core.js';
import { button, confirm, field } from '../../ui/kit.js';

export function verdict(entry, expected, observed) {
  if (!entry || entry.freshness !== 'current' || !entry.source || !expected.trim() || !observed.trim()) return 'unknown';
  return expected.trim() === observed.trim() ? 'values match' : 'values differ';
}

function link(key, data, runs, criterion) {
  return confirm({
    title: 'Link a test result · ' + key, confirmLabel: 'Save link',
    body: field('Criterion', `<textarea required maxlength="400" name="criterion">${esc(criterion)}</textarea>`) +
      field('Exact test name from the TAP report', '<input required maxlength="400" name="test" list="case-names"><datalist id="case-names">' +
        [...new Set(runs.flatMap(r => (r.cases ?? []).map(c => c.name)))].map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>') +
      field('Source file and line for verification, or artifact for reference only', '<input required maxlength="400" name="source" placeholder="tests/export.js:42">') +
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
    root.innerHTML = `<section class="k-card k-form"><strong>Acceptance evidence</strong>
      <p class="k-meta">A suite result alone cannot verify an individual assertion.</p>
      <p>Link a TAP case to a plan criterion, then review the cited assertion independently. Relinking clears the review. Missing, ambiguous or stale evidence stays unknown.</p>
      ${evidence.criteria.map((criterion, n) => {
        const links = evidence.entries.filter(e => e.criterion === criterion);
        return `<div><strong>${esc(criterion)}</strong> ${runs.length ? `<button class="k-btn sm" data-criterion="${n}">Link evidence</button>` : ''}
          ${links.length ? links.map(e => `<fieldset><legend>${esc(e.test)} · ${esc(e.source)}</legend>
            <p>${esc(e.repo)} · ${esc(e.head.slice(0, 9))} · suite ${esc(e.state)} · ${esc(e.freshness)}</p>
            <p>Test case · ${esc(e.result)} · <strong>Requirement · ${esc(e.assertion)}</strong></p>
            ${e.review ? '<p>Coverage review · ' + esc(e.review.reason) + '</p>' :
              e.result !== 'unknown' ? '<button class="k-btn sm" data-review="' + e.binding + '">Review coverage</button>' : ''}
            <details><summary>Manual comparison only · resets on refresh</summary>
            ${e.freshness === 'current' ? '<label class="k-field">Expected <input autocomplete="off"></label> <label class="k-field">Observed <input autocomplete="off"></label>' : ''}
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
    for (const btn of root.querySelectorAll('button[data-review]')) btn.onclick = async () => {
      const entry = evidence.entries.find(e => e.binding === btn.dataset.review);
      const done = await confirm({ title: 'Review coverage independently', confirmLabel: 'Confirm coverage',
        body: '<p>' + esc(entry.criterion) + '</p><p>' + esc(entry.test) + ' · ' + esc(entry.repo) + ' · ' + esc(entry.head) + '</p><code>' + esc(entry.source) + '</code>' +
          '<p>Inspect the assertion at the tested commit. Windows will ask you to confirm coverage on the HQ desktop. Choose No if the test does not prove this requirement.</p>' +
          field('How does the assertion demonstrate the behavior?', '<textarea name="reason" required maxlength="400"></textarea>'),
        run: form => post('/api/evidence/review', { key, binding: entry.binding, reason: form.get('reason') }) });
      if (done && root.isConnected) mountEvidence(root, key);
    };
    for (const btn of root.querySelectorAll('button:not([data-review])')) btn.onclick = async () => {
      if (await link(key, evidence, runs, evidence.criteria[btn.dataset.criterion] ?? '') && root.isConnected) mountEvidence(root, key);
    };
  } catch (e) { if (root.isConnected && e !== STALE) toast(e.message, 'error'); }
}
