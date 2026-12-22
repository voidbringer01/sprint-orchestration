import { esc } from '../ui/kit.js';

export const crumbs = (parents, title) => [
  ...parents.map(p => `<a href="${esc(p.href)}" title="${esc(p.label)}">${esc(p.label)}</a>`),
  `<span class="title" aria-current="page" title="${esc(title)}">${esc(title)}</span>`,
].join('<span aria-hidden="true">/</span>');
