import { get, kn } from './core.js';
import { candidates } from './trace.js';

// A Sentry issue's count spans the issue lifetime. Attribute discovery to firstRelease only.
export function sentryIssue(issue, repo) {
  return { id: issue.shortId || issue.id, repo: repo || issue.project?.slug, symptom: issue.title,
    firstSeen: issue.firstSeen, version: issue.firstRelease?.version, count: Number(issue.count) };
}

export function incidentRows(text, mappedRepo) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('Supply 1–100 incident summaries.');
  const seen = new Set();
  return rows.map(raw => {
    const row = raw?.firstRelease ? sentryIssue(raw, mappedRepo) : raw;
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
  details.className = 'k-card k-form';
  details.innerHTML = `<summary>Incidents linked to this ticket</summary>
    <p>Paste sanitized summaries only. Omit personal data and stack traces. Saving replaces this ticket’s local links.</p>
    <p>Also accepts an array of sanitized Sentry issue exports with firstRelease.version. Counts are issue totals. Check titles for personal data before importing.</p>
    <label class="k-field">Repository for Sentry issues (defaults to project slug)<input maxlength="200" name="sentry-repo"></label>
    <label class="k-field">Incidents (JSON)<textarea rows="4" maxlength="100000" placeholder='[{"id":"E1","version":"v2","repo":"api","symptom":"Missing rows","count":2,"firstSeen":"2026-01-02T12:00:00Z"}]'></textarea></label>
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
  try {
    const stored = localStorage.getItem(key);
    display(stored ? incidentRows(stored) : []);
  } catch { status.textContent = 'Unable to load saved incidents.'; }
  const scope = document.createElement('details');
  scope.innerHTML = '<summary>All linked incidents in this sprint</summary><pre class="cmd"></pre>';
  details.append(scope);
  scope.ontoggle = async () => {
    if (!scope.open) return;
    const target = scope.querySelector('pre');
    try {
      const { tickets } = await get('/api/sprint');
      const links = tickets.flatMap(t => {
        const saved = localStorage.getItem('hq.incidents.' + t.key);
        return saved ? incidentRows(saved).map(r => [r.version, r.repo, r.id, t.key, r.symptom, r.count + ' total', r.firstSeen].join(' · ')) : [];
      });
      target.textContent = links.sort().join('\n') || 'No incidents linked in this browser.';
    } catch { target.textContent = 'Sprint incident data unavailable.'; }
  };
  details.querySelector('#link-errors').onclick = () => {
    try {
      const rows = incidentRows(input.value, details.querySelector('input').value.trim());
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

export function withIncident(stored, row) {
  const old = stored ? incidentRows(stored) : [];
  const others = old.filter(x => x.repo !== row.repo || x.version !== row.version || x.id !== row.id);
  return incidentRows(JSON.stringify([...others, row]));
}

export function mountReleaseErrors(parent) {
  const section = document.createElement('section');
  section.className = 'k-card k-form';
  section.innerHTML = `<h2>New errors after a release</h2>
    <p>Did a release break something? Enter its version to list the errors Sentry saw for the first time in it, and link an error to the ticket it belongs to.</p>
    <p class="muted small">Only errors active in the last 90 days; the count is the total since the first one. A link is saved only in this browser. Error titles can contain private data, so read them first.</p>
    <label class="k-field">Release version <input type="text" maxlength="200" placeholder="api@1.2.3"></label>
    <button type="button" class="k-btn">Look up errors</button>
    <p role="status"></p><div></div>`;
  parent.append(section);
  const input = section.querySelector('input'), button = section.querySelector('button');
  const out = section.querySelector('div'), status = section.querySelector('p[role]');
  input.oninput = () => { out.replaceChildren(); status.textContent = ''; };
  button.onclick = async () => {
    const version = input.value.trim();
    if (!version) return;
    out.replaceChildren();
    button.disabled = input.disabled = true;
    status.textContent = 'Reading Sentry…';
    try {
      const { rows, partial, tickets } = await get('/api/errors/release?version=' + encodeURIComponent(version));
      status.textContent = version + ' · ' + rows.length + ' issues' + (partial ? ' · Partial results. Check Sentry for additional issues.' : '');
      for (const row of rows) {
        const line = document.createElement('p'), pick = document.createElement('select'), link = document.createElement('button');
        line.textContent = [row.repo, row.id, row.symptom, row.count + ' total', 'First seen ' + row.firstSeen].join(' · ') + ' ';
        pick.className = 'k-select';
        pick.setAttribute('aria-label', 'Ticket for ' + row.id);
        pick.add(new Option('Choose ticket', ''));
        for (const key of tickets) pick.add(new Option(key, key));
        link.type = 'button';
        link.className = 'k-btn sm';
        link.textContent = 'Link locally';
        link.onclick = () => {
          if (!pick.value) { status.textContent = 'Choose a ticket first.'; return; }
          try {
            const key = 'hq.incidents.' + pick.value;
            localStorage.setItem(key, JSON.stringify(withIncident(localStorage.getItem(key), row)));
            status.textContent = row.id + ' linked to ' + pick.value + ' in this browser. See the ticket’s Release tab.';
          } catch (e) { status.textContent = 'Link not saved. ' + e.message; }
        };
        line.append(pick, link);
        out.append(line);
      }
    } catch (e) { status.textContent = e.message; }
    finally { button.disabled = input.disabled = false; }
  };
}
