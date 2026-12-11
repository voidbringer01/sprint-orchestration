import { esc } from '../../ui/kit.js';
import { call, write, mods, S } from './data.js';

const OPTION_TYPES = new Set(['status', 'select']);
const optionsText = f => (f.options ?? []).map(o => `${o.label}${o.closed ? '*' : ''}`).join(', ');

function fieldRow(f, types) {
  const primary = !!f.primary;
  return `<li class="nt-sf" data-fid="${esc(f.id ?? '')}">
    <input class="nt-input" data-k="name" value="${esc(f.name ?? '')}" aria-label="Field name" required>
    <select class="nt-input" data-k="type" aria-label="Field type" ${primary ? 'disabled' : ''}>${types.map(t => `<option value="${t.id}" ${t.id === f.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
    <input class="nt-input" data-k="options" value="${esc(optionsText(f))}" placeholder="Options: Open, Done*" aria-label="Options, * = closed" ${OPTION_TYPES.has(f.type) ? '' : 'hidden'}>
    <label class="nt-sel"><input type="checkbox" data-k="show" ${f.showInList ? 'checked' : ''} ${primary ? 'disabled' : ''}> in list</label>
    <span class="nt-sf-btns"><button type="button" class="k-btn sm icon" data-mv="-1" aria-label="Move up">↑</button><button type="button" class="k-btn sm icon" data-mv="1" aria-label="Move down">↓</button>
    ${primary ? '' : '<button type="button" class="k-btn sm icon danger" data-rm aria-label="Remove field">×</button>'}</span></li>`;
}

function readFields(c, box) {
  return [...box.querySelectorAll('.nt-sf')].map(li => {
    const old = c.fields.find(f => f.id === li.dataset.fid);
    const get = k => li.querySelector(`[data-k="${k}"]`);
    const type = old?.primary ? 'text' : get('type').value;
    const field = { ...old, name: get('name').value.trim(), type, showInList: get('show').checked || !!old?.primary };
    if (!old) delete field.id;
    if (OPTION_TYPES.has(type)) field.options = get('options').value.split(',').map(s => s.trim()).filter(Boolean).map(label => {
      const closed = label.endsWith('*'), text = label.replace(/\*$/, '').trim();
      const prev = old?.options?.find(o => o.label.toLowerCase() === text.toLowerCase());
      return { ...prev, label: text, closed };
    });
    else delete field.options;
    return field;
  });
}

const kindName = c => c.kind === 'topic' ? 'topic' : c.kind === 'learning' ? 'track' : 'list';

export function deleteCollection(ctx, c) {
  const n = S.data.items[c.id]?.length ?? 0;
  return write(ctx, { title: `Delete ${kindName(c)} ${c.name}`, lines: [`${c.name} with ${n} ${n === 1 ? 'entry' : 'entries'} moves to .trash/collections in the data folder (restore it from there by hand).`], label: 'Delete', danger: true }, 'collection:delete', c.id)
    .then(r => { if (r) ctx.go('#/notes/list'); return r; });
}

export async function structureDialog(ctx, c) {
  const types = (await mods()).util.FIELD_TYPES;
  const done = ctx.confirm({
    title: `Structure of ${c.name}`, confirmLabel: 'Save structure',
    body: `<p class="k-meta">Saved to collections/${esc(c.id)}/collection.json. Changing a type converts existing values; removing a field drops its values.</p>
      <label class="k-field">Name<input data-cname value="${esc(c.name)}" maxlength="80"></label>
      <ol class="nt-sfs">${c.fields.map(f => fieldRow(f, types)).join('')}</ol>
      <div class="k-row"><button type="button" class="k-btn sm" data-add-field>+ Add field</button><span class="grow"></span>
      <button type="button" class="k-btn sm danger" data-del-coll>Delete ${kindName(c)}…</button></div>`,
    run: () => {
      const box = document.querySelector('#k-dialog');
      return call('collection:update', c.id, { name: box.querySelector('[data-cname]').value, fields: readFields(c, box) });
    },
  });
  const box = document.querySelector('#k-dialog');
  box.querySelector('[data-add-field]').onclick = () => box.querySelector('.nt-sfs').insertAdjacentHTML('beforeend', fieldRow({ name: '', type: 'text' }, types));
  box.querySelector('form').addEventListener('change', e => {
    if (e.target.dataset.k === 'type') e.target.closest('.nt-sf').querySelector('[data-k="options"]').hidden = !OPTION_TYPES.has(e.target.value);
  });
  box.querySelector('.nt-sfs').addEventListener('click', e => {
    const li = e.target.closest('.nt-sf');
    if (e.target.closest('[data-rm]')) li.remove();
    const mv = e.target.closest('[data-mv]')?.dataset.mv;
    if (mv === '-1' && li.previousElementSibling) li.previousElementSibling.before(li);
    if (mv === '1' && li.nextElementSibling) li.nextElementSibling.after(li);
  });
  box.querySelector('[data-del-coll]').onclick = () => {
    box.close();
    deleteCollection(ctx, c);
  };
  if (await done) { ctx.refreshMenu(); S.rerender?.(); }
}
