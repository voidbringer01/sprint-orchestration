import { protectDraft } from './protect-draft.js';

export function comparison(rows) {
  const cohorts = new Map();
  for (const r of rows) {
    if (!r.model || !r.difficulty || !r.check || !r.version || !r.caseId) continue;
    const key = JSON.stringify([r.agent, r.model, r.kind, r.difficulty, r.check]);
    if (!cohorts.has(key)) cohorts.set(key, []);
    cohorts.get(key).push(r);
  }
  return [...cohorts.values()].map(group => {
    const misses = group.filter(r => r.result === 'miss');
    const paired = group.filter(r => group.some(p => p.caseId === r.caseId && p.version !== r.version));
    return { group, paired, repeated: new Set(misses.map(r => r.id)).size >= 2,
      control: group.some(r => r.result === 'clean') };
  });
}

export function mountRetrospective(host, runs, storageKey) {
  const key = storageKey + ':reviewed-runs';
  const completed = runs.filter(r => r.finishedAt);
  const section = document.createElement('section');
  section.className = 'k-card k-form';
  section.innerHTML = '<h2>Reviewed runs</h2><p>Read the answers first. Alternate preset versions on the same case and record each result. Keep a clean control. No preset is edited.</p>' +
    '<div class="dgrid two"><label class="k-field">Run<select></select></label><label class="k-field">Model<input></label><label class="k-field">Difficulty<input></label><label class="k-field">Check<input></label>' +
    '<label class="k-field">Replay case<input></label><label class="k-field">Preset version<input></label><label class="k-field">Result<select><option>miss</option><option>pass</option><option>clean</option></select></label></div>' +
    '<button type="button" class="k-btn">Record reviewed run</button><div></div>';
  const saved = protectDraft(section);
  const [picker, result] = section.querySelectorAll('select');
  for (const r of completed) picker.add(new Option(r.key + ' / ' + r.about + ' / ' + r.id, r.id));
  const [model, difficulty, check, caseId, version] = section.querySelectorAll('input');
  picker.onchange = () => {
    model.value = completed[picker.selectedIndex]?.model || '';
    model.readOnly = !!model.value;
  };
  picker.onchange();
  const output = section.querySelector('div:not(.dgrid)');
  const render = () => {
    output.replaceChildren();
    const rows = JSON.parse(localStorage.getItem(key) ?? '[]');
    for (const { group, repeated, paired, control } of comparison(rows)) {
      const first = group[0];
      const p = document.createElement('p');
      p.textContent = [first.check, first.model, first.difficulty, repeated ? 'Repeated miss. Replay with a revised preset.' : 'No repeated miss.',
        control ? 'Control recorded.' : 'Need a clean control.', paired.length ? 'Matched results: ' +
          paired.map(r => r.caseId + ' / ' + r.version + ' / ' + r.result).join(', ') : 'No matched versions.'].join(' ');
      output.append(p);
      for (const r of group) {
        const link = document.createElement('a');
        link.href = '#/sprint/t/' + r.ticket.replace(/^.*-/, '') + '/sessions';
        link.textContent = r.ticket + ' / ' + r.id + ' / ' + r.result + ' ';
        output.append(link);
      }
    }
  };
  section.querySelector('button').onclick = () => {
    const r = completed[picker.selectedIndex];
    if (!r || [model, difficulty, check, caseId, version].some(f => !f.value.trim())) {
      window.alert('Select a completed run and fill in each comparison field.');
      return;
    }
    if (!window.confirm('Save this review in this browser? It replaces any review for the same run.')) return;
    const rows = JSON.parse(localStorage.getItem(key) ?? '[]').filter(row => row.id !== r.id);
    rows.push({ id: r.id, ticket: r.key, agent: r.agent, kind: r.kind, model: model.value.trim(), difficulty: difficulty.value.trim(),
      check: check.value.trim(), caseId: caseId.value.trim(), version: version.value.trim(), result: result.value });
    localStorage.setItem(key, JSON.stringify(rows));
    saved();
    render();
  };
  render();
  host.append(section);
}

export function ruleConflicts(entries) {
  return entries.flatMap((note, n) => {
    if (!note.learned) return [];
    const words = note.decision.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
    return entries.slice(n + 1).filter(e => !e.learned && e.date >= note.date &&
      e.decision !== note.decision && words.some(w => e.decision.toLowerCase().includes(w))).map(e => [note, e]);
  });
}
