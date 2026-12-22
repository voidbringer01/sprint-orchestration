import { protectDraft } from './protect-draft.js';

export function handover(data) {
  const fields = ['plan', 'decision', 'revision'];
  if (data?.format !== 'hq-1' || !fields.every(k => typeof data[k] === 'string' && data[k].length <= 12000)) throw Error('Invalid handover.');
  const { plan, decision, revision } = data;
  if (!plan.trim() && !decision.trim()) throw Error('Select a reviewed excerpt first.');
  if (/(?:password|passwd|pwd|secret|authorization|api[_-]?key|token)["']?\s*[:=]|\bbearer\s+\S+|-----BEGIN .*PRIVATE KEY|gh[pousr]_|sk-[\w-]{16}/i.test(plan + '\n' + decision + '\n' + revision))
    throw Error('Remove possible credentials first.');
  return { format: 'hq-1', plan, decision, revision };
}

export function mountHandover(el, t, ctx) {
  const host = document.createElement('section');
  host.className = 'k-card k-form';
  host.innerHTML = '<h2>Portable handover</h2><p>Paste reviewed excerpts only. Omit customer evidence, credentials and transcripts. Check wiki freshness first.</p>' +
    '<label class="k-field">Plan excerpt<textarea></textarea></label><label class="k-field">Decision<textarea></textarea></label><label class="k-field">Revision reference<input></label>' +
    '<button type="button" class="k-btn">Review export</button><label class="k-field">Preview incoming handover<input type="file" accept=".json"></label><pre></pre><button type="button" class="k-btn" disabled>Keep as separate browser note</button>';
  protectDraft(host);
  const [plan, decision, revision, file] = host.querySelectorAll('textarea,input');
  const [save, keep] = host.querySelectorAll('button'), output = host.querySelector('pre');
  const key = JSON.stringify([ctx.storageKey, 'handover', t.key]);
  const show = data => {
    output.textContent = (data.plan && !t.md?.includes(data.plan) ? 'Plan differs. Review before using.\n' : '') +
      JSON.stringify(data, null, 2);
  };
  const previous = localStorage.getItem(key);
  if (previous) show(handover(JSON.parse(previous)));
  save.onclick = () => {
    try {
      const raw = JSON.stringify(handover({ format: 'hq-1', plan: plan.value, decision: decision.value, revision: revision.value }), null, 2);
      if (!window.confirm('Download only these fields?\n' + raw)) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
      a.download = 'handover.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { window.alert(err.message); }
  };
  file.onchange = async () => {
    keep.disabled = true;
    try {
      const source = file.files[0];
      if (!source || source.size > 150000) throw Error('Choose a small handover JSON file.');
      const data = handover(JSON.parse(await source.text()));
      if (source !== file.files[0]) return;
      show(data);
      keep.disabled = false;
      keep.onclick = () => {
        if (window.confirm('Replace any browser handover note for ' + t.key + '? Your plan stays unchanged.')) localStorage.setItem(key, JSON.stringify(data));
      };
    } catch (err) { output.textContent = err.message; }
  };
  el.querySelector('.t-below').append(host);
}
