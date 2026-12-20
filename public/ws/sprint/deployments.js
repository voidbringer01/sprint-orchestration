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
            await post('/api/jenkins/run', { key: kn(t.key), kind: 'smoke', repo, job, environment: row.environment, deploy: row.number, target: row.smokeTarget });
            return 'Smoke job requested';
          } });
      };
    } catch (e) { output.textContent = e.message; } finally { button.disabled = false; }
  };
}

export function mountOverview(root) {
  root.innerHTML = '<button type="button" class="k-btn">Check sprint deployments</button><div role="status"></div>';
  const button = root.querySelector('button'), out = root.querySelector('div');
  button.onclick = async () => {
    button.disabled = true;
    try {
      const { rows } = await get('/api/deployments/sprint');
      if (!rows.length) {
        out.textContent = 'No dedicated deploy jobs for sprint repos. Configure Jenkins environments in Settings → Builds.';
        return;
      }
      const envs = [...new Set(rows.map(r => r.environment))];
      const names = [...new Set(rows.map(r => r.name))];
      const cell = r => {
        if (!r) return '—';
        const verdict = v => v == null ? 'unknown' : v ? 'included' : 'absent';
        const job = r.number ? '#' + r.number : 'No successful build found';
        return '<b>' + esc(job) + '</b> ' + esc(r.sha?.slice(0, 12) || '') + ' ' + esc(r.artifact || '') +
          r.tickets.map(t => '<div>' + esc(t.key) + ' · ' + verdict(t.included) + '</div>').join('');
      };
      out.innerHTML = '<p>Last successful deployments by Git ancestry. Squash merges may hide ancestry. Runtime versions unconfirmed.</p>' +
        '<div class="k-table-box"><table class="k-table"><thead><tr><th>Repository</th>' +
        envs.map(e => '<th>' + esc(e) + '</th>').join('') + '</tr></thead><tbody>' +
        names.map(name => '<tr><td>' + esc(name) + '</td>' + envs.map(e =>
          '<td>' + cell(rows.find(r => r.name === name && r.environment === e)) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
    } catch (e) { out.textContent = e.message; } finally { button.disabled = false; }
  };
}
