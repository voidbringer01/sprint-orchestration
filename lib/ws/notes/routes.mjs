import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, createReadStream, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { keyNum, workspaceDir } from '../../project.mjs';
import { keysIn } from '../../keys.mjs';
import * as vault from './vault.mjs';
import * as scheduler from '../../../public/ws/notes/core/scheduler.js';
import { isOpen, itemText, planField, todayStr } from '../../../public/ws/notes/model.js';
import { isOn } from '../../../public/shell/features.js';

const require = createRequire(import.meta.url);
const { Store } = require('./core/store.cjs');
const { createHandlers } = require('./core/handlers.cjs');
const backup = require('./core/backup.cjs');

export const dataDir = () => process.env.HQ_NOTES_DATA ?? join(workspaceDir(), 'notes');

function openOnDesktop(target, reveal = false) {
  spawn('explorer.exe', [reveal ? `/select,"${target}"` : target], { detached: true, stdio: 'ignore', windowsVerbatimArguments: reveal }).unref();
}

export const hooks = { open: openOnDesktop, now: () => Date.now() };

const READS = new Set(['app:getState', 'backup:list', 'link:open', 'docs:open', 'docs:reveal', 'data:openFolder', 'backup:openFolder', 'data:reload']);
const WRITES = new Set(['collection:create', 'collection:update', 'collection:delete', 'collection:reorder', 'item:create', 'item:createMany',
  'item:update', 'item:delete', 'item:restore', 'item:move', 'item:transfer', 'review:add', 'review:undo', 'docs:attach', 'docs:detach', 'backup:now']);
export const CHANNELS = [...READS, ...WRITES];

let bridge = null;

async function open(settings) {
  const dir = dataDir(settings);
  if (bridge?.dir === dir) return bridge;
  if (!Store.looksLikeDataDir(dir)) throw Object.assign(new Error(`No notes data folder at ${dir}. Finish the setup wizard, or create the folder notes\\collections in the workspace.`), { status: 503 });
  const store = new Store(dir);
  await store.load();
  const ctx = { store };
  ctx.host = {
    getState: () => store.snapshot(),
    openExternal: async url => hooks.open(url),
    openPath: async p => hooks.open(p),
    revealPath: p => hooks.open(p, true),
  };
  bridge = { dir, store, handlers: createHandlers(ctx), backupAt: -Infinity };
  return bridge;
}

export function reset() { bridge = null; }

async function dailyBackup(b) {
  if (hooks.now() - b.backupAt < 3600_000) return;
  b.backupAt = hooks.now();
  await backup.ensureDailyBackup(b.store.dataDir).catch(e => console.warn(`[notes] backup: ${e.message}`));
}

const state = async b => b.handlers['app:getState']();

const FILE_TYPES = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8' };

function findDoc(store, collId, owner, docId) {
  const coll = store.collections.get(collId);
  if (!coll) return null;
  if (owner === '_overview') return coll.overview.documents.find(d => d.id === docId);
  const item = store.items.get(collId)?.find(i => i.id === owner);
  return Object.values(item?.values ?? {}).flat().find(d => d?.id === docId && d.kind);
}

function serveFile(res, b, [collId, owner, docId], ctx) {
  const doc = findDoc(b.store, collId, owner, docId);
  if (doc?.kind !== 'file' || !/^files\//.test(doc.path)) { ctx.json(res, 404, { error: 'No such document.' }); return true; }
  const abs = b.store.resolveDocPath(collId, doc.path);
  if (!existsSync(abs)) { ctx.json(res, 404, { error: `${doc.name} is missing from the data folder.` }); return true; }
  const type = FILE_TYPES[extname(abs).toLowerCase()];
  res.writeHead(200, {
    'content-type': type ?? 'application/octet-stream', 'content-length': statSync(abs).size,
    'content-disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
    'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
  });
  createReadStream(abs).pipe(res);
  return true;
}

export async function handle(req, res, subpath, ctx) {
  if (subpath === 'vault' || subpath.startsWith('vault/')) {
    if (ctx.settings && !isOn(ctx.settings, 'vault')) { ctx.json(res, 404, { error: 'The Vault is turned off in Settings.', disabled: true }); return true; }
    return vault.handle(req, res, subpath.slice(6), ctx);
  }
  const parts = subpath.split('/').filter(Boolean).map(decodeURIComponent);
  if (req.method === 'GET') {
    if (subpath !== 'state' && !(parts[0] === 'file' && parts.length === 4)) return false;
    const b = await open(ctx.settings);
    if (parts[0] === 'file') return serveFile(res, b, parts.slice(1), ctx);
    ctx.json(res, 200, await state(b));
    return true;
  }
  if (!READS.has(subpath) && !WRITES.has(subpath)) return false;
  const body = await ctx.readBody();
  const args = Array.isArray(body.args) ? body.args : [];
  const b = await open(ctx.settings);
  if (WRITES.has(subpath)) await dailyBackup(b);
  let result;
  try { result = await b.handlers[subpath](...args); } catch (e) { ctx.json(res, 400, { error: e.message }); return true; }
  ctx.json(res, 200, { result: subpath === 'app:getState' ? null : result ?? null, state: await state(b) });
  return true;
}

/** Entries that mention a ticket key, as { id, title, list, href }; [] when Notes is off or has no data folder. */
export async function notesFor(key, settings) {
  return (await noteEntries(settings)).filter(i => keysIn(i.text).includes(keyNum(key))).map(({ text, ...note }) => note);
}

export async function noteEntries(settings) {
  if (!isOn(settings, 'notes')) return [];
  const b = await open(settings).catch(() => null);
  if (!b) return [];
  const snap = b.store.snapshot();
  return snap.collections.flatMap(coll => (snap.items[coll.id] ?? [])
    .map(i => ({ text: itemText(i), id: i.id, title: i.values[coll.fields.find(f => f.primary)?.id ?? 'title'] || 'Untitled', list: coll.name, href: `#/notes/list/${coll.id}/${i.id}` })));
}

export async function summary(ctx) {
  const b = await open(ctx.settings);
  const today = todayStr();
  const snap = b.store.snapshot();
  const waiting = [], todays = [];
  let carried = 0, questions = 0, due = 0;
  for (const coll of snap.collections) {
    const items = snap.items[coll.id] ?? [];
    const title = i => i.values[coll.fields.find(f => f.primary)?.id ?? 'title'] ?? 'Untitled';
    const field = planField(coll);
    if (field) for (const i of items.filter(x => isOpen(coll, x))) {
      const day = i.values[field.id];
      if (day === today) todays.push({ coll, i, title: title(i) });
      if (day && day < today) {
        carried++;
        waiting.push({ kind: 'task', label: 'Overdue task', title: title(i), meta: `${coll.name} · planned ${day}`, href: `#/notes/list/${coll.id}/${i.id}`, action: 'Open', since: day });
      }
    }
    if (coll.today?.mode === 'open') questions += items.filter(x => isOpen(coll, x)).length;
    if (coll.kind === 'learning') due += scheduler.trackStats(items, today).due;
  }
  return {
    waiting,
    counts: { today: todays.length, carried, questions, due },
    jobs: [],
    card: {
      title: 'Notes',
      text: `${todays.length} today · ${carried} carried over · ${questions} open questions · ${due} reviews due`,
      link: { label: 'To-do', href: '#/notes/list' },
      items: todays.slice(0, 5).map(t => ({ key: t.i.id, label: t.title, state: t.coll.name, href: `#/notes/list/${t.coll.id}/${t.i.id}` })),
    },
  };
}
