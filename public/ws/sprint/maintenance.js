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

export function mountScout(box, receipts) {
  const button = document.createElement('button'), output = document.createElement('div');
  button.className = 'k-btn';
  button.textContent = 'Scan repeated task timings';
  box.prepend(button, output);
  button.onclick = () => {
    const drafts = scanTimings(receipts);
    output.textContent = drafts.length ? '' : 'No strong timing signal.';
    for (const draft of drafts) {
      const text = document.createElement('p'), save = document.createElement('button');
      text.textContent = [draft.title, draft.source, draft.steps].join(' · ');
      save.className = 'k-btn';
      save.textContent = 'Save to local findings';
      save.onclick = async () => {
        save.disabled = true;
        try {
          const { repeat } = await post('/api/findings', draft);
          save.textContent = repeat ? 'Added evidence to existing finding' : 'Saved';
        } catch (e) { save.textContent = e.message; save.disabled = false; }
      };
      output.append(text, save);
    }
  };
}
