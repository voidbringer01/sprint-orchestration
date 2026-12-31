// Import rules from docs/architecture.md; add to SHARED only on purpose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURES, FEATURE_IDS, isOn } from '../public/shell/features.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rel = p => relative(ROOT, p).replace(/\\/g, '/');
const SKIP = new Set(['node_modules', '.git', 'workspace', 'test', 'workspace-template', '.claude']);

const sourceFiles = dir => readdirSync(dir).flatMap(f => {
  const p = join(dir, f);
  if (statSync(p).isDirectory()) return SKIP.has(f) ? [] : sourceFiles(p);
  return /\.(mjs|cjs|js)$/.test(f) && f !== 'marked.js' ? [p] : [];
});

const importsOf = file => [...readFileSync(file, 'utf8').matchAll(/(?:^|\n)\s*import\s[^'"]*?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g)]
  .map(m => m[1] ?? m[2] ?? m[3])
  .map(spec => (spec.startsWith('.') ? rel(resolve(dirname(file), spec)) : spec));

const graph = Object.fromEntries(sourceFiles(ROOT).map(f => [rel(f), importsOf(f)]));
const files = prefix => Object.keys(graph).filter(f => f.startsWith(prefix));

const PURE_SHARED = ['public/shell/run-kind.js'];
const SHARED = [...PURE_SHARED, 'public/shell/features.js', 'public/ws/product/brief.js', 'public/ws/product/demand.js', 'public/ws/sprint/review/notes.js', 'public/ws/notes/model.js', 'public/ws/notes/core/scheduler.js'];
const PURE = [...PURE_SHARED, 'lib/ready.mjs', 'lib/parse.mjs', 'lib/requirements.mjs', 'lib/security.mjs', 'lib/worklog.mjs', 'lib/checks.mjs', 'lib/edit.mjs', 'lib/standup.mjs', 'lib/review.mjs', 'lib/prompts.mjs', 'lib/context.mjs', 'lib/keys.mjs', 'lib/codeowners.mjs', 'lib/patch.mjs', 'lib/observe.mjs', 'lib/scheduler.mjs', 'lib/http/router.mjs', 'lib/prices.mjs', 'lib/workflow.mjs', 'lib/risk.mjs', 'lib/handover.mjs', 'lib/decisions.mjs', 'lib/flow.mjs', 'lib/pipeline.mjs', 'lib/findings.mjs', 'lib/results.mjs', 'lib/measure.mjs', 'lib/reply.mjs', 'lib/unblock.mjs', 'lib/capacity.mjs', 'lib/run-rules.mjs', 'lib/repo-guide.mjs', 'lib/prod-errors.mjs'];
const ADAPTERS = ['lib/tracker/github.mjs', 'lib/tracker/jira.mjs', 'lib/code-host/bitbucket.mjs', 'lib/code-host/github.mjs', 'lib/ci/github-actions.mjs', 'lib/ci/jenkins.mjs', 'lib/wiki/confluence.mjs', 'lib/calendar/ics.mjs', 'lib/errors/sentry.mjs', 'lib/errors/grafana.mjs'];
const IO = /^node:(fs|fs\/promises|child_process|http|https|net|os|worker_threads)$/;

function violations(from, bad) {
  return from.flatMap(f => graph[f].filter(i => bad(i, f)).map(i => `${f} → ${i}`));
}

test('the page (public/) imports nothing from the server', () => {
  assert.deepEqual(violations(files('public/'), i => i === 'server.mjs' || i.startsWith('lib/') || i.startsWith('node:')), []);
});

test('server code uses only the listed shared browser modules', () => {
  const server = [...files('lib/'), 'server.mjs'];
  assert.deepEqual(violations(server, i => i.startsWith('public/') && !SHARED.includes(i)), []);
});

test('nothing imports server.mjs', () => {
  assert.deepEqual(violations(Object.keys(graph), i => i === 'server.mjs'), []);
});

test('pure modules do no I/O and import only other pure modules', () => {
  const allowed = new Set([...PURE, 'lib/project.mjs']);
  assert.deepEqual(violations(PURE, i => IO.test(i) || ((i.startsWith('lib/') || i.startsWith('public/')) && !allowed.has(i))), []);
});

test('route groups do not import each other, and nothing below them imports routes', () => {
  assert.deepEqual(violations(files('lib/routes/').filter(f => f !== 'lib/routes/index.mjs'), i => i.startsWith('lib/routes/')), []);
  assert.deepEqual(violations(files('lib/').filter(f => !f.startsWith('lib/routes/')), i => i.startsWith('lib/routes/')), []);
});

test('integration adapters do not import routes, workspaces or the router', () => {
  assert.deepEqual(violations(ADAPTERS, i => /^lib\/(routes|ws|http|runtime)\//.test(i) || ADAPTERS.includes(i)), []);
});

test('only its port registry imports an adapter', () => {
  assert.deepEqual(violations(Object.keys(graph), (i, f) => ADAPTERS.includes(i) && f !== i.replace(/[^/]+$/, 'index.mjs')), []);
});

test('routes make no integration calls: they use services from app', () => {
  assert.deepEqual(violations(files('lib/routes/'), i => /^lib\/(code-host|ci|tracker|wiki|calendar|runtime)\//.test(i)), []);
  const calls = files('lib/routes/').filter(f => /\.(codeHost|ci|tracker|wiki|calendar)\(\)/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(calls, []);
});

test('services get their ports passed in: no adapter, container, router or route imports', () => {
  assert.deepEqual(violations(files('lib/services/'), i => ADAPTERS.includes(i) || /^lib\/(code-host|ci|wiki|calendar|runtime|routes|http)\//.test(i)), []);
});

test('only the composition root builds clients, and nothing writes process.env', () => {
  const builders = Object.keys(graph).filter(f => /\b(createBitbucket|createJenkins|createCodeHost|createCi|createTracker|createConfluence|createWiki|createIcs|createCalendar|setInstance)\(/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(builders.filter(f => !['lib/runtime/container.mjs', ...ADAPTERS, 'lib/code-host/index.mjs', 'lib/ci/index.mjs', 'lib/tracker/index.mjs', 'lib/wiki/index.mjs', 'lib/calendar/index.mjs', 'lib/project.mjs'].includes(f)), []);
  const writes = /process\.env(\.\w+|\[[^\]]+\])\s*(=(?!=)|\?\?=|\|\|=)|Object\.assign\(\s*process\.env|delete\s+process\.env/;
  assert.deepEqual(Object.keys(graph).filter(f => writes.test(readFileSync(join(ROOT, f), 'utf8'))), []);
});

test('the boundary check sees the code it guards', () => {
  assert.ok(graph['server.mjs'].includes('lib/routes/index.mjs'));
  assert.ok(files('lib/routes/').length >= 8 && files('public/').length > 20);
});

test('every feature switch named in the code is in features.js', () => {
  const NAMED = /(?:\bisOn\((?:[^()']|\([^()]*\))*|\bfeatureOn\(|\benabled\(|(?<![.\w])on\(|\bfeature: )'(\w+)'/g;
  const named = Object.keys(graph).flatMap(f => [...readFileSync(join(ROOT, f), 'utf8').matchAll(NAMED)].map(m => [f, m[1]]));
  assert.ok(named.length > 80, 'the check sees the switches');
  assert.deepEqual(named.filter(([, id]) => !FEATURE_IDS.includes(id)), []);
  assert.deepEqual(FEATURES.flatMap(f => f.needs ?? []).filter(id => !FEATURE_IDS.includes(id)), []);
  assert.throws(() => isOn({ features: {} }, 'plyabooks'), /No feature "plyabooks"/);
});

test('the MCP script imports only node: built-ins, so it never reaches settings or tokens', () => {
  assert.deepEqual(violations(['scripts/mcp.mjs'], i => !i.startsWith('node:')), []);
});
