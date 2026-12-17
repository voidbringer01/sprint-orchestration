import { button, card, esc, field } from '../../ui/kit.js';
import today from '../today/index.js';

// Temporary until Product owns saved ideas. Never persist draft text or send it to the tracker.
const draft = { text: '', key: '' };
export const hasSource = key => !!draft.text.trim() && draft.key === key;

function draftPage(el, _params, ctx) {
  const link = ctx.both ? field('Existing tracker key', `<input id="product-key" value="${esc(draft.key)}" placeholder="${esc(ctx.settings.instance.projectKey)}-123">`) +
    button('Open in Development', { act: 'open-ticket' }) : '';
  el.innerHTML = `<div class="k-page">
    <div class="k-page-head"><div><h1>Working draft</h1><p>Kept in this tab while you switch workspaces. Reloading clears it.</p></div></div>
    ${card({ title: 'Product notes', body: field('What problem are you solving?', `<textarea rows="6">${esc(draft.text)}</textarea>`) + link })}
    </div>`;
  el.querySelector('textarea').oninput = e => { draft.text = e.target.value; };
  if (!ctx.both) return;
  el.querySelector('#product-key').oninput = e => { draft.key = e.target.value.trim().toUpperCase(); };
  el.querySelector('[data-act=open-ticket]').onclick = async () => {
    if (!draft.key) return ctx.toast('Enter a tracker key.', 'error');
    try {
      const ticket = await ctx.api('/api/product/ticket/' + encodeURIComponent(draft.key));
      if (!ctx.stale() && ticket.key === draft.key) ctx.openTicket(ticket);
    } catch (e) { if (!ctx.stale()) ctx.toast(e.message, 'error'); }
  };
}

export default {
  id: 'product', title: 'Product', icon: 'today',
  context: ctx => ctx.settings.instance.projectKey,
  primary: { href: '#/product/draft', label: 'Working draft' },
  commands: ctx => [{ label: 'Working draft', run: () => ctx.go('#/product/draft') }],
  menu: ctx => [{ label: 'Focus', items: [
    { label: 'Today', href: '#/product' },
    { label: 'Waiting on me', href: '#/product/waiting', count: ctx.today?.waiting.length || null },
  ] }],
  pages: { ...today.pages, draft: draftPage },
  pageTitles: { ...today.pageTitles, home: 'Today', draft: 'Working draft' },
};
