export function candidates(incident, rows) {
  const lines = [incident.symptom + ' · ' + incident.version + ' · possible changes only. Confirm runtime and cause separately.'];
  for (const r of rows) {
    if (r.name !== incident.repo || !(Date.parse(r.at) <= Date.parse(incident.firstSeen))) continue;
    lines.push([r.name, r.environment, r.owner || 'Owner unknown', r.at, r.sha || 'Revision unknown', r.artifact].filter(Boolean).join(' · '));
    const matches = [r.sha, r.artifact].filter(Boolean).includes(incident.version);
    lines.push(matches ? 'Incident version matches a job reference.' : 'Version unconfirmed. Matching by repo and time only.');
    if (!r.changes) lines.push('Commit range unavailable.');
    else for (const c of r.changes) lines.push([c.hash, c.subject, ...c.tickets].join(' · '));
  }
  if (lines.length === 1) lines.push('No matching recent deployment before first observation.');
  return lines.join('\n');
}
