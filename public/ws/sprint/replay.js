export function replay(before, after) {
  function parse(record) {
    const { build, scenario, ids } = record;
    if (![build, scenario].every(v => typeof v === 'string' && v.trim()) ||
        !Array.isArray(ids) || ids.some(v => typeof v !== 'string' && !Number.isSafeInteger(v)))
      throw new Error('Each capture needs a build, a scenario and an array of IDs.');
    return ids.map(String);
  }
  const left = parse(before), right = parse(after);
  if (before.scenario !== after.scenario || before.build === after.build)
    throw new Error('Choose two different builds of the same sanitized scenario.');
  const a = new Set(left), b = new Set(right);
  return {
    missing: [...a].filter(id => !b.has(id)),
    added: [...b].filter(id => !a.has(id)),
    duplicatesBefore: left.length - a.size, duplicatesAfter: right.length - b.size,
    orderChanged: left.filter(id => b.has(id)).join('\0') !== right.filter(id => a.has(id)).join('\0'),
  };
}

export function mountReplay(root) {
  const panel = document.createElement('details');
  panel.className = 'k-card k-form';
  panel.innerHTML = `<summary>Compare two export captures</summary>
    <p>Run the same filtered-orders fixture on two disposable builds with external effects disabled.
    For isolated service and client runs see scripts/export-replay.mjs and docs/local-preview.md. Use sanitized IDs only. This offline comparison sends nothing to either build.</p>
    <code>{"build":"a1","scenario":"all-pages","ids":[1,2]}</code>
    <div class="dgrid two"><label class="k-field">Before<textarea maxlength="100000"></textarea></label>
    <label class="k-field">After<textarea maxlength="100000"></textarea></label></div>
    <button type="button" class="k-btn sm">Compare</button><pre></pre>`;
  panel.querySelector('button').onclick = () => {
    const out = panel.querySelector('pre');
    try {
      const [a, b] = [...panel.querySelectorAll('textarea')].map(el => JSON.parse(el.value));
      const r = replay(a, b);
      out.textContent = [a.build + ' → ' + b.build, 'Missing IDs · ' + (r.missing.join(', ') || 'none'),
        'New IDs · ' + (r.added.join(', ') || 'none'), 'Duplicate rows · ' + r.duplicatesBefore + ' → ' + r.duplicatesAfter,
        'Order of shared IDs changed · ' + (r.orderChanged ? 'yes' : 'no')].join('\n');
    } catch (e) { out.textContent = e.message; }
  };
  root.append(panel);
}
