import { post } from './core.js';

// Compare repeated timings at the same clean revision. The fastest observed run is an optimistic bound only.
export function scanTimings(receipts) {
  const groups = new Map();
  for (const r of receipts) {
    if (r.dirty !== false && r.dirty !== 0 || !r.head || r.state !== 'passed' || !(r.ended > r.started)) continue;
    const key = JSON.stringify([r.repo, r.task, r.head, r.environment]);
    if (!groups.has(key)) groups.set(key, { r, seconds: [] });
    groups.get(key).seconds.push((r.ended - r.started) / 1000);
  }
  const reports = [];
  for (const { r, seconds } of groups.values()) {
    if (seconds.length < 3) continue;
    seconds.sort((a, b) => a - b);
    const typical = seconds[Math.floor((seconds.length - 1) / 2)], gap = typical - seconds[0];
    if (gap < 30 || gap < typical * .25) continue;
    reports.push({ title: ('Investigate slow ' + r.task + ' runs in ' + r.repo).slice(0, 160),
      source: (r.repo + ' · ' + r.head).slice(0, 500),
      steps: 'Repeat ' + r.task + ' at the same clean revision. Observed seconds: ' + seconds.join(', ') +
        '. Typical ' + typical + 's. Potential saving up to ' + Math.round(gap) + 's per run if the fastest time repeats. Compare warm and cold setup first.' });
  }
  return reports;
}

export function repeatedBlocks(patch, repo) {
  const blocks = new Map();
  let path, lines = [];
  function flush() {
    if (path && lines.length >= 8 && new Set(lines).size >= 6) {
      const signature = lines.join('\n');
      if (!blocks.has(signature)) blocks.set(signature, new Set());
      blocks.get(signature).add(path);
    }
    lines = [];
  }
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) { flush(); path = line.slice(6); }
    else if (line.startsWith('+')) {
      const code = line.slice(1).trim();
      if (code) lines.push(code);
    } else flush();
  }
  flush();
  const reports = [];
  for (const [block, files] of blocks) {
    if (files.size < 2) continue;
    const length = block.split('\n').length;
    reports.push({ title: ('Review repeated additions in ' + repo + ' · ' + [...files].slice(0, 2).join(', ')).slice(0, 160),
      source: [...files].join(', ').slice(0, 500),
      steps: 'Compare the same ' + length + ' added lines in ' + files.size + ' files. Sharing one implementation could avoid up to ' +
        (files.size - 1) * length + ' repeated lines. Check whether these behaviors should evolve together first.' });
  }
  return reports.slice(0, 10);
}

export function measuredRoutine(repo, kind, name, times) {
  if (!name.trim() || !times.trim()) return [];
  const seconds = times.split(',').map(Number);
  if (seconds.some(n => !Number.isFinite(n) || n <= 0 || n > 86400)) return [];
  return scanTimings(seconds.map(n => ({ task: kind + ' ' + name.trim(), repo, head: 'operator measurements',
    dirty: false, state: 'passed', started: 0, ended: n * 1000 })));
}

export function mountScout(box, receipts, diff, repo, key) {
  const button = document.createElement('button'), output = document.createElement('div');
  button.className = 'k-btn';
  const panel = document.createElement('details');
  panel.className = 'k-card k-form';
  panel.innerHTML = `<summary>Maintenance scan</summary>
    <p>Compare saved timings and identical additions across files. Optionally enter at least three comparable measurements from the same revision and environment.</p>
    <label class="k-field">Kind<select><option>CI stage</option><option>Manual routine</option></select></label>
    <label class="k-field">Step name<input maxlength="80"></label><label class="k-field">Seconds per run<input maxlength="300" placeholder="20, 100, 95"></label>`;
  const [name, times] = panel.querySelectorAll('input');
  button.textContent = 'Scan locally';
  panel.append(button, output);
  box.prepend(panel);
  button.onclick = () => {
    const drafts = [...scanTimings(receipts),
      ...repeatedBlocks(diff.committed?.patch ?? '', repo), ...repeatedBlocks(diff.working?.patch ?? '', repo),
      ...measuredRoutine(repo, panel.querySelector('select').value, name.value, times.value)];
    output.textContent = drafts.length ? '' : 'No strong signal. Check sample count and positive durations.';
    for (const draft of drafts) {
      const text = document.createElement('p'), save = document.createElement('button');
      text.textContent = [draft.title, draft.source, draft.steps].join(' · ');
      save.className = 'k-btn';
      save.textContent = 'Save to local findings';
      save.onclick = async () => {
        save.disabled = true;
        try {
          const { repeat } = await post('/api/findings', { ...draft, key });
          save.textContent = repeat ? 'Added evidence to existing finding' : 'Saved';
        } catch (e) { save.textContent = e.message; save.disabled = false; }
      };
      output.append(text, save);
    }
  };
}
