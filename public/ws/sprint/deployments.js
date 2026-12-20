import { esc, get, kn, dialog, post } from './core.js';

export function mountDeployments(el, t) {
  const button = el.querySelector('#deployment-read');
  if (!button) return;
  const output = el.querySelector('#deployment-results');
  button.onclick = async () => {
    button.disabled = true;
    try {
      const { rows } = await get('/api/deployments?key=' + kn(t.key));
      output.innerHTML = '<p>Last successful job in recent history. Running versions unconfirmed. Inclusion checks use local Git ancestry.</p>' +
        '<table class="k-table"><thead><tr><th>Repo</th><th>Environment</th><th>Build</th><th>Revision / artifact</th><th>Ticket tip included</th><th>Smoke</th></tr></thead><tbody>' +
        rows.map((r, i) => '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.environment) + '</td><td>' + esc(r.number ?? 'Unknown') +
          '</td><td>' + esc([r.sha, r.artifact].filter(Boolean).join(' · ') || 'Unknown') +
          '</td><td>' + (r.included == null ? 'Unknown' : r.included ? 'Yes' : 'No') + '</td><td>' + esc(r.smoke ?? 'Unknown') +
          (r.smokeReady ? ' <button type="button" class="k-btn" data-smoke="' + i + '">Start smoke</button>' : '') + '</td></tr>').join('') + '</tbody></table>';
      for (const b of output.querySelectorAll('[data-smoke]')) b.onclick = () => {
        const row = rows[Number(b.dataset.smoke)], repo = t.repos.findIndex(r => r.name === row.name);
        const job = t.repos[repo]?.jobs?.smoke;
        dialog({ title: 'Start smoke job?', confirm: 'Start smoke',
          body: '<p>' + esc(row.name + ' · ' + row.environment + ' · deploy #' + row.number + ' · ' + job) + '</p>',
          run: async () => {
            await post('/api/jenkins/run', { key: kn(t.key), kind: 'smoke', repo, job, environment: row.environment, deploy: row.number });
            return 'Smoke job requested';
          } });
      };
    } catch (e) { output.textContent = e.message; } finally { button.disabled = false; }
  };
}
