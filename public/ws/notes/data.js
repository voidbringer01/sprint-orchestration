import { api, esc } from '../../ui/kit.js';
import { isOn } from '../../shell/features.js';
import { isOpen, planField, planBucket, todayStr } from './model.js';

export const S = { data: null, mods: null, rerender: null, deleted: null };

export async function load(force = false) {
  if (!S.data || force) S.data = await api('/api/notes/state');
  return S.data;
}

export const mods = () => (S.mods ??= Promise.all(['util', 'scheduler', 'session', 'markdown'].map(m => import(`./core/${m}.js`)))
  .then(([util, scheduler, session, markdown]) => ({ util, scheduler, session, markdown }))
  .catch(e => { S.mods = null; throw e; }));

export async function call(channel, ...args) {
  const r = await api(`/api/notes/${channel}`, { body: { args } });
  S.data = r.state;
  return r.result;
}

export function write(ctx, { title, lines, label = 'Save', danger = false }, channel, ...args) {
  const shown = (Array.isArray(lines) ? lines : [lines]).filter(l => l != null).join('\n');
  const done = ctx.confirm({
    title, confirmLabel: label, danger, run: () => call(channel, ...args),
    body: `<p class="k-meta">Writes to the notes data folder (${esc(S.data?.dataDir ?? '')}):</p><pre>${esc(shown)}</pre>`,
  });
  document.querySelector('#k-dialog [type=submit]')?.focus();
  return done.then(r => { if (r) { ctx.refreshMenu(); S.rerender?.(); } return r; });
}

export const colls = () => S.data?.collections ?? [];
export const collOf = id => colls().find(c => c.id === id);
export const itemsOf = id => S.data?.items?.[id] ?? [];
export const primaryOf = c => c.fields.find(f => f.primary) ?? c.fields[0];
export const titleOf = (c, i) => i.values[primaryOf(c).id] || 'Untitled';
export const statusOf = c => c.fields.find(f => f.type === 'status');
export const openItems = c => itemsOf(c.id).filter(i => isOpen(c, i));
export const overdueCount = c => {
  const f = planField(c);
  return f ? openItems(c).filter(i => planBucket(i.values[f.id]) === 'overdue').length : 0;
};
export const todayCount = c => {
  const f = planField(c);
  return f ? openItems(c).filter(i => ['today', 'overdue'].includes(planBucket(i.values[f.id]))).length : openItems(c).length;
};
export const defaultList = () => collOf('todo') ?? colls().find(c => c.kind === 'list') ?? colls()[0];
export const itemHref = (c, i) => c.kind === 'learning' ? `#/notes/learn/${c.id}/${i.id}` : `#/notes/list/${c.id}/${i.id}`;
export const collHref = c => c.kind === 'learning' ? `#/notes/learn/${c.id}` : `#/notes/list/${c.id}`;
export { todayStr };


export async function copy(text, what, toast) {
  await navigator.clipboard.writeText(text);
  toast(`${what} copied.`);
}

const vault = ctx => isOn(ctx.settings, 'vault') ? import('./vault.js').catch(() => null) : Promise.resolve(null);
export async function vaultCard(el, ctx) {
  const m = await vault(ctx);
  if (!m?.card || !el) return;
  el.hidden = false;
  await m.card(el, ctx);
}
export async function vaultPage(el, params, ctx) {
  const m = await vault(ctx);
  if (m?.page) return m.page(el, params, ctx);
  el.innerHTML = `<div class="k-page"><div class="k-empty"><h2>The Vault is turned off</h2><p>Turn it on in Settings (Workspaces → Vault).</p></div></div>`;
}
export const vaultCommands = async ctx => (await vault(ctx))?.commands?.(ctx) ?? [];
