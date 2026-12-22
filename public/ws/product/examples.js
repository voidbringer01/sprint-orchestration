export function examples(raw) {
  return raw.trim().split(/\r?\n/).map(line => {
    const fields = line.split('|').map(s => s.trim());
    if (fields.length !== 3 || fields.some(s => !s)) throw Error('Each row needs input | action | expected output.');
    const [input, action, expected] = fields;
    return { input, action, expected };
  });
}

export function mountExamples(host) {
  host.innerHTML = '<h2>Contract examples</h2><p>Use synthetic rows only. These expectations illustrate the brief and do not test production.</p>' +
    '<label class="k-field">Input | action | expected output (one per line)<textarea rows="4" placeholder="Page size 2 | Export visible rows | IDs 1, 2"></textarea></label>' +
    '<label class="k-field">Try an input<select></select></label><output></output>' +
    '<label class="check"><input type="checkbox"> Product reviewed the brief and all rows</label>' +
    '<label class="check"><input type="checkbox"> Engineering reviewed all rows</label><button type="button" class="k-btn" disabled>Export synthetic fixture</button>';
  const editor = host.querySelector('textarea'), picker = host.querySelector('select');
  const output = host.querySelector('output'), save = host.querySelector('button');
  const reviewers = [...host.querySelectorAll('input')];
  let rows = [];
  picker.onchange = () => {
    const row = rows[picker.selectedIndex];
    output.textContent = row.action + ' → ' + row.expected;
  };
  editor.oninput = () => {
    save.disabled = true;
    for (const box of reviewers) box.checked = false;
    picker.replaceChildren();
    rows = [];
    try {
      rows = examples(editor.value);
      for (const row of rows) picker.add(new Option(row.input));
      picker.onchange();
    } catch (e) { output.textContent = e.message; }
  };
  for (const box of reviewers) box.onchange = () => {
    save.disabled = !rows.length || !reviewers.every(r => r.checked);
  };
  save.onclick = () => {
    if (!window.confirm('Download these reviewed synthetic examples?')) return;
    const a = document.createElement('a');
    a.download = 'examples.json';
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
}
