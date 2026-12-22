import { esc } from './core.js';

export function recommend(changed, coverage, history, full = []) {
  const mapped = changed.flatMap(path => {
    if (!Object.hasOwn(coverage, path)) return [];
    if (!Array.isArray(coverage[path])) throw new Error('Use an array of test names for each file.');
    return coverage[path];
  });
  if (!mapped.every(x => typeof x === 'string')) throw new Error('Use an array of test names for each file.');
  const tests = new Set(mapped);
  const failed = history.flatMap(r => r.cases ?? []).filter(c => !c.passed && tests.has(c.name)).map(c => c.name);
  const first = [...new Set([...failed, ...tests])].slice(0, 10);
  return {
    first,
    uncovered: changed.filter(path => !Object.hasOwn(coverage, path) || !coverage[path].length),
    missed: full.filter(name => !first.includes(name)),
  };
}

// Historical replay is chronological. Never train on the failure being predicted.
export function backtest(samples) {
  if (!Array.isArray(samples) || !samples.length || samples.length > 200) throw new Error('Supply 1–200 changes, oldest first.');
  const prior = [];
  let failures = 0, caught = 0;
  const results = samples.map(({ changed, coverage, tests }, i) => {
    if (!coverage || !Array.isArray(changed) || !changed.every(x => typeof x === 'string') ||
        !Array.isArray(tests) || !tests.length || !tests.every(t => typeof t?.name === 'string' && typeof t.passed === 'boolean'))
      throw new Error('Each sample needs changed paths, coverage and full test results.');
    const failed = [...new Set(tests.filter(t => !t.passed).map(t => t.name))];
    const { first, missed } = recommend(changed, coverage, prior, failed);
    failures += failed.length;
    caught += failed.length - missed.length;
    prior.unshift({ cases: tests });
    return 'Change ' + (i + 1) + ' · ' + first.filter(n => tests.some(t => t.name === n)).length + ' selected of ' +
      tests.length + ' · missed failures ' + (missed.join(', ') || 'none');
  });
  return { caught, failures, results };
}

export function selectionPanel(box, diff, receipts) {
  const paths = [...new Set([...(diff.committed?.files ?? []), ...(diff.working?.files ?? [])].map(f => f.file))];
  if (!paths.length) return;
  const panel = document.createElement('details');
  panel.className = 'k-card k-form';
  panel.innerHTML = `<summary>Which tests should run first?</summary>
    <p>Paste file coverage for the displayed changes, or include a past change to replay. Full CI remains required.</p>
    <label class="k-field">Coverage and optional replay<textarea rows="5" placeholder='{"coverage":{"query.js":["filter","serialization"]},"changed":["query.js"],"failures":["filter"]}'></textarea></label>
    <p>For a historical comparison add a samples array, oldest first. Each entry needs changed, coverage and the full tests array with name and passed.</p>
    <button type="button" class="k-btn sm">Recommend tests</button><output></output>`;
  box.prepend(panel);
  panel.querySelector('button').onclick = () => {
    const output = panel.querySelector('output');
    try {
      const { coverage, changed = paths, failures = [], samples } = JSON.parse(panel.querySelector('textarea').value);
      if (samples) {
        const { caught, failures: total, results } = backtest(samples);
        output.style.whiteSpace = 'pre-wrap';
        output.textContent = [total ? 'Caught ' + caught + ' of ' + total + ' failures' : 'No failures to measure', ...results].join('\n');
        return;
      }
      if (!coverage || ![changed, failures].every(a => Array.isArray(a) && a.every(s => typeof s === 'string'))) throw new Error('Check the coverage and file lists.');
      const { first, uncovered, missed } = recommend(changed, coverage, receipts, failures);
      output.innerHTML = `<p>First tests · ${esc(first.join(', ') || 'No matches')}</p>
        <p>Unmapped files · ${esc(uncovered.join(', ') || 'None')}</p>
        <p>Full-suite failures outside selection · ${esc(failures.length ? missed.join(', ') || 'None' : 'No failures supplied')}</p>`;
    } catch (e) { output.textContent = e.message; }
  };
}
