import { esc } from '../ui/kit.js';

export const crumbs = (parents, title, copy = false) => [
  ...parents.map(p => `<a href="${esc(p.href)}" title="${esc(p.label)}">${esc(p.label)}</a>`),
  copy ? `<button type="button" class="title" aria-current="page" data-copy-id title="Copy ${esc(title)}" aria-label="Copy ${esc(title)}">${esc(title)}</button>` :
    `<span class="title" aria-current="page" title="${esc(title)}">${esc(title)}</span>`,
].join('<span aria-hidden="true">/</span>');

/** Carry the originating list through detail tabs and browser history. */
export function detailParent(previous, ws, detailId, saved) {
  if (saved !== undefined) return saved;
  if (previous?.detailId === detailId) return previous.parent;
  if (!previous?.list) return null;
  if (ws === 'product') return previous.ws === 'product' ? previous.list : null;
  return ['sprint', 'today', 'agents', 'product'].includes(previous.ws) ? previous.list : null;
}
