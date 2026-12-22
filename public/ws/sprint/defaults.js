import { protectDraft } from './protect-draft.js';

export function previewDefaults(raw, plan = '') {
  const parse = source => {
    const data = JSON.parse(source);
    if (!data || Array.isArray(data) || typeof data !== 'object') throw Error('Expected a JSON object.');
    for (const [key, list] of Object.entries(data)) {
      if (!['roles', 'checks', 'actions'].includes(key) || !Array.isArray(list) ||
        list.some(item => typeof item !== 'string' || !item.trim() ||
          (key === 'actions' && !['read', 'review', 'suggest'].includes(item)))) throw Error('Invalid workflow field: ' + key);
    }
    return data;
  };
  const defaults = parse(raw);
  const block = plan.match(/^~~~workflow\r?\n([\s\S]*?)^~~~\s*$/m);
  if (!block && /^~~~workflow/m.test(plan)) throw Error('Incomplete plan workflow block.');
  return { defaults, effective: { ...defaults, ...parse(block?.[1] ?? '{}') } };
}

export function mountDefaults(el, ticket, ctx) {
  for (const repo of ticket.repos) {
    const key = JSON.stringify([ctx.storageKey, 'workflow', repo.path ?? repo.name]);
    const section = document.createElement('section');
    section.className = 'k-card k-form';
    section.innerHTML = '<h2></h2><p>Choose repository workflow.json. Plan overrides use a ~~~workflow JSON block. Advisory only. No actions run.</p><label class="k-field">Workflow file<input type="file" accept=".json"></label><pre></pre><button type="button" class="k-btn" disabled>Keep defaults in this browser</button><p role="status"></p>';
    section.querySelector('h2').textContent = 'Workflow - ' + repo.name;
    const saved = protectDraft(section);
    const save = section.querySelector('button'), status = section.querySelector('[role=status]');
    const show = raw => {
      const preview = previewDefaults(raw, ticket.md ?? '');
      section.querySelector('pre').textContent = JSON.stringify(preview, null, 2);
      return preview.defaults;
    };
    try { show(localStorage.getItem(key) ?? '{}'); } catch (e) { status.textContent = e.message; }
    const input = section.querySelector('input');
    input.onchange = async () => {
      save.disabled = true;
      const file = input.files[0];
      if (!file) return;
      try {
        if (file.size > 65536) throw Error('Choose a file under 64 KiB.');
        const raw = await file.text();
        if (input.files[0] !== file) return;
        const defaults = show(raw);
        status.textContent = 'Preview only. Review both values before saving.';
        save.disabled = false;
        save.onclick = () => {
          if (!window.confirm('Keep these defaults for ' + repo.name + '?')) return;
          localStorage.setItem(key, JSON.stringify(defaults));
          saved();
          status.textContent = 'Saved in this browser.';
          save.disabled = true;
        };
      } catch (e) { status.textContent = e.message + ' Saved defaults unchanged.'; }
    };
    el.querySelector('.t-below').append(section);
  }
}
