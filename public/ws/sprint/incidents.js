import { get, kn } from './core.js';
import { candidates } from './trace.js';

export function incidentRows(text) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('Supply 1–100 incident summaries.');
  const seen = new Set();
  return rows.map(row => {
    const { id, version, repo, symptom, count, firstSeen } = row;
    if (![id, version, repo, symptom, firstSeen].every(v => typeof v === 'string' && v.trim() && v.length <= 200) ||
      !Number.isSafeInteger(count) || count < 1 || !Number.isFinite(Date.parse(firstSeen))) throw new Error('Invalid incident summary.');
    const key = JSON.stringify([repo, version, id]);
    if (seen.has(key)) throw new Error('Duplicate incident in this version.');
    seen.add(key);
    return { id, version, repo, symptom, count, firstSeen: new Date(firstSeen).toISOString() };
  }).sort((a, b) => a.version.localeCompare(b.version) || a.firstSeen.localeCompare(b.firstSeen));
}

export function mountIncidents(parent, ticket) {
  const key = 'hq.incidents.' + ticket.key;
  const details = document.createElement('details');
  details.className = 'k-card';
  details.innerHTML = `<summary>Incidents linked to this ticket</summary>
    <p>Paste sanitized summaries only. Omit personal data and stack traces. Saving replaces this ticket’s local links.</p>
    <textarea rows="4" maxlength="100000" placeholder='[{"id":"E1","version":"v2","repo":"api","symptom":"Missing rows","count":2,"firstSeen":"2026-01-02T12:00:00Z"}]'></textarea>
    <button type="button" class="k-btn" id="link-errors">Link to ticket</button>
    <button type="button" class="k-btn" id="forget-errors">Remove links</button>
    <button type="button" class="k-btn" id="trace">Compare with latest deploys</button>
    <p role="status"></p><pre class="cmd"></pre><output style="white-space:pre-wrap"></output>`;
  parent.append(details);
  const output = details.querySelector('pre'), status = details.querySelector('p[role]'), input = details.querySelector('textarea');
  const trace = details.querySelector('output');
  let current = [];
  details.querySelector('#trace').onclick = async () => {
    try {
      const snapshot = current;
      const { rows } = await get('/api/deployments?key=' + kn(ticket.key));
      if (snapshot === current) trace.textContent = current.map(r => candidates(r, rows)).join('\n\n') || 'Link an incident first.';
    } catch (e) { trace.textContent = e.message; }
  };
  function display(rows) {
    current = rows;
    trace.textContent = '';
    output.textContent = rows.map(r => [r.version, r.repo, r.id, r.symptom, r.count + ' occurrences', r.firstSeen].join(' · ')).join('\n');
    status.textContent = rows.length + ' linked to ' + ticket.key;
  }
  try { display(incidentRows(localStorage.getItem(key) || '[]')); } catch { display([]); }
  details.querySelector('#link-errors').onclick = () => {
    try {
      const rows = incidentRows(input.value);
      localStorage.setItem(key, JSON.stringify(rows));
      display(rows);
      input.value = '';
    } catch (e) { status.textContent = e.message; }
  };
  details.querySelector('#forget-errors').onclick = () => {
    localStorage.removeItem(key);
    display([]);
  };
}
