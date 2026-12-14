// Pages keep the storage format HQ sends; readers get the view Confluence would render from it.
import { H, iso, json } from './common.mjs';

const BASE = 'https://wiki.example.com/wiki';
const page = (id, title, storage, { number = 4, createdAt = iso(200 * H), parentId = null } = {}) =>
  ({ id, title, parentId, spaceId: '1', status: 'current', version: { number, createdAt }, storage });
const seedPages = () => [
  page('98311', 'Customer data export: specification', '<h1>Goal</h1><p>A customer can ask for <strong>all data</strong> we store about them and gets it as one ZIP file within 24 hours.</p><h2>Contents</h2><table><tbody><tr><th>File</th><th>Source</th></tr><tr><td>profile.json</td><td>customer-service</td></tr><tr><td>orders.json</td><td>orders-service</td></tr></tbody></table>'),
  page('98342', 'Decision: exports are built in the background', '<p>The request returns at once; a job builds the file and sends a mail.</p>'),
  page('98377', 'Payment callbacks: sequence and retries', '<ul><li>The provider may send the same callback twice.</li><li>The second one is answered with 200 and ignored.</li></ul>'),
  page('98390', 'Public holidays: where the data comes from', '<p>Imported once a year, edited by hand afterwards.</p>'),
];
let PAGES, nextId = 98500; // goes on after a reset: HQ keeps the ids of published pages
export function reset() { PAGES = seedPages(); }
reset();
export const state = () => ({ pages: PAGES });

const escape = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const decode = s => s.replace(/&(lt|gt|quot|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', amp: '&' }[e]));
const cdata = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) => escape(text));
const view = storage => storage
  .replace(/<ac:structured-macro ac:name="code"[\s\S]*?<ac:plain-text-body>([\s\S]*?)<\/ac:plain-text-body>\s*<\/ac:structured-macro>/g, (_, body) => `<pre><code>${cdata(body)}</code></pre>`)
  .replace(/<ac:image\b[^>]*?ac:alt="([^"]*)"[\s\S]*?<\/ac:image>/g, '<img alt="$1"/>')
  .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, cdata)
  .replace(/<\/?(ac|ri):[^>]*>/g, '');

const links = p => ({ base: BASE, webui: `/spaces/ACME/pages/${p.id}` });
function answer(p, format) {
  const { storage, ...rest } = p;
  const body = format === 'storage' ? { storage: { representation: 'storage', value: storage } }
    : format === 'view' ? { view: { representation: 'view', value: view(storage) } } : {};
  return { ...rest, body, _links: links(p) };
}

export function handle(url, init) {
  const p = url.pathname, method = init?.method ?? 'GET', sent = init?.body && JSON.parse(init.body);
  const fail = (status, title) => json({ errors: [{ status, code: title.toUpperCase().replace(/\W+/g, '_'), title }] }, status);
  if (p === '/wiki/rest/api/user/current') return json({ displayName: 'Sam Demo' });
  if (p === '/wiki/api/v2/spaces') return json({ results: url.searchParams.get('keys') === 'ACME' ? [{ id: '1', key: 'ACME' }] : [] });
  if (p === '/wiki/rest/api/content/search') {
    const words = (/text ~ "(.*)"$/.exec(url.searchParams.get('cql'))?.[1] ?? '').toLowerCase().split(/\s+/);
    const hits = PAGES.filter(x => words.every(w => `${x.title} ${decode(view(x.storage).replace(/<[^>]+>/g, ' '))}`.toLowerCase().includes(w)));
    return json({ results: hits.map(x => ({ id: x.id, type: 'page', title: x.title, space: { key: 'ACME', name: 'Acme Shop' }, _links: { webui: links(x).webui } })), _links: { base: BASE } });
  }
  if (p === '/wiki/api/v2/pages' && method === 'POST') {
    if (sent.spaceId !== '1') return fail(400, 'Space not found');
    if (!sent.title?.trim()) return fail(400, 'Title is required');
    if (PAGES.some(x => x.title === sent.title)) return fail(400, 'A page with this title already exists in this space');
    if (sent.parentId && !PAGES.some(x => x.id === String(sent.parentId))) return fail(404, 'Parent page not found');
    if (sent.body?.representation !== 'storage') return fail(400, 'Body representation must be storage');
    PAGES.push(page(String(nextId++), sent.title, sent.body.value, { number: 1, createdAt: new Date().toISOString(), parentId: sent.parentId ?? null }));
    return json(answer(PAGES.at(-1), 'storage'));
  }
  if (p === '/wiki/api/v2/pages') {
    const title = url.searchParams.get('title');
    return json({ results: PAGES.filter(x => !title || x.title === title).map(x => answer(x)), _links: { base: BASE } });
  }
  const id = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(p)?.[1];
  if (!id) return null;
  const at = PAGES.findIndex(x => x.id === id);
  if (at < 0) return fail(404, 'Not Found');
  if (method === 'PUT') {
    if (sent.version?.number !== PAGES[at].version.number + 1) return fail(409, 'Version conflict');
    if (!sent.title?.trim()) return fail(400, 'Title is required');
    if (PAGES.some(x => x.id !== id && x.title === sent.title)) return fail(400, 'A page with this title already exists in this space');
    if (sent.body?.representation !== 'storage') return fail(400, 'Body representation must be storage');
    PAGES[at] = { ...PAGES[at], title: sent.title, storage: sent.body.value, version: { number: sent.version.number, createdAt: new Date().toISOString() } };
    return json(answer(PAGES[at], 'storage'));
  }
  return json(answer(PAGES[at], url.searchParams.get('body-format')));
}
