import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRouter } from '../lib/http/router.mjs';
import { ROUTE_GROUPS } from '../lib/routes/index.mjs';
import { match as workspaceOf } from '../lib/ws/index.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const app = new Proxy(() => app, { get: () => app });
const routes = createRouter(ROUTE_GROUPS.flatMap(group => group(app))).list();
const IN_SERVER = ['/api/events', '/api/today'];
const FROM_CONFIG = 'POST /api/hooks'; // scripts/hq-hook.mjs reads this URL from .config/hook.json
const CALLERS = { get: 'GET', load: 'GET', fetch: 'GET', EventSource: 'GET', post: 'POST' };

const sources = ['public', 'lib/ws', 'scripts'].flatMap(dir => readdirSync(join(ROOT, dir), { recursive: true })
  .map(f => `${dir}/${f.replaceAll('\\', '/')}`).filter(f => /\.m?js$/.test(f) && !f.startsWith('scripts/demo/mock')))
  .map(file => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }));

const methodOf = (caller, rest) => {
  if (caller === 'api') return /^[^;\n]*?, \{ (?:body|method: 'POST')\b/.test(rest) ? 'POST' : 'GET';
  return /^[^;\n]*?, \{ method: 'POST'/.test(rest) ? 'POST' : CALLERS[caller];
};

const urls = sources.flatMap(({ file, text }) => [...text.matchAll(/(?:\b(\w+)\()?['"`](?:\$\{\w+\})?(\/api\/(?:\$\{[^}]*\}|[^'"`?\s$])*)/g)]
  .map(m => ({ file, path: m[2].replace(/\$\{[^}]*\}/g, '*'), method: methodOf(m[1], text.slice(m.index + m[0].length)) })));

const fits = (route, { path, method }) => {
  const a = route.path.split('/'), b = path.split('/');
  return (!method || method === route.method) && a.length === b.length && a.every((s, i) => s === b[i] || s.startsWith(':') || b[i] === '*');
};

test('every API URL in the page and the scripts has a route with that method', () => {
  assert.ok(urls.length > 200, 'the check sees the URLs');
  assert.ok(urls.filter(u => u.method).length > 150, 'and most methods');
  const missing = urls.filter(u => !IN_SERVER.includes(u.path) && !workspaceOf(u.path) && !routes.some(r => fits(r, u)));
  assert.deepEqual(missing.map(u => `${u.file}: ${u.method ?? 'any'} ${u.path}`), []);
});

test('every route is called, also where the page puts the URL together from parts', () => {
  const built = sources.flatMap(({ file, text }) => {
    const ends = [...text.matchAll(/['"`}](\/[a-z][a-z/-]*)(?=['"`?])/g)].map(m => m[1]);
    return urls.filter(u => u.file === file).flatMap(u => ends.map(end => ({ path: u.path + end })));
  });
  assert.deepEqual(routes.filter(r => ![...urls, ...built].some(u => fits(r, u))).map(r => `${r.method} ${r.path}`), [FROM_CONFIG]);
});
