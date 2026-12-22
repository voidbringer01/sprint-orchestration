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

export function combinations(schema, oldClients, newClients) {
  const versions = [['Base', schema.before], ['Head', schema.after]];
  return [['Old', oldClients], ['New', newClients]].flatMap(([version, clients]) => clients.map(client => {
    const checks = versions.map(([, keys]) => {
      if (!keys || !client.fields.length || !client.name) return 'Unknown';
      const missing = client.fields.filter(field => !keys.includes(field));
      return missing.length ? 'Missing ' + missing.join(', ') : 'Fields present';
    });
    return { label: version + ' · ' + client.name, checks };
  }));
}

function matrix(schema, before, after) {
  const rows = combinations(schema, before, after);
  if (!rows.length) return '';
  return `<table><thead><tr><th>Consumer</th><th>Base ${esc(schema.base.slice(0, 8))}</th><th>Head ${esc(schema.head.slice(0, 8))}</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.label)}</td>${r.checks.map(check => `<td>${esc(check)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function mountContracts(box, changes) {
  if (changes?.length === 0) return;
  const card = document.createElement('section');
  card.className = 'k-card k-form';
  box.prepend(card);
  if (!changes) { card.textContent = 'Schema comparison unavailable. Review the diff manually.'; return; }
  card.innerHTML = `<strong>Schema changes</strong>
    <p class="k-meta">First 20 committed JSON schemas. Only top-level properties are checked. Dynamic consumers may be missing.</p>
    <p>Enter only supported clients for these schemas, one per line. This checks field presence only, without running application code.</p>
    <label class="k-field">Old clients<textarea placeholder="Importer: orderId, date"></textarea></label>
    <label class="k-field">New clients<textarea placeholder="Importer: id, date"></textarea></label><div></div>`;
  const [input, next] = card.querySelectorAll('textarea');
  function render() {
    const consumers = consumerFields(input.value);
    card.querySelector('div').innerHTML = changes.map(c => {
      const names = impacted(c.removed ?? [], consumers);
      const message = !c.removed ? 'Cannot compare both versions. Inspect manually.' :
        c.removed.length ? 'Removed ' + c.removed.join(', ') : 'No top-level removals';
      return `<p><b>${esc(c.file)}</b> · ${esc(message)}${names.length ? ' · At risk — ' + esc(names.join(', ')) : ''}</p>` +
        matrix(c, consumers, consumerFields(next.value));
    }).join('');
  }
  input.oninput = render;
  next.oninput = render;
  render();
}
