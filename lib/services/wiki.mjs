// Wiki pages linked to tickets: a list of { id, title, url } next to the plan, sprint-57/DEMO-123-pages.json, and copies of
// the pages as Markdown for agent sessions to read, wiki-cache/<id>.md. A page HQ published for the ticket also has its
// kind (release | tests) and the version HQ wrote.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJson } from '../json-file.mjs';
import { sprintDir } from '../project.mjs';

const CACHE = 'wiki-cache';
// The id becomes a file name, and the list can be edited by hand.
const isPage = p => /^[\w-]+$/.test(typeof p?.id === 'string' ? p.id : '') && typeof p.title === 'string' && /^https?:\/\//.test(p.url ?? '');

const KINDS = ['release', 'tests'];

export function createWikiViews({ hq, sprints, wiki, trackVersions = () => false, defaults = () => ({}), httpError }) {
  const nameOf = (n, key) => `${sprintDir(n)}/${key}-pages.json`;
  const mustBeSetUp = () => { if (!wiki().configured()) throw httpError(409, 'The wiki is not set up: Settings > Services > Wiki.'); };

  /** The ticket's pages; a ticket carried over without a list of its own has the one of the newest earlier sprint. */
  function pagesOf(n, key) {
    const name = [n, ...sprints().filter(s => s < n)].map(s => nameOf(s, key)).find(f => existsSync(join(hq, f)));
    if (!name) return [];
    let pages = null;
    try { pages = readJson(join(hq, name)); } catch { /* the same message as for a wrong shape */ }
    if (!Array.isArray(pages) || !pages.every(isPage)) throw httpError(409, `${name} is not a list of pages with id, title and url: fix or delete it.`);
    return pages;
  }

  /** For views that show much more than the pages: an unreadable list is empty there, the ticket's wiki card names it. */
  function knownPages(n, key) {
    try { return pagesOf(n, key); } catch { return []; }
  }

  function write(name, text) {
    const file = join(hq, name);
    writeFileSync(file + '.tmp', text);
    renameSync(file + '.tmp', file);
  }
  const save = (n, key, pages) => writeJson(join(hq, nameOf(n, key)), pages);

  const ticket = (n, t) => ({ configured: wiki().configured(), name: wiki().name, pages: pagesOf(n, t.key) });

  /** Pages with these words, or the one page of a pasted URL. */
  async function search(raw) {
    const { name } = wiki();
    if (!wiki().configured()) return { configured: false, name };
    const q = String(raw ?? '').trim();
    if (q.length > 500) throw httpError(400, 'Search text is too long (500 characters max).');
    if (!/^https?:\/\//i.test(q)) return { configured: true, name, results: await wiki().search(q) };
    const id = wiki().pageId(q);
    if (!id) throw httpError(400, `Not the address of a page in this ${name}. Short links do not work: open the page and copy its address.`);
    const { title, url } = await wiki().page(id);
    return { configured: true, name, results: [{ id, title, url, space: '' }] };
  }

  async function link(n, t, rawId) {
    mustBeSetUp();
    const id = wiki().pageId(rawId);
    if (!id) throw httpError(400, 'Pick a page first.');
    const { title, url } = await wiki().page(id);
    const pages = pagesOf(n, t.key);
    if (!pages.some(p => p.id === id)) save(n, t.key, [...pages, { id, title, url }]);
    return { ok: true, title };
  }

  function unlink(n, t, id) {
    const pages = pagesOf(n, t.key);
    const page = pages.find(p => p.id === id);
    if (!page) throw httpError(409, 'That page is not linked to this ticket (any more) — reload.');
    save(n, t.key, pages.filter(p => p !== page));
    return { ok: true, title: page.title };
  }

  /**
   * Copies of the ticket's pages for a session: { files: [{ title, file }], failed: [{ title, error, copy }] }. A page that
   * cannot be read now keeps its older copy (copy: true) and stays in files. Never throws: a session starts without them too.
   * Not the pages HQ published: the session has the files they were made from.
   * shortcut: copies of unlinked pages stay, delete wiki-cache/ when it gets large.
   */
  const baseline = (n, key, id) => join(hq, CACHE, encodeURIComponent(String(n)) + '-' + encodeURIComponent(key) + '-' + id + '.json');

  async function copies(n, key) {
    if (!wiki().configured()) return { files: [], failed: [] };
    let pages;
    try { pages = pagesOf(n, key).filter(p => !p.kind); } catch (e) { return { files: [], failed: [{ title: 'The list of pages', error: e.message, copy: false }] }; }
    const all = await Promise.all(pages.map(async ({ id, title }) => {
      const file = `${CACHE}/${id}.md`;
      try {
        const p = await wiki().page(id);
        mkdirSync(join(hq, CACHE), { recursive: true });
        write(file, `Copy of the wiki page "${p.title}", version ${p.version}: ${p.url}\nSprint HQ writes it again for each session; changes made here are lost.\n\n---\n\n${p.markdown}\n`);
        if (trackVersions()) {
          const snapshot = baseline(n, key, id);
          try { writeFileSync(snapshot, JSON.stringify({ version: p.version, markdown: p.markdown, url: p.url }), { flag: 'wx' }); }
          catch (e) { if (e.code !== 'EEXIST') throw e; }
        }
        return { title: p.title, file };
      } catch (e) { return { title, file, error: e.message, copy: existsSync(join(hq, file)) }; }
    }));
    return {
      files: all.filter(p => !p.error || p.copy).map(({ title, file }) => ({ title, file })),
      failed: all.filter(p => p.error).map(({ title, error, copy }) => ({ title, error, copy })),
    };
  }

  /** The page HQ published before, as it is now; null when there is none. */
  async function published(n, t, kind) {
    if (!KINDS.includes(kind)) throw httpError(400, `Kind must be one of: ${KINDS.join(', ')}.`);
    const page = pagesOf(n, t.key).find(p => p.kind === kind);
    if (!page) return null;
    try {
      const { markdown, ...now } = await wiki().page(page.id, { fresh: true });
      // A carried-over ticket has a list per sprint, and only the one it was published from knows the newest version.
      const written = sprints().flatMap(s => knownPages(s, t.key)).filter(p => p.id === page.id).map(p => p.version);
      return { ...now, edited: !written.includes(now.version) };
    } catch (e) {
      throw httpError(e.status ?? 502, `"${page.title}", published earlier, cannot be read (${e.message}). If it was deleted, unlink it on the Plan tab and publish again.`);
    }
  }

  /** For the publish dialog: the page it replaces, or where a new one goes. */
  async function publishTarget(n, t, kind) {
    if (!wiki().configured()) return { configured: false, name: wiki().name };
    const { space = '', parent = '' } = defaults() ?? {};
    return { configured: true, name: wiki().name, page: await published(n, t, kind), space, parent };
  }

  /** Creates the page, or replaces the one published before if it is still the page and version the dialog showed. */
  async function publish(n, t, { kind, id, version, title: rawTitle, markdown, space: rawSpace, parent: rawParent }) {
    mustBeSetUp();
    const before = await published(n, t, kind);
    const title = String(rawTitle ?? '').trim();
    if (!title || title.length > 255) throw httpError(400, 'A page needs a title of 1–255 characters.');
    if (typeof markdown !== 'string' || !markdown.trim()) throw httpError(400, 'Nothing to publish.');
    if ((before?.id ?? null) !== (id ?? null)) throw httpError(409, 'This was published or unlinked meanwhile — reload and look again.');
    let page;
    if (before) {
      if (before.version !== version) throw httpError(409, `"${before.title}" was edited meanwhile (version ${before.version}) — reload and look again.`);
      page = await wiki().updatePage(before.id, version, { title, markdown });
    } else {
      const space = String(rawSpace ?? '').trim(), under = String(rawParent ?? '').trim();
      if (!space) throw httpError(400, 'A new page needs a space key.');
      const parent = under ? wiki().pageId(under) : null;
      if (under && !parent) throw httpError(400, `The parent is not the address or id of a page in this ${wiki().name}.`);
      page = await wiki().createPage({ space, parent, title, markdown });
    }
    const entry = { id: page.id, title: page.title, url: page.url, kind, version: page.version };
    const pages = pagesOf(n, t.key), at = pages.findIndex(p => p.id === entry.id);
    save(n, t.key, at < 0 ? [...pages, entry] : pages.with(at, entry));
    return { ok: true, created: !before, title: page.title, url: page.url };
  }

  async function freshness(n, key) {
    return Promise.all(pagesOf(n, key).filter(p => !p.kind).map(async ({ id, title }) => {
      try {
        if (!wiki().configured()) return { title, state: 'unverified' };
        const cached = JSON.parse(readFileSync(baseline(n, key, id), 'utf8'));
        const version = String(cached.version);
        const page = await wiki().page(id, { fresh: true });
        if (!cached.version || !page.version || cached.url !== page.url) return { title, state: 'unverified' };
        const before = cached.markdown.trim().split('\n');
        const after = page.markdown.trim().split('\n');
        const at = Array.from({ length: Math.max(before.length, after.length) }).findIndex((_, i) => before[i] !== after[i]);
        return { title, state: String(page.version) === version && at < 0 ? 'current' : 'changed',
          version, latest: page.version, diff: at < 0 ? '' : [before[at] ?? '', after[at] ?? ''].map(s => s.slice(0, 500)).join(' -> ') };
      } catch { return { title, state: 'unverified' }; }
    }));
  }

  return { freshness, pagesOf, knownPages, copies, publishTarget, publish, ticket, search, link, unlink };
}
