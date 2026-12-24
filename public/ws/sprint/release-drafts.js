import { STALE } from './core.js';

export function audienceNotes(rows, audience) {
  return rows.filter(row => row.to === audience || row.to === 'both').map(row => row.line).join('\n');
}

export function mountDrafts(host, get, post) {
  const box = document.createElement('section');
  box.className = 'k-card k-form';
  box.innerHTML = '<h2>Release notes to share</h2><p>Makes two drafts: a changelog from the release notes of every done ticket, and a retrospective that counts the status, build, CI and review events of each ticket. Then you choose which changelog lines customers or operators may see, and copy a version for each. Nothing is sent.</p><button type="button" class="k-btn">Make the drafts</button>';
  host.append(box);
  box.querySelector('button').onclick = async e => {
    const load = e.target;
    load.disabled = true;
    try {
      const drafts = await get('/api/review/drafts');
      while (box.lastChild !== load) box.lastChild.remove();
      for (const [file, content] of Object.entries(drafts)) {
        const preview = document.createElement('pre'), save = document.createElement('button');
        preview.textContent = content;
        save.className = 'k-btn';
        save.textContent = 'Create ' + file;
        save.onclick = async () => {
          if (!window.confirm('Create ' + file + ' in this sprint? Existing files will be preserved.')) return;
          try {
            await post('/api/review/drafts', { file, content });
            save.disabled = true;
            save.textContent = 'Created ' + file;
          } catch (err) {
            if (err === STALE || !box.isConnected) return;
            load.disabled = false;
            window.alert(err.message);
          }
        };
        box.append(preview, save);
      }
      const rows = drafts['CHANGELOG.md'].split('\n').filter(s => s.trim()).map(line => ({ line, to: 'internal' }));
      const output = document.createElement('pre');
      const refresh = () => {
        output.textContent = ['customer', 'operator', 'internal'].map(a =>
          a + (a === 'internal' ? ' (excluded)' : '') + '\n' + audienceNotes(rows, a)).join('\n\n');
      };
      const heading = document.createElement('h3');
      heading.textContent = 'Who may see each line? Internal lines are never copied.';
      box.append(heading);
      for (const row of rows) {
        const label = document.createElement('label'), select = document.createElement('select');
        label.className = 'k-row';
        select.className = 'k-select';
        for (const to of ['internal', 'customer', 'operator', 'both']) select.add(new Option(to));
        select.onchange = () => { row.to = select.value; refresh(); };
        label.append(select, ' ' + row.line);
        box.append(label);
      }
      box.append(output);
      refresh();
      for (const audience of ['customer', 'operator']) {
        const copy = document.createElement('button');
        copy.className = 'k-btn';
        copy.textContent = 'Copy ' + audience + ' draft';
        copy.onclick = async () => {
          const notes = audienceNotes(rows, audience);
          if (notes && window.confirm('Copy reviewed ' + audience + ' notes?\n\n' + notes)) await navigator.clipboard.writeText(notes);
        };
        box.append(copy);
      }
    } catch (err) {
      if (err === STALE || !box.isConnected) return;
      load.disabled = false;
      window.alert(err.message);
    }
  };
}
