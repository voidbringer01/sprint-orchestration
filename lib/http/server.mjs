import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { FEATURES, isOn } from '../../public/shell/features.js';
import { fullKey, sprintDir } from '../project.mjs';
import { dispatch as dispatchWorkspace, todayFor } from '../ws/index.mjs';

const STATIC = {
  '/': ['public/index.html', 'text/html'],
  '/marked.js': ['node_modules/marked/lib/marked.umd.js', 'text/javascript'],
  '/favicon.svg': ['public/favicon.svg', 'image/svg+xml'],
  '/favicon.ico': ['public/favicon.ico', 'image/x-icon'], // binary: served as bytes, not text
};
const ASSET_TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const read = p => readFileSync(p, 'utf8');
const sendJson = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** POSTs must come from this page: JSON + custom header (forces a CORS preflight we never answer) + same Origin. */
function sameOrigin(req) {
  const origin = req.headers.origin;
  return req.headers['x-hq'] === '1'
    && (req.headers['content-type'] ?? '').startsWith('application/json')
    && (!origin || origin === `http://${req.headers.host}`)
    && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin');
}

/** The HTTP server: who may ask, static files, live updates, then the workspace modules and the route table. */
export function createHttpServer({ app, hq, router, ready, plans, featureOn, events, listeners, polls, projects, workspaceCtx, httpError }) {
  const PUBLIC = join(app, 'public');

  async function readJson(req) {
    let s = '';
    req.setEncoding('utf8'); // a character can be split across two chunks
    for await (const chunk of req) {
      s += chunk;
      if (s.length > 64 << 10) throw httpError(413, 'Request too large.');
    }
    try { return s ? JSON.parse(s) : {}; } catch { throw httpError(400, 'Body is not JSON.'); }
  }

  /** Shell, UI kit and workspace files under public/ui, public/shell and public/ws; nothing outside public/. */
  function assetFile(pathname) {
    if (!/^\/(ui|shell|ws)\//.test(pathname) || !ASSET_TYPES[extname(pathname)]) return null;
    const file = resolve(PUBLIC, '.' + decodeURIComponent(pathname));
    return file.startsWith(PUBLIC + sep) && existsSync(file) ? file : null;
  }

  /**
   * Builds the handler context for the route's scope: the sprint from ?sprint= / body.sprint, the ticket from key.
   * Without a sprint: the newest one, or with `anySprint` the newest whose board has the ticket.
   */
  async function resolveRoute(route, input, method) {
    await ready;
    if (route.feature && !featureOn(route.feature)) throw httpError(409, `"${FEATURES.find(f => f.id === route.feature).label}" is turned off in Settings.`);
    const get = method === 'GET';
    const base = get ? { q: input } : { b: input };
    if (route.scope === 'none') return audited(route, base);
    const key = fullKey(get ? input.get('key') : input.key);
    const withTicket = () => plans.sprintForKey(key);
    const n = Number(get ? input.get('sprint') : input.sprint) || (route.anySprint && withTicket()) || plans.sprints()[0];
    if (get && !n) return route.noSprint ? route.noSprint() : { error: 'no sprint-<N> folder in ' + hq };
    const sprint = plans.loadSprint(n);
    if (route.scope === 'sprint') return audited(route, { ...base, n, sprint });
    const t = sprint.tickets.find(x => x.key === key);
    if (!t) {
      if (get) return { error: 'ticket not on this sprint board' };
      throw httpError(400, 'Ticket not on this sprint board.');
    }
    return audited(route, { ...base, n, sprint, t, readmePath: join(hq, sprintDir(n), 'README.md'), planPath: join(hq, t.planPath) });
  }

  /** Runs the handler; a write whose route has `audit` goes into the event log once it has succeeded. */
  async function audited(route, ctx) {
    const result = await route.handler(ctx);
    if (route.method === 'POST' && route.audit) {
      const kind = 'hq.' + route.path.replace(/^\/api\//, '').replace(/\//g, '.');
      const entry = route.audit({ ...ctx, result });
      await events.append({ kind, key: ctx.t?.key, ...(typeof entry === 'string' ? { text: entry } : entry) })
        .catch(e => console.warn(`[events] ${kind}: ${e.message}`));
    }
    return result;
  }

  /** GET through the route table, for workspace summaries; null when no route matches. */
  const apiGet = (path, params = {}) => {
    const hit = router.match('GET', path);
    return hit ? resolveRoute(hit.route, new URLSearchParams(params), 'GET') : null;
  };
  const contextOf = (req, res) => workspaceCtx({ req, res, readBody: () => readJson(req), api: apiGet, json: sendJson });

  return http.createServer(async (req, res) => {
    // Only answer requests addressed to this host (blocks DNS-rebinding pages from reading local repos).
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) { res.writeHead(403).end(); return; }
    const url = new URL(req.url, 'http://x');
    const json = (status, body) => sendJson(res, status, body);
    try {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) { json(403, { error: 'Cross-site request refused.' }); return; }
        const ws = await dispatchWorkspace(req, res, url.pathname, contextOf(req, res));
        if (ws === false) { json(404, { error: 'Not found.' }); return; }
        if (ws) return;
        const hit = router.match('POST', url.pathname);
        if (!hit) { json(404, { error: 'Not found.' }); return; }
        plans.forget(); // a write must see the plans as they are on disk, and so must the reads right after it
        const result = await resolveRoute(hit.route, await readJson(req), 'POST').finally(() => plans.forget());
        if (result === null) { res.writeHead(404).end(); return; }
        json(200, result);
        return;
      }
      if (req.method !== 'GET') { res.writeHead(405).end(); return; }
      if (url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }).write(': connected\n\n');
        listeners.add(res);
        req.on('close', () => listeners.delete(res));
        return;
      }
      if (url.pathname === '/api/today') {
        const ctx = contextOf(req, res);
        ctx.product = url.searchParams.get('workspace') === 'product' || !isOn(ctx.settings, 'sprint');
        const summary = await projects.today(todayFor(ctx), url.searchParams.has('own'));
        if (ctx.product) {
          json(200, { ...summary, recent: [], polls: [] });
          return;
        }
        const day = await events.read({ since: new Date(Date.now() - 864e5).toISOString() });
        const recent = day.filter(e => e.kind !== 'hq.settings.secret').slice(0, 8);
        json(200, { ...summary, recent, polls: polls() });
        return;
      }
      const ws = await dispatchWorkspace(req, res, url.pathname, contextOf(req, res));
      if (ws === false) { json(404, { error: 'Not found.' }); return; }
      if (ws) return;
      const asset = assetFile(url.pathname);
      if (asset) { res.writeHead(200, { 'content-type': `${ASSET_TYPES[extname(asset)]}; charset=utf-8`, 'cache-control': 'no-cache' }).end(read(asset)); return; }
      if (STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        if (type === 'image/x-icon') res.writeHead(200, { 'content-type': type }).end(readFileSync(join(app, file)));
        else res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(read(join(app, file)));
        return;
      }
      const hit = url.pathname.startsWith('/api/') ? router.match('GET', url.pathname) : null;
      const body = hit ? await resolveRoute(hit.route, url.searchParams, 'GET') : null;
      if (body === null) { res.writeHead(404).end(); return; }
      res.writeHead(body.error ? 400 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    } catch (e) {
      if (!e.status) console.error(e);
      json(e.status ?? 500, { error: e.message });
    }
  });
}
