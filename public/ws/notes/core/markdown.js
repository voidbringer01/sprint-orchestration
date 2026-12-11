// Markdown -> elements, built through `h` (Preact's h in the app, a stub in tests).
// Nothing is ever parsed as HTML: raw HTML inside a note comes out as visible text.
import { lexer } from './marked.js';

const SAFE_LINK = /^(https?:|mailto:|msteams:|tel:|file:\/\/|www\.|[a-zA-Z]:[\\/]|\\\\)/i;
export const isSafeLink = (href) => SAFE_LINK.test(String(href ?? '').trim());

export function renderMarkdown(text, h, onLink = () => {}) {
  const inline = (tokens = []) =>
    tokens.map((t) => {
      switch (t.type) {
        case 'strong':
          return h('strong', null, inline(t.tokens));
        case 'em':
          return h('em', null, inline(t.tokens));
        case 'del':
          return h('del', null, inline(t.tokens));
        case 'codespan':
          return h('code', null, t.text);
        case 'br':
          return h('br', null);
        case 'link': {
          if (!isSafeLink(t.href)) return inline(t.tokens);
          const onClick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            onLink(t.href);
          };
          return h('a', { href: '#', title: t.href, onClick }, inline(t.tokens));
        }
        case 'image':
          return t.text || t.href;
        case 'text':
          return t.tokens ? inline(t.tokens) : t.text;
        default:
          // html, escape and anything unknown: shown as written.
          return t.text ?? t.raw ?? '';
      }
    });

  const cell = (tag) => (c) => h(tag, c.align ? { style: `text-align:${c.align}` } : null, inline(c.tokens));

  const listItem = (tokens = []) =>
    tokens.map((t) => {
      if (t.type === 'checkbox') return h('input', { type: 'checkbox', checked: !!t.checked, disabled: true });
      if (t.type === 'text') return h('span', null, t.tokens ? inline(t.tokens) : t.text);
      return block([t]);
    });

  const block = (tokens = []) =>
    tokens.map((t) => {
      switch (t.type) {
        case 'space':
          return null;
        case 'heading':
          // The page already has an h1 and h2; note headings start at h3.
          return h(`h${Math.min(t.depth + 2, 6)}`, null, inline(t.tokens));
        case 'paragraph':
          return h('p', null, inline(t.tokens));
        case 'text':
          return h('p', null, t.tokens ? inline(t.tokens) : t.text);
        case 'blockquote':
          return h('blockquote', null, block(t.tokens));
        case 'code':
          return h('pre', null, h('code', t.lang ? { 'data-lang': t.lang } : null, t.text));
        case 'hr':
          return h('hr', null);
        case 'list':
          return h(
            t.ordered ? 'ol' : 'ul',
            t.ordered && Number.isInteger(t.start) && t.start !== 1 ? { start: t.start } : null,
            t.items.map((item) => h('li', null, listItem(item.tokens))),
          );
        case 'table':
          return h(
            'table',
            null,
            h('thead', null, h('tr', null, t.header.map(cell('th')))),
            h('tbody', null, t.rows.map((row) => h('tr', null, row.map(cell('td'))))),
          );
        default:
          return h('p', null, t.text ?? t.raw ?? '');
      }
    });

  const source = typeof text === 'string' ? text : '';
  if (!source.trim()) return [];
  try {
    return block(lexer(source, { gfm: true })).filter(Boolean);
  } catch {
    return [h('p', null, source)];
  }
}
