import { chip, esc, get, STALE } from './core.js';

export const reportsButton = (repo, id) => `<div><button type="button" class="k-btn sm" data-reports="${esc(repo)}" data-pr-id="${esc(id)}">Quality reports</button><div></div></div>`;

export function bindReports(root) {
  for (const button of root.querySelectorAll('[data-reports]')) button.onclick = async () => {
    const target = button.nextElementSibling;
    button.disabled = true;
    try {
      const { commit, reports } = await get('/api/prs/insights?' + new URLSearchParams({ repo: button.dataset.reports, id: button.dataset.prId }));
      target.innerHTML = `<small>PR head ${esc(commit.slice(0, 12))}</small>` + (reports.map(r =>
        `<div>${chip(r.result, r.result === 'PASSED' ? 'ok' : 'attn')} ${esc(r.title)} · ${esc(r.count ?? '?')} annotations
          ${r.annotations?.map(a => `<p>${esc(a.file ?? '')}:${esc(a.line ?? '?')} · ${esc(a.text)}</p>`).join('') ?? 'Details unavailable'}</div>`).join('') || ' · No reports');
    } catch (e) { if (e !== STALE) target.textContent = e.message; }
    finally { button.disabled = false; }
  };
}
