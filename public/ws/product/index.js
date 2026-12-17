import { button, card, esc, field } from '../../ui/kit.js';
import { ideaPage, inbox, questions, tickets } from './pages.js';
import today from '../today/index.js';

const draft = { title: '', source: '', text: '', key: '' };
export const hasSource = key => !!draft.text.trim() && draft.key === key;

function draftPage(el, _params, ctx) {
  const link = ctx.both ? field('Existing tracker key', `<input id="product-key" value="${esc(draft.key)}" placeholder="${esc(ctx.settings.instance.projectKey)}-123">`) +
    button('Open in Development', { act: 'open-ticket' }) : '';
  el.innerHTML = `<div class="k-page">
    <div class="k-page-head"><div><h1>New idea</h1><p>Unsaved text stays here while you switch workspaces. Save to keep it after reload.</p></div></div>
    ${card({ title: 'Customer request', body: '<div class="idea-form">' +
      field('Title', `<input id="idea-title" value="${esc(draft.title)}">`) +
      field('Source (optional)', `<input id="idea-source" value="${esc(draft.source)}" placeholder="Support email or conversation link">`) +
      field('Evidence', `<textarea rows="8" placeholder="Paste the original request or chat thread">${esc(draft.text)}</textarea>`) +
      button('Save idea', { act: 'save-idea', tone: 'primary' }) + '</div>' })}
    ${link ? card({ title: 'Look up an existing ticket', body: link }) : ''}
    </div>`;
  el.querySelector('textarea').oninput = e => { draft.text = e.target.value; };
  for (const key of ['title', 'source']) el.querySelector('#idea-' + key).oninput = e => { draft[key] = e.target.value; };
  el.querySelector('[data-act=save-idea]').onclick = async () => {
    const result = await ctx.confirm({
      title: 'Save idea to Inbox', confirmLabel: 'Save idea',
      body: `<p>Save a Markdown file in product/ideas/</p><strong>${esc(draft.title)}</strong><p>${esc(draft.source)}</p><div class="idea-text">${esc(draft.text)}</div>`,
      run: () => ctx.api('/api/product/ideas', { body: { title: draft.title, evidence: draft.text, source: draft.source } }),
    });
    if (!result) return;
    Object.assign(draft, { title: '', text: '', source: '', key: '' });
    ctx.go('#/product/idea/' + result.id);
    ctx.refreshToday();
  };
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
  primary: { href: '#/product/draft', label: 'New idea' },
  commands: ctx => [{ label: 'New idea', run: () => ctx.go('#/product/draft') }],
  menu: ctx => [{ label: 'Focus', items: [
    { label: 'Today', href: '#/product' },
    { label: 'Inbox', href: '#/product/inbox' },
    { label: 'Questions', href: '#/product/questions' },
    { label: 'Tickets', href: '#/product/tickets' },
    { label: 'Waiting on me', href: '#/product/waiting', count: ctx.today?.waiting.length || null },
  ] }],
  pages: { ...today.pages, inbox, questions, tickets, idea: ideaPage, draft: draftPage },
  pageTitles: { ...today.pageTitles, home: 'Today', inbox: 'Inbox', questions: 'Questions', tickets: 'Tickets', idea: 'Idea', draft: 'New idea' },
};
