import { esc, get, post, STALE, toast } from './core.js';
import { button, confirm, field } from '../../ui/kit.js';

function link(key, data, runs) {
  return confirm({
    title: 'Link a test result · ' + key, confirmLabel: 'Save link',
    body: field('Criterion', '<input required maxlength="400" name="criterion">') +
      field('Named test', '<input required maxlength="400" name="test">') +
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
      ${evidence.entries.map(e => `<p><b>${esc(e.criterion)}</b> · ${esc(e.test)} · ${esc(e.source)}<br>
        ${esc(e.repo)} · ${esc(e.head.slice(0, 9))} · suite ${esc(e.state)} · ${esc(e.freshness)}</p>`).join('')}
      ${runs.length ? button('Link test result', { size: 'sm' }) : 'Run a local task on a clean ticket worktree to link evidence.'}</section>`;
    if (runs.length) root.querySelector('button').onclick = async () => {
      if (await link(key, evidence, runs) && root.isConnected) mountEvidence(root, key);
    };
  } catch (e) { if (root.isConnected && e !== STALE) toast(e.message, 'error'); }
}
