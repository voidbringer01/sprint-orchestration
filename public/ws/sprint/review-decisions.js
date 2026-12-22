import { esc, toast } from './core.js';

export function overlaps(findings, threads) {
  const groups = new Map();
  for (const f of findings) {
    if (!f.file || !f.line) continue;
    const key = f.file + ':' + f.line;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([f.category, f.issue]);
  }
  for (const t of threads) {
    if (t.outdated || t.side === 'old') continue;
    const list = groups.get(t.path + ':' + t.line);
    if (list) for (const c of t.comments) list.push([c.author, c.text]);
  }
  return [...groups].filter(([, list]) => list.length > 1);
}

export function mountDecisions(root, d, threads) {
  for (const [line, notes] of overlaps(d.findings ?? [], threads)) {
    const key = JSON.stringify(['review-resolution', d.pr.url, d.pr.commit, line]);
    const panel = document.createElement('details');
    panel.className = 'k-card k-form';
    panel.innerHTML = `<summary>${esc(line)} · ${notes.length} perspectives</summary>
      ${notes.map(([author, text]) => `<p><strong>${esc(author)}</strong> · ${esc(text)}</p>`).join('')}
      <label class="k-field">Decision and supporting evidence<textarea maxlength="1500"></textarea></label>
      <button class="k-btn sm">Save in this browser</button>`;
    const input = panel.querySelector('textarea');
    try { input.value = localStorage.getItem(key) ?? ''; } catch { /* no local storage */ }
    panel.querySelector('button').onclick = () => {
      try {
        if (input.value.trim()) localStorage.setItem(key, input.value.trim());
        else localStorage.removeItem(key);
        toast('Updated local resolution');
      } catch { toast('Could not save this resolution.', 'error'); }
    };
    root.append(panel);
  }
}
