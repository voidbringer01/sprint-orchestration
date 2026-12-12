// Wiki port: pages linked to tickets, and publishing pages. Ids are strings, versions numbers, dates ISO, text Markdown.
// search → [{ id, title, url, space }]; page → { id, title, url, version, updated, markdown }; createPage and updatePage →
// { id, title, url, version }. updatePage gets the version it replaces and is a 409 when the page has a newer one.
// test/contracts/wiki.contract.mjs checks an adapter against the shapes. Add a vendor to WIKIS.
import { createConfluence } from './confluence.mjs';

export const WIKI_PORT = ['name', 'stats', 'configured', 'check', 'clearCache', 'pageId', 'search', 'page', 'createPage', 'updatePage'];

export const WIKIS = { confluence: { label: 'Confluence', create: createConfluence } };

/** The adapter for `type`, or null for an unknown type. */
export function createWiki({ type = 'confluence', ...config } = {}) {
  return WIKIS[type]?.create(config) ?? null;
}
