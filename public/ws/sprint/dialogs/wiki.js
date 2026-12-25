import { state, esc, ext, md, get, post, dialog, kn } from '../core.js';
import { fld, hint, fail } from './shared.js';

export function wikiLinkDialog(t) {
  const { name, pages } = state.current.wiki;
  const file = `${t.dir}/${t.key}-pages.json`;
  const form = dialog({
    title: `Link a ${name} page · ${t.key}`, confirm: 'Link page',
    body: `${fld(`Search ${esc(name)} <span class="muted">(words, or paste the address of a page)</span>`, '<input name="q" type="search" autocomplete="off" maxlength="500">')}
      <div id="wl-results" class="pick-list" role="radiogroup" aria-label="Pages found" aria-live="polite"></div>
      ${hint(`Saves the page's title and address in <code>${esc(file)}</code>. Nothing changes in ${esc(name)}.`)}`,
    run: async f => {
      if (!f.get('id')) throw new Error('Search and pick a page first.');
      const r = await post('/api/wiki/link', { key: kn(t.key), id: f.get('id') });
      return `Linked ${r.title}`;
    },
  });
  const input = form.elements.q, box = form.querySelector('#wl-results');
  const linked = new Set(pages.map(p => p.id));
  let timer, asked = 0;
  const search = async () => {
    clearTimeout(timer);
    const q = input.value.trim(), turn = ++asked;
    if (q.length < 3) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="muted small">Searching…</p>';
    const html = await state.ctx.api(`/api/wiki/search?q=${encodeURIComponent(q)}`).then(({ results = [] }) => results.map(p => `<label><input type="radio" name="id" value="${esc(p.id)}"
        ${linked.has(p.id) ? 'disabled' : results.length === 1 ? 'checked' : ''}><span><b>${esc(p.title)}</b>
        <span class="muted small">${esc([p.space, linked.has(p.id) && 'already linked'].filter(Boolean).join(' · '))}</span></span></label>`).join('') || '<p class="muted small">No page found.</p>',
      e => `<p class="attn-text small">${esc(e.message)}</p>`);
    if (turn === asked) box.innerHTML = html;
  };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 350); };
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); search(); } };
}

export async function wikiPublishDialog(t, kind) {
  const what = kind === 'release' ? 'release info' : 'test plan';
  const text = kind === 'release' ? t.release : t.testPlan;
  let s;
  try { s = await get(`/api/wiki/publish?key=${kn(t.key)}&kind=${kind}`); } catch (e) { return fail(e); }
  const { name, page } = s;
  dialog({
    title: `${page ? 'Update' : 'Publish'} ${what} ${page ? 'on' : 'to'} ${name} · ${t.key}`, confirm: page ? 'Replace page' : 'Create page', danger: !!page?.edited,
    body: `${page ? `<p>Replaces the whole content of ${ext(page.url, esc(page.title))}, version ${page.version}.</p>` : ''}
      ${page?.edited ? `<p class="hint attn-text" role="alert">Someone edited this page in ${esc(name)} after HQ published it. Replacing it removes those edits from the page; they stay in its version history.</p>` : ''}
      ${fld('Page title', `<input name="title" required maxlength="255" value="${esc(page?.title ?? `${t.key} ${what}: ${t.title}`.slice(0, 255))}">`)}
      ${page ? '' : `<div class="dgrid two">${fld('Space key', `<input name="space" required value="${esc(s.space)}" placeholder="e.g. TEAM">`)}
        ${fld('Parent page <span class="muted">(address or id)</span>', `<input name="parent" value="${esc(s.parent)}" placeholder="empty: no parent page">`)}</div>`}
      <div class="md quote" tabindex="0" aria-label="Page content">${md(text)}</div>
      ${hint(`Published as you, for everyone who can see ${page ? 'that page' : 'that space'}. Never put a secret value in it. Links to files of this workspace become plain text.`)}`,
    run: async f => {
      const r = await post('/api/wiki/publish', { key: kn(t.key), kind, id: page?.id ?? null, version: page?.version, title: f.get('title'), markdown: text, space: f.get('space'), parent: f.get('parent') });
      return `${r.created ? 'Published' : 'Updated'}: ${r.title}`;
    },
  });
}

export function wikiUnlinkDialog(t, id) {
  const page = state.current.wiki.pages.find(p => p.id === id);
  dialog({
    title: `Unlink page · ${t.key}`, confirm: 'Unlink',
    body: `<p>Removes <b>${esc(page.title)}</b> from this ticket (<code>${esc(t.dir)}/${esc(t.key)}-pages.json</code>). The page itself stays in ${esc(state.current.wiki.name)}.${page.kind ? ' Publishing again then makes a new page, which needs another title while this one exists.' : ''}</p>`,
    run: async () => { await post('/api/wiki/unlink', { key: kn(t.key), id }); return `Unlinked ${page.title}`; },
  });
}
