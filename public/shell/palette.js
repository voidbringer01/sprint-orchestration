import { esc } from '../ui/kit.js';

const $ = s => document.querySelector(s);
const pal = { items: [], shown: [], sel: 0 };

function paint() {
  const q = $('#pq').value.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  pal.shown = pal.items.filter(i => words.every(w => `${i.label} ${i.hint ?? ''} ${i.kind}`.toLowerCase().includes(w)))
    .sort((a, b) => b.label.toLowerCase().startsWith(q) - a.label.toLowerCase().startsWith(q))
    .slice(0, 60);
  pal.sel = 0;
  $('#pl').innerHTML = pal.shown.map((i, k) => `<li role="option" id="po${k}" aria-selected="${k === 0}" data-k="${k}">
      <span class="kind">${esc(i.kind)}</span><span>${esc(i.label)}</span>${i.hint ? `<span class="hint">${esc(i.hint)}</span>` : ''}</li>`).join('')
    || '<li class="empty">Nothing matches.</li>';
  $('#pq').setAttribute('aria-activedescendant', pal.shown.length ? 'po0' : '');
}

function move(by) {
  if (!pal.shown.length) return;
  pal.sel = (pal.sel + by + pal.shown.length) % pal.shown.length;
  $('#pl').querySelectorAll('li').forEach((li, k) => li.setAttribute('aria-selected', k === pal.sel));
  $(`#po${pal.sel}`).scrollIntoView({ block: 'nearest' });
  $('#pq').setAttribute('aria-activedescendant', `po${pal.sel}`);
}

function run(k = pal.sel) {
  const item = pal.shown[k];
  if (!item) return;
  $('#palette').close();
  item.run();
}

export function setupPalette(items) {
  const open = async () => {
    if ($('#palette').open) return;
    pal.items = await items();
    $('#pq').value = '';
    paint();
    $('#palette').showModal();
    $('#pq').focus();
  };
  $('#pq').addEventListener('input', paint);
  $('#pq').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter') { e.preventDefault(); run(); }
  });
  $('#pl').addEventListener('click', e => { const li = e.target.closest('li[data-k]'); if (li) run(Number(li.dataset.k)); });
  $('#palette').addEventListener('click', e => { if (e.target === $('#palette')) $('#palette').close(); });
  addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').open ? $('#palette').close() : open(); }
  });
  $('#crumb').onclick = open;
}
