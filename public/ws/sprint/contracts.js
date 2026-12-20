import { esc } from './core.js';

export function consumerFields(text) {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const [name, fields = ''] = line.split(':');
    return { name: name.trim(), fields: fields.split(',').map(s => s.trim()).filter(Boolean) };
  });
}

export function impacted(removed, consumers) {
  return consumers.filter(c => c.fields.some(key => removed.includes(key))).map(c => c.name);
}

export function mountContracts(box, changes) {
  if (changes?.length === 0) return;
  const card = document.createElement('section');
  card.className = 'k-card';
  box.prepend(card);
  if (!changes) { card.textContent = 'Schema comparison unavailable. Review the diff manually.'; return; }
  card.innerHTML = `<strong>Schema changes</strong>
    <p class="k-meta">First 20 committed JSON schemas. Only top-level properties are checked. Dynamic consumers may be missing.</p>
    <label>Consumers and fields, one per line<textarea placeholder="Importer: orderId, date"></textarea></label><div></div>`;
  const input = card.querySelector('textarea');
  function render() {
    const consumers = consumerFields(input.value);
    card.querySelector('div').innerHTML = changes.map(c => {
      const names = impacted(c.removed ?? [], consumers);
      const message = !c.removed ? 'Cannot compare both versions. Inspect manually.' :
        c.removed.length ? 'Removed ' + c.removed.join(', ') : 'No top-level removals';
      return `<p><b>${esc(c.file)}</b> · ${esc(message)}${names.length ? ' · At risk — ' + esc(names.join(', ')) : ''}</p>`;
    }).join('');
  }
  input.oninput = render;
  render();
}
