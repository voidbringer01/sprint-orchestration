'use strict';
// The complete API between UI and backend, as a map of channel -> function.
// Electron exposes it over IPC (main.js); the browser dev server over HTTP.
const fsp = require('fs').promises;
const { fileURLToPath } = require('url');
const backup = require('./backup.cjs');
const { TEMPLATES } = require('./templates.cjs');

const templateSummaries = () =>
  Object.entries(TEMPLATES).map(([id, t]) => ({
    id,
    name: t.name,
    description: t.description,
    kind: t.kind || null,
    fields: t.fields.map((f) => ({ name: f.name, type: f.type })),
  }));

// Decides how a user-entered link is opened: in the browser, chat or mail client,
// or as a local/network path in Explorer. Anything else is refused.
function classifyLink(raw) {
  const url = String(raw ?? '')
    .trim()
    .replace(/^"(.*)"$/, '$1') // Explorer's "Copy as path" adds quotes
    .replace(/^<(.*)>$/, '$1');
  if (!url) return null;
  if (/^(https?|mailto|msteams|tel):/i.test(url)) return { type: 'external', value: url };
  if (/^www\./i.test(url)) return { type: 'external', value: `https://${url}` };
  if (/^file:\/\//i.test(url)) {
    try {
      return { type: 'path', value: fileURLToPath(url) };
    } catch {
      return null;
    }
  }
  if (/^[a-zA-Z]:[\\/]/.test(url) || /^\\\\[^\\]/.test(url)) return { type: 'path', value: url };
  return null;
}

function createHandlers(ctx) {
  const store = () => ctx.store;
  const host = ctx.host;

  const openLink = (url) => {
    const link = classifyLink(url);
    if (!link) throw new Error(`Don't know how to open "${url}". Use a web link (https://…) or a file path (C:\\… or \\\\server\\…).`);
    return link.type === 'external' ? host.openExternal(link.value) : host.openPath(link.value);
  };

  return {
    'app:getState': async () => ({ ...(await host.getState()), templates: templateSummaries() }),
    'settings:update': (patch) => host.updateSettings(patch),

    'collection:create': (input) => store().createCollection(input),
    'collection:update': (id, patch) => store().updateCollection(id, patch),
    'collection:delete': (id) => store().deleteCollection(id),
    'collection:reorder': (ids) => store().reorderCollections(ids),

    'item:create': (collectionId, values, options) => store().createItem(collectionId, values, options),
    'item:update': (collectionId, itemId, patch) => store().updateItem(collectionId, itemId, patch),
    'item:delete': (collectionId, itemId) => store().deleteItem(collectionId, itemId),
    'item:restore': (collectionId, itemId, index) => store().restoreItem(collectionId, itemId, index),
    'item:move': (collectionId, itemId, toIndex) => store().moveItem(collectionId, itemId, toIndex),
    'item:transfer': (fromId, itemId, toId) => store().transferItem(fromId, itemId, toId),
    'item:createMany': (collectionId, valuesList, options) => store().createItems(collectionId, valuesList, options),

    'review:add': (collectionId, itemId, rating) => store().addReview(collectionId, itemId, rating),
    'review:undo': (collectionId, itemId, at) => store().undoReview(collectionId, itemId, at),

    'docs:pick': () => host.pickFiles(),
    'docs:attach': (collectionId, itemId, fieldId, paths) => store().attachFiles(collectionId, itemId, fieldId, paths),
    'docs:detach': (collectionId, itemId, fieldId, docId) => store().detachDoc(collectionId, itemId, fieldId, docId),
    'docs:open': (collectionId, doc) =>
      doc?.kind === 'link' ? openLink(doc.url) : host.openPath(store().resolveDocPath(collectionId, doc?.path)),
    'docs:reveal': (collectionId, doc) => host.revealPath(store().resolveDocPath(collectionId, doc?.path)),
    'link:open': (url) => openLink(url),
    'clipboard:write': (text) => host.writeClipboard(String(text ?? '')),

    'data:openFolder': () => host.openPath(store().dataDir),
    'data:pickFolder': () => host.pickDataFolder(),
    'data:changeFolder': (dir, options) => host.changeDataDir(dir, options),
    'data:reload': async () => {
      await store().flush();
      await store().load();
      return host.getState();
    },

    'backup:now': async () => {
      const result = await backup.createBackup(store().dataDir);
      await backup.pruneBackups(store().dataDir);
      return result;
    },
    'backup:list': () => backup.listBackups(store().dataDir),
    'backup:openFolder': async () => {
      const dir = backup.backupsDir(store().dataDir);
      await fsp.mkdir(dir, { recursive: true });
      return host.openPath(dir);
    },

    // After quick add from another app: hide/minimize again or hand focus back.
    'window:return': (to) => host.returnFocus(['hidden', 'minimized', 'background'].includes(to) ? to : null),
  };
}

module.exports = { createHandlers, classifyLink };
