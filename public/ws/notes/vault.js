import { esc, button, chip, empty, field, ago } from '../../ui/kit.js';

document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/ws/notes/vault.css' }));

const API = '/api/notes/vault';
const REVEAL_MS = 10_000;
const MASK = '••••••••••';
let last = null;

const call = (ctx, sub = '', body) => ctx.api(`${API}${sub}`, body === undefined ? undefined : { body });
const load = async ctx => last = await call(ctx);
const minutesLeft = s => Math.max(0, Math.ceil((Date.parse(s.lockAt) - Date.now()) / 60000));
const lockText = s => s.locked ? 'Locked' : `Locked again in ${minutesLeft(s)} min`;
const safeUrl = u => /^https?:\/\//i.test(u) ? u : '';

async function unlock(ctx) {
  return ctx.confirm({
    title: 'Unlock the vault?',
    body: `<p>Decrypts <code class="v-path">${esc(last?.path ?? 'vault.bin')}</code> for your Windows user (DPAPI). Values still leave it only on Reveal or Copy; it locks again after ${Math.round((last?.idleMs ?? 300000) / 60000)} min without use.</p>`,
    confirmLabel: 'Unlock',
    run: async () => { last = await call(ctx, '/unlock', {}); },
  });
}

async function copy(ctx, entry) {
  try {
    const r = await call(ctx, '/copy', { id: entry.id });
    ctx.toast(`Copied ${entry.name}. The clipboard clears in ${r.clearsInS} s.`);
  } catch (e) { ctx.toast(e.status === 423 ? 'Vault is locked: unlock it first.' : e.message, 'error'); }
}

const editBody = e => `<div class="v-form">
  ${field('Name', `<input name="name" required maxlength="200" value="${esc(e?.name)}" autocomplete="off">`)}
  ${field('User', `<input name="user" maxlength="200" value="${esc(e?.user)}" autocomplete="off">`)}
  ${field(e ? 'New value (empty keeps the current one)' : 'Value', `<input name="value" type="password" maxlength="10000" autocomplete="new-password" spellcheck="false">`)}
  ${field('URL', `<input name="url" maxlength="1000" value="${esc(e?.url)}" autocomplete="off">`)}
  ${field('Tags (comma separated)', `<input name="tags" value="${esc(e?.tags?.join(', '))}" autocomplete="off">`)}
  ${field('Notes (not secret)', `<textarea name="notes" rows="3" maxlength="5000">${esc(e?.notes)}</textarea>`)}
  <p class="k-meta">Saved encrypted to the vault file; nothing else is written.</p></div>`;

const edit = (ctx, entry, done) => ctx.confirm({
  title: entry ? `Edit ${entry.name}` : 'Add secret',
  body: editBody(entry),
  confirmLabel: 'Save to vault',
  run: async fd => {
    await call(ctx, '/save', { id: entry?.id, ...Object.fromEntries(['name', 'user', 'value', 'url', 'tags', 'notes'].map(k => [k, fd.get(k)])) });
    done();
    return `Saved ${fd.get('name')}.`;
  },
});

const remove = (ctx, entry, done) => ctx.confirm({
  title: `Delete ${entry.name}?`,
  body: '<p>Removes it from the vault file. Undo works until the vault locks again.</p>',
  confirmLabel: 'Delete', danger: true,
  run: async () => { await call(ctx, '/delete', { id: entry.id }); done(); return `Deleted ${entry.name}.`; },
});

const restore = (ctx, entry, done) => ctx.confirm({
  title: `Restore ${entry.name}?`,
  body: '<p>Writes it back to the vault file.</p>',
  confirmLabel: 'Restore',
  run: async () => { await call(ctx, '/undo', { id: entry.id }); done(); return `Restored ${entry.name}.`; },
});

const row = (e, { compact, current }) => `<div class="k-list-row v-row ${e.id === current ? 'is-current' : ''}" data-id="${esc(e.id)}"
  data-find="${esc([e.name, e.user, e.url, ...(e.tags ?? [])].join(' ').toLowerCase())}">
  <div class="k-grow">
    <div class="k-title">${esc(e.name)}</div>
    <div class="v-sub"><span class="mono">${esc(e.user || '—')} · <span class="v-val">${e.hasValue ? MASK : 'no value'}</span></span>
      ${compact ? '' : `${(e.tags ?? []).map(t => chip(t)).join('')}${safeUrl(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.url)}</a>` : ''}`}</div>
    ${compact || !e.notes ? '' : `<div class="v-notes">${esc(e.notes)}</div>`}
  </div>
  <div class="v-actions">
    ${e.hasValue ? button('Reveal', { act: 'reveal', size: 'sm', attrs: `aria-label="Reveal ${esc(e.name)}"` }) + button('Copy', { act: 'copy', size: 'sm', tone: 'accent', attrs: `aria-label="Copy ${esc(e.name)}"` }) : ''}
    ${compact ? '' : button('Edit', { act: 'edit', size: 'sm' }) + button('Delete', { act: 'delete', size: 'sm', tone: 'danger' })}
  </div></div>`;

function render(el, ctx, opts) {
  const s = last;
  const repaint = () => load(ctx).then(() => render(el, ctx, opts), e => ctx.toast(e.message, 'error'));
  const entries = opts.ids?.length ? s.entries.filter(e => opts.ids.includes(e.id)) : s.entries;
  const head = `<div class="k-card-head"><h2>Vault</h2><span class="k-meta v-lock" aria-live="polite">${lockText(s)}</span></div>`;
  let body;
  if (s.locked) {
    body = `<div class="v-locked"><p>${opts.compact ? 'Locked.' : 'The vault is locked. Unlocking decrypts it for your Windows user; nothing is shown until you Reveal or Copy.'}</p>
      ${button('Unlock', { act: 'unlock', tone: 'primary', size: opts.compact ? 'sm' : '' })}</div>`;
  } else {
    const search = opts.compact ? '' : `<label class="v-search"><span class="sr-only">Search the vault</span>
      <input type="search" placeholder="Search names, users, tags" autocomplete="off" value="${esc(opts.query ?? '')}"></label>`;
    const deleted = !opts.compact && s.deleted.length ? `<div class="v-deleted" role="status">${s.deleted.map(e =>
      `<span>Deleted ${esc(e.name)} · <button type="button" class="v-link" data-act="undo" data-id="${esc(e.id)}">Undo</button></span>`).join('')}</div>` : '';
    body = `${search}${deleted}<div class="v-rows">${entries.map(e => row(e, opts)).join('')
      || empty(opts.ids?.length ? 'Entry not in the vault' : 'No secrets yet', opts.compact ? '' : 'Add the logins and tokens you copy every day.')}</div>
      <p class="v-none k-meta" hidden>No match.</p>`;
  }
  const cardHtml = `<section class="k-card flush v-card ${opts.compact ? 'compact' : ''}">${head}${body}</section>`;
  el.innerHTML = opts.compact ? cardHtml : `<div class="k-page">
    <div class="k-page-head"><div><h1>Vault</h1><p>Encrypted on this PC for your Windows user · values leave only on Reveal or Copy</p></div>
      <div class="k-row">${s.locked ? '' : button('Lock now', { act: 'lock' })}${button('Add secret', { act: 'add', tone: 'primary' })}</div></div>
    ${cardHtml}</div>`;

  const input = el.querySelector('.v-search input');
  const filter = () => {
    const q = (opts.query = input.value).trim().toLowerCase();
    let shown = 0;
    for (const r of el.querySelectorAll('.v-row')) {
      r.hidden = !!q && !r.dataset.find.includes(q);
      if (!r.hidden) shown++;
    }
    el.querySelector('.v-none').hidden = shown > 0 || !q;
  };
  input?.addEventListener('input', filter);
  if (input?.value) filter();
  setTimeout(() => el.querySelector('.is-current')?.scrollIntoView({ block: 'center' }));

  el.onclick = async ev => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const id = b.dataset.id ?? b.closest('[data-id]')?.dataset.id;
    const entry = s.entries.find(e => e.id === id) ?? s.deleted.find(e => e.id === id);
    const act = b.dataset.act;
    if (act === 'unlock') { if (await unlock(ctx)) render(el, ctx, opts); return; }
    if (act === 'lock') { last = await call(ctx, '/lock', {}); render(el, ctx, opts); return; }
    if (act === 'add' && s.locked) { if (await unlock(ctx)) edit(ctx, null, repaint); return; }
    if (act === 'add') return edit(ctx, null, repaint);
    if (act === 'copy') return copy(ctx, entry);
    if (act === 'edit') return edit(ctx, entry, repaint);
    if (act === 'delete') return remove(ctx, entry, repaint);
    if (act === 'undo') return restore(ctx, entry, repaint);
    if (act === 'reveal') {
      const val = b.closest('.v-row').querySelector('.v-val');
      if (b.dataset.shown) { val.textContent = MASK; delete b.dataset.shown; b.textContent = 'Reveal'; return; }
      try {
        val.textContent = (await call(ctx, '/reveal', { id })).value;
        b.dataset.shown = '1';
        b.textContent = 'Hide';
        setTimeout(() => { val.textContent = MASK; delete b.dataset.shown; b.textContent = 'Reveal'; }, REVEAL_MS);
      } catch (e) {
        if (e.status === 423) repaint(); else ctx.toast(e.message, 'error');
      }
    }
  };

  clearInterval(el.vaultTick);
  if (!s.locked) el.vaultTick = setInterval(() => {
    if (!el.isConnected || ctx.stale?.()) return clearInterval(el.vaultTick);
    if (Date.parse(s.lockAt) <= Date.now()) return repaint();
    const lock = el.querySelector('.v-lock');
    if (lock) lock.textContent = lockText(s);
  }, 15_000);
}

async function mount(el, ctx, opts) {
  try {
    await load(ctx);
    if (!ctx.stale?.()) render(el, ctx, opts);
  } catch (e) {
    if (ctx.stale?.()) return;
    el.innerHTML = `${opts.compact ? '' : '<div class="k-page">'}<section class="k-card">${empty('Vault unavailable', e.message)}</section>${opts.compact ? '' : '</div>'}`;
  }
}

export const page = (el, params, ctx) => mount(el, ctx, { current: params?.[0] });

export const card = (el, ctx, ids) => mount(el, ctx, { compact: true, ids });

export async function commands(ctx) {
  const s = await load(ctx).catch(() => null);
  if (!s) return [];
  if (s.locked) return [{ label: 'Unlock vault', hint: `${lockText(s)} · Notes`, run: async () => { if (await unlock(ctx)) ctx.go('#/notes/vault'); } }];
  return s.entries.filter(e => e.hasValue).map(e => ({ label: `Copy secret ${e.name}`, hint: [e.user, `updated ${ago(e.updatedAt)}`].filter(Boolean).join(' · '), run: () => copy(ctx, e) }));
}
