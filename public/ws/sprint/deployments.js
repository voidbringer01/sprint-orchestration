import { esc, get, kn } from './core.js';

export function mountDeployments(el, t) {
  const button = el.querySelector('#deployment-read');
  if (!button) return;
  const output = el.querySelector('#deployment-results');
  button.onclick = async () => {
    button.disabled = true;
    try {
      const { rows } = await get('/api/deployments?key=' + kn(t.key));
      output.innerHTML = '<p>Last successful job in recent history. Running versions unconfirmed. Inclusion checks use local Git ancestry.</p>' +
        '<table class="k-table"><thead><tr><th>Repo</th><th>Environment</th><th>Build</th><th>Revision / artifact</th><th>Ticket tip included</th></tr></thead><tbody>' +
        rows.map(r => '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.environment) + '</td><td>' + esc(r.number ?? 'Unknown') +
          '</td><td>' + esc([r.sha, r.artifact].filter(Boolean).join(' · ') || 'Unknown') +
          '</td><td>' + (r.included == null ? 'Unknown' : r.included ? 'Yes' : 'No') + '</td></tr>').join('') + '</tbody></table>';
    } catch (e) { output.textContent = e.message; } finally { button.disabled = false; }
  };
}
