export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  sprint: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="7" rx="1"/>',
  notes: '<path d="M5 3h10l4 4v14H5z"/><path d="M9 12h6M9 16h6M9 8h3"/>',
  agents: '<path d="M4 5h16v11H8l-4 4z"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.7-4.4L4 8M4 13a8 8 0 0 0 14.7 4.4L20 16M4 4v4h4M20 20v-4h-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  spinner: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  retry: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5v.4M12 17h.01"/>',
  pr: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a3 3 0 0 0-3-3h-4M13 4l-2 2 2 2"/>',
  standup: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 14a6 6 0 0 1 3 6"/>',
  review: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  repo: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  live: '<circle cx="12" cy="12" r="2.5"/><path d="M7.1 7.1a7 7 0 0 0 0 9.8M16.9 7.1a7 7 0 0 1 0 9.8"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  experiment: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9"/>',
  usage: '<path d="M5 20V11M11 20V5M17 20v-7M3 20h18"/>',
};

export const icon = (name, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;

export const chip = (text, tone = '') => `<span class="k-chip ${tone}">${esc(text)}</span>`;

export const button = (label, { tone = '', href, act, size = '', attrs = '' } = {}) => href
  ? `<a class="k-btn ${tone} ${size}" href="${esc(href)}" ${attrs}>${esc(label)}</a>`
  : `<button type="button" class="k-btn ${tone} ${size}" ${act ? `data-act="${esc(act)}"` : ''} ${attrs}>${esc(label)}</button>`;

export const card = ({ title, meta = '', action = '', body = '', flush = false }) => `<section class="k-card ${flush ? 'flush' : ''}">
  ${title ? `<div class="k-card-head"><h2>${esc(title)}</h2>${meta ? `<span class="k-meta">${meta}</span>` : ''}${action}</div>` : ''}${body}</section>`;

export const table = (headers, rows) => `<div class="k-table-box"><table class="k-table"><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

export const field = (label, control) => `<label class="k-field">${esc(label)}${control}</label>`;

export const segmented = (name, options, value) => `<div class="k-seg" role="group" aria-label="${esc(name)}">${options.map(([v, l]) =>
  `<button type="button" data-seg="${esc(name)}" data-value="${esc(v)}" aria-pressed="${v === value}">${esc(l)}</button>`).join('')}</div>`;

export const tabs = (items, active) => `<nav class="k-tabs" role="tablist">${items.map(t =>
  `<a role="tab" href="${esc(t.href)}" aria-selected="${t.id === active}">${esc(t.label)}${t.count != null ? ` ${chip(t.count)}` : ''}</a>`).join('')}</nav>`;

export const empty = (title, text = '', action = '') => `<div class="k-empty"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`;

export const skeleton = (rows = 4) => Array.from({ length: rows }, (_, i) => `<div class="k-skel" style="width:${90 - (i % 3) * 18}%"></div>`).join('');

export const unavailable = retryHref => `<div class="k-unavailable">Unavailable${retryHref ? ` · <a href="${esc(retryHref)}" data-retry>retry</a>` : ''}</div>`;

export const ago = iso => {
  if (!iso) return '';
  const m = (Date.now() - new Date(iso)) / 60000;
  return m < 1 ? 'just now' : m < 60 ? `${Math.round(m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const inWords = ms => { const m = (ms - Date.now()) / 60000; return m <= 0 ? 'now' : m < 1 ? 'in under a minute' : `in ${Math.round(m)} min`; };
const errorLine = text => String(text).replace(/\s+/g, ' ').slice(0, 200);

/** The server's automatic checks (scheduler jobs, from /api/polls): when each last ran, runs next, and its last error. */
export const pollTable = polls => table(['Check', 'Status', 'Last run', 'Next run', 'Last error'], polls.map(p => [
  `<b>${esc(p.label)}</b>`,
  !p.enabled ? chip('off') : p.running ? chip('running', 'blue') : p.failing ? chip('failing', 'red') : p.lastAt ? chip('ok', 'green') : chip('not run yet'),
  esc(p.lastAt ? ago(p.lastAt) : '—'),
  esc(p.enabled && !p.running ? inWords(p.nextAt) : '—'),
  p.lastError ? `<span title="${esc(p.lastError)}">${esc(errorLine(p.lastError))}</span> <span class="k-meta">${esc(ago(p.lastErrorAt))}</span>` : '—',
]));

/** The same in one paragraph, only the checks that are on; '' when none is. */
export const pollLine = polls => polls.filter(p => p.enabled).map(p => {
  const last = p.running ? 'running' : p.failing ? `${chip('failing', 'red')} ${esc(errorLine(p.lastError))}` : esc(p.lastAt ? ago(p.lastAt) : 'not run yet');
  return `<span><b>${esc(p.label)}</b> ${last}${p.running ? '' : ` (next ${esc(inWords(p.nextAt))})`}</span>`;
}).join(' · ');

/** Call before a repaint; the result puts the focus back on the same control, or on the one that took its place. */
export function holdFocus(root) {
  const at = document.activeElement;
  if (!at || at === root || !root.contains(at)) return () => {};
  const like = same => [...root.querySelectorAll(at.tagName)].filter(x => same(x) === same(at));
  const exact = x => JSON.stringify([x.id, x.getAttribute('href'), { ...x.dataset }]), kind = x => x.dataset.act;
  const i = like(exact).indexOf(at), j = like(kind).indexOf(at);
  return () => {
    if (at.isConnected || document.activeElement !== document.body) return;
    const near = like(kind);
    (like(exact)[i] ?? near[j] ?? near.at(-1))?.focus({ preventScroll: true });
  };
}

export async function api(path, { method, body } = {}) {
  const post = method === 'POST' || body !== undefined;
  const r = await fetch(path, post
    ? { method: method ?? 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body ?? {}) }
    : undefined);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? `${r.status} ${r.statusText}`), { status: r.status, data });
  return data;
}

/** Element.animate that does nothing when the system asks for less motion; the CSS rule for that does not reach it. */
export const animate = (el, frames, duration, options) => matchMedia('(prefers-reduced-motion: reduce)').matches ? null
  : el.animate(frames, { duration, easing: 'cubic-bezier(.2, .8, .2, 1)', ...options });

export function toast(text, tone = '', undo = null) {
  let box = document.querySelector('.k-toasts');
  if (!box) {
    box = Object.assign(document.createElement('div'), { className: 'k-toasts' });
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  const el = Object.assign(document.createElement('div'), { className: `k-toast ${tone}`, textContent: text });
  if (undo) {
    el.classList.add('undo');
    el.insertAdjacentHTML('beforeend', button('Undo', { size: 'sm' }));
    el.lastChild.onclick = () => { el.remove(); undo(); };
  }
  box.append(el);
  setTimeout(() => el.remove(), tone === 'error' || undo ? 8000 : 4000);
}

export function confirm({ title, body = '', run, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  let d = document.getElementById('k-dialog');
  if (!d) {
    d = Object.assign(document.createElement('dialog'), { id: 'k-dialog', className: 'k-dialog' });
    document.body.append(d);
  }
  d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><div>${body}</div><p class="k-dialog-error" role="alert" hidden></p>
    <div class="k-dialog-actions"><button type="button" class="k-btn" value="cancel">${esc(cancelLabel)}</button>
    <button type="submit" class="k-btn ${danger ? 'danger' : 'primary'}">${esc(confirmLabel)}</button></div></form>`;
  const form = d.querySelector('form'), err = d.querySelector('.k-dialog-error'), ok = form.querySelector('[type=submit]');
  return new Promise(resolve => {
    // Cancel and Esc answer null; a late close event of the previous dialog in this element must not.
    const cancel = () => { if (d.open) d.close(); resolve(null); };
    form.querySelector('[value=cancel]').onclick = cancel;
    d.oncancel = e => { e.preventDefault(); cancel(); };
    form.onsubmit = async e => {
      e.preventDefault();
      ok.disabled = true;
      try {
        const result = await run?.(new FormData(form));
        d.close();
        if (typeof result === 'string') toast(result);
        resolve(result ?? true);
      } catch (x) {
        err.textContent = x.message;
        err.hidden = false;
        ok.disabled = false;
      }
    };
    d.showModal();
  });
}
