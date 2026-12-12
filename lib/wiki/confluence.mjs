// Confluence Cloud: pages through REST v2, text search (CQL) and the signed-in user through v1, which v2 does not have.
import { Marked } from 'marked';

const TTL = 5 * 60_000;

export function createConfluence({ url, user, token } = {}) {
  const site = String(url ?? '').trim().replace(/\/+$/, '').replace(/\/wiki(\/.*)?$/, '');
  const base = site && `${site}/wiki`;
  const cache = new Map();
  const stats = { requests: 0, lastAt: null, lastError: null, lastErrorAt: null };
  const auth = user && token ? `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` : null;
  const failed = (status, message, seen) => {
    Object.assign(stats, { lastError: seen, lastErrorAt: Date.now() });
    return Object.assign(new Error(message), { status });
  };

  async function request(method, path, body) {
    if (!base || !auth) throw Object.assign(new Error('Confluence is not set up: Settings > Services > Wiki (URL, account email and API token).'), { status: 409 });
    stats.requests++;
    const r = await fetch(base + path, {
      method, signal: AbortSignal.timeout(15_000),
      headers: { authorization: auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => { throw failed(502, 'Confluence did not answer.', 'no answer'); });
    stats.lastAt = Date.now();
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      const msg = (j?.errors?.map(e => e.detail || e.title).filter(Boolean).join(', ') || String(j?.message ?? '')).slice(0, 300);
      const why = { 401: 'email or token wrong, or token expired', 403: 'not allowed', 404: 'not found or not visible to you', 409: 'changed since you opened it, or its space needs an approval' }[r.status];
      throw failed([401, 403, 409].includes(r.status) ? 409 : 502, `Confluence ${r.status}${why ? ` — ${why}` : ''}${msg ? `: ${msg}` : ''}`, `HTTP ${r.status}`);
    }
    return r.json().catch(() => { throw failed(502, 'Confluence sent an answer that is not JSON.', 'not JSON'); });
  }

  const cached = (key, fn, { ttl = TTL, fresh = false } = {}) => {
    const hit = cache.get(key);
    if (hit && !fresh && Date.now() - hit.at < ttl) return hit.promise;
    const promise = fn();
    cache.set(key, { at: Date.now(), promise });
    promise.catch(() => { if (cache.get(key)?.promise === promise) cache.delete(key); });
    return promise;
  };

  const me = () => cached('me', async () => (await request('GET', '/rest/api/user/current')).displayName ?? 'you');

  const spaceId = key => cached(`space:${key}`, async () => {
    const id = (await request('GET', `/api/v2/spaces?keys=${encodeURIComponent(key)}`)).results?.[0]?.id;
    if (!id) throw Object.assign(new Error(`Confluence has no space ${key} that you can see.`), { status: 409 });
    return id;
  }, { ttl: 60 * 60_000 });

  const pageUrl = (p, links = p._links) => `${links?.base ?? base}${p._links?.webui ?? `/pages/viewpage.action?pageId=${p.id}`}`;
  const pageOf = p => ({ id: String(p.id), title: p.title, url: pageUrl(p), version: p.version.number });
  const pagePath = id => `/api/v2/pages/${encodeURIComponent(id)}`;
  const bodyOf = markdown => ({ representation: 'storage', value: markdownToStorage(markdown) });

  return {
    name: 'Confluence',
    stats,
    configured: () => !!(base && auth),
    clearCache: () => cache.clear(),

    /** Settings > Test: signs in afresh. */
    async check() {
      if (!this.configured()) return { ok: false, text: 'No URL, email or token: enter all three and save first.' };
      cache.clear();
      try { return { ok: true, text: `Confluence: signed in as ${await me()}.` }; }
      catch (e) { return { ok: false, text: e.message.slice(0, 200) }; }
    },

    /** The page id in a plain number or a pasted page URL of this site; null for anything else. */
    pageId(text) {
      const s = String(text ?? '').trim();
      if (/^\d+$/.test(s)) return s;
      if (!base || !s.toLowerCase().startsWith(`${base}/`.toLowerCase())) return null;
      return /\/pages\/(?:edit(?:-v2)?\/)?(\d+)(?:[/?#]|$)/.exec(s)?.[1] ?? /[?&]pageId=(\d+)/.exec(s)?.[1] ?? null;
    },

    async search(text) {
      const words = String(text ?? '').trim().replace(/[\\"]/g, '\\$&');
      if (!words) return [];
      const r = await request('GET', `/rest/api/content/search?cql=${encodeURIComponent(`type = page AND text ~ "${words}"`)}&expand=space&limit=20`);
      return (r.results ?? []).map(p => ({ id: String(p.id), title: p.title, url: pageUrl(p, r._links), space: p.space?.name ?? '' }));
    },

    /** The page as it is shown, macros rendered, as Markdown to read; never written back. */
    page: (id, { fresh = false } = {}) => cached(`page:${id}`, async () => {
      const p = await request('GET', `${pagePath(id)}?body-format=view`);
      return { ...pageOf(p), updated: p.version.createdAt ?? null, markdown: htmlToMarkdown(p.body?.view?.value) };
    }, { fresh }),

    /** Without a parent the page goes under the space's home page. */
    async createPage({ space, parent = null, title, markdown }) {
      const p = await request('POST', '/api/v2/pages', { spaceId: await spaceId(space), status: 'current', title, ...(parent ? { parentId: String(parent) } : {}), body: bodyOf(markdown) });
      return pageOf(p);
    },

    async updatePage(id, version, { title, markdown }) {
      const p = await request('PUT', pagePath(id), { id: String(id), status: 'current', title, body: bodyOf(markdown), version: { number: version + 1 } });
      cache.delete(`page:${id}`);
      return pageOf(p);
    },
  };
}

const escapeXml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isWeb = href => /^https?:\/\//i.test(href ?? '');

const storage = new Marked({ renderer: {
  code({ text, lang }) {
    const name = /^[\w+#-]+/.exec(lang ?? '')?.[0];
    return `<ac:structured-macro ac:name="code">${name ? `<ac:parameter ac:name="language">${escapeXml(name)}</ac:parameter>` : ''}`
      + `<ac:plain-text-body><![CDATA[${text.replaceAll(']]>', ']]]]><![CDATA[>')}]]></ac:plain-text-body></ac:structured-macro>\n`;
  },
  // Raw HTML need not be valid XML, and templates have <placeholders>: shown as text, except line breaks.
  html({ text, block }) {
    const s = escapeXml(text.replace(/<!--[\s\S]*?-->/g, '')).replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
    return block && s.trim() ? `<p>${s.trim()}</p>\n` : s;
  },
  text(token) {
    if (token.tokens) return this.parser.parseInline(token.tokens);
    return token.text.replace(/&(?!(?:amp|lt|gt|quot|nbsp|#\d+);)|[<>"]/g, escapeXml);
  },
  link({ href, title, tokens }) {
    const inner = this.parser.parseInline(tokens);
    return isWeb(href) || /^mailto:/i.test(href) ? `<a href="${escapeXml(href)}"${title ? ` title="${escapeXml(title)}"` : ''}>${inner}</a>` : inner;
  },
  image: ({ href, text }) => (isWeb(href) ? `<ac:image ac:alt="${escapeXml(text)}"><ri:url ri:value="${escapeXml(href)}"/></ac:image>` : escapeXml(text)),
  checkbox: ({ checked }) => (checked ? '☑' : '☐'),
  hr: () => '<hr/>\n',
  br: () => '<br/>',
} });

/** Markdown as Confluence storage format, which must be well-formed XML. */
export const markdownToStorage = md => storage.parse(String(md ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ''));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·', rarr: '→', larr: '←',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
const decode = s => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, dec, hex, name) => {
  if (name) return ENTITIES[name] ?? m;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : m;
});

const VOID = new Set(['br', 'hr', 'img', 'input', 'col', 'wbr', 'meta', 'link']);

function htmlTree(html) {
  const root = { tag: '', kids: [] }, stack = [root];
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  for (const [all, close, name, attrs] of clean.matchAll(/<(\/?)([a-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</gi)) {
    const top = stack.at(-1), tag = name?.toLowerCase();
    if (!tag) top.kids.push(decode(all));
    else if (close) {
      const at = stack.findLastIndex(n => n.tag === tag);
      if (at > 0) stack.length = at;
    } else {
      const node = { tag, kids: [], href: tag === 'a' ? decode(/\shref=["']([^"']*)/i.exec(attrs)?.[1] ?? '') : '' };
      top.kids.push(node);
      if (!VOID.has(tag) && !attrs.endsWith('/')) stack.push(node);
    }
  }
  return root;
}

const textOf = n => (typeof n === 'string' ? n : n.tag === 'br' ? '\n' : n.kids.map(textOf).join(''));
const rowsOf = n => n.kids.flatMap(k => (k.tag === 'tr' ? [k] : ['thead', 'tbody', 'tfoot'].includes(k.tag) ? rowsOf(k) : []));
const wrap = (mark, s) => (s.trim() ? s.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${mark}$2${mark}$3`) : s);
const block = s => `\n\n${s}\n\n`;

function toMarkdown(n) {
  if (typeof n === 'string') return n.replace(/\s+/g, ' ');
  const inner = () => n.kids.map(toMarkdown).join('');
  const lines = () => tidy(inner());
  switch (n.tag) {
    case 'br': return '\n';
    case 'hr': return block('---');
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return block(`${'#'.repeat(Number(n.tag[1]))} ${lines().replace(/\s+/g, ' ')}`);
    case 'strong': case 'b': return wrap('**', inner());
    case 'em': case 'i': return wrap('*', inner());
    case 'code': return wrap('`', textOf(n));
    case 'pre': return block(`\`\`\`\n${textOf(n).replace(/^\n|\s+$/g, '')}\n\`\`\``);
    case 'a': return isWeb(n.href) && inner().trim() ? `[${inner().trim()}](${n.href})` : inner();
    case 'ul': case 'ol': return block(n.kids.filter(k => k.tag === 'li').map((k, i) => {
      const mark = n.tag === 'ol' ? `${i + 1}. ` : '- ';
      return mark + tidy(k.kids.map(toMarkdown).join('')).replace(/\n\n(?=\s*(?:-|\d+\.) )/g, '\n').replace(/\n(?=.)/g, `\n${' '.repeat(mark.length)}`);
    }).join('\n'));
    case 'table': {
      const rows = rowsOf(n).map(r => r.kids.filter(c => c.tag === 'td' || c.tag === 'th').map(c => tidy(c.kids.map(toMarkdown).join('')).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')));
      if (!rows.length) return '';
      const line = cells => `| ${cells.join(' | ')} |`;
      return block([line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n'));
    }
    case 'blockquote': return block(lines().replace(/^/gm, '> '));
    case 'p': case 'div': case 'section': return block(inner());
    default: return inner();
  }
}

const tidy = s => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Rendered page HTML as Markdown for reading: headings, lists, tables, code, links, bold; other tags leave their text. */
export const htmlToMarkdown = html => tidy(toMarkdown(htmlTree(String(html ?? ''))));
