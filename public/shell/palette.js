import { esc, toast } from '../ui/kit.js';

const $ = s => document.querySelector(s);
const pal = { items: [], shown: [], sel: 0 };

/** The entries a query matches; tickets opened lately lead the empty list, and with a query their normal entries are enough. */
export function pick(items, query) {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [...items.filter(i => i.recent), ...items.filter(i => !i.recent)].slice(0, 60);
  return items.filter(i => !i.recent && words.every(w => `${i.label} ${i.hint ?? ''} ${i.kind}`.toLowerCase().includes(w)))
    .sort((a, b) => b.label.toLowerCase().startsWith(q) - a.label.toLowerCase().startsWith(q))
    .slice(0, 60);
}

function paint(results = [], status = '', keepSelection = false) {
  pal.shown = pick(pal.items, $('#pq').value);
  const local = pal.shown.length;
  pal.shown.push(...results);
  if (!keepSelection || pal.sel >= pal.shown.length) pal.sel = 0;
  $('#pl').innerHTML = pal.shown.map((i, k) => `${k === local ? '<li role="presentation" class="search-heading">Search</li>' : ''}<li role="option" id="po${k}" aria-selected="${k === pal.sel}" data-k="${k}">
      <span class="kind">${esc(i.kind)}</span><span>${esc(i.label)}</span>${i.hint ? `<span class="hint">${esc(i.hint)}</span>` : ''}</li>`).join('')
    + (status ? `<li class="empty" role="status">${esc(status)}</li>` : '') || '<li class="empty">Nothing matches.</li>';
  $('#pq').setAttribute('aria-activedescendant', pal.shown.length ? `po${pal.sel}` : '');
}

function move(by) {
  if (!pal.shown.length) return;
  pal.sel = (pal.sel + by + pal.shown.length) % pal.shown.length;
  $('#pl').querySelectorAll('li[data-k]').forEach((li, k) => li.setAttribute('aria-selected', k === pal.sel));
  $(`#po${pal.sel}`).scrollIntoView({ block: 'nearest' });
  $('#pq').setAttribute('aria-activedescendant', `po${pal.sel}`);
}

function run(k = pal.sel) {
  const item = pal.shown[k];
  if (!item) return;
  $('#palette').close();
  if (item.link) {
    if (location.hash === item.link) dispatchEvent(new Event('hashchange'));
    else location.hash = item.link;
    if (item.kind === 'Session' || item.kind === 'Code') toast(`${item.hint} · ${item.label}`);
  } else item.run();
}

export function setupPalette(items, workspace) {
  const open = async () => {
    if (document.querySelector('dialog[open]')) return;
    const mode = workspace();
    const entries = await items();
    if (mode !== workspace() || document.querySelector('dialog[open]')) return;
    pal.items = entries;
    $('#pq').value = '';
    paint();
    $('#palette').showModal();
    $('#pq').focus();
  };
  let timer, request;
  const cancel = () => { clearTimeout(timer); request?.abort(); };
  $('#palette').addEventListener('close', cancel);
  $('#pq').addEventListener('input', () => {
    cancel();
    const q = $('#pq').value.trim();
    if (q.length < 2) return paint();
    if (q.length > 160) return paint([], 'Search for up to 160 characters.');
    paint([], 'Searching…');
    const { signal } = request = new AbortController();
    timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q, workspace: workspace(), sprint: $('#sprint')?.value || '' });
        const res = await fetch(`/api/search?${params}`, { signal });
        if (!res.ok) throw new Error();
        const { results } = await res.json();
        if (!signal.aborted) paint(results, '', true);
      } catch {
        if (!signal.aborted) paint([], 'Search unavailable.', true);
      }
    }, 250);
  });
  $('#pq').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter') { e.preventDefault(); run(); }
  });
  $('#pl').addEventListener('click', e => { const li = e.target.closest('li[data-k]'); if (li) run(Number(li.dataset.k)); });
  $('#palette').addEventListener('click', e => { if (e.target === $('#palette')) $('#palette').close(); });
  addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('#palette').open) $('#palette').close();
      else open();
    }
  });
  $('#crumb').onclick = open;
}
