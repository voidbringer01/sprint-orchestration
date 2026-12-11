'use strict';
// Daily safety copies of all JSON files into <dataDir>/.backups/<date>/.
// Attached documents are not copied: they never change after being attached.
const fsp = require('fs').promises;
const path = require('path');
const { exists, localDate, stamp } = require('./fsutil.cjs');

const KEEP = 14;
const JSON_FILES = ['collection.json', 'items.json', 'trash.json'];

const backupsDir = (dataDir) => path.join(dataDir, '.backups');

async function createBackup(dataDir, name = stamp()) {
  const dest = path.join(backupsDir(dataDir), name);
  const temp = path.join(backupsDir(dataDir), `.tmp-${name}`);
  await fsp.rm(temp, { recursive: true, force: true });
  await fsp.mkdir(temp, { recursive: true });
  const collectionsDir = path.join(dataDir, 'collections');
  const entries = (await exists(collectionsDir)) ? await fsp.readdir(collectionsDir, { withFileTypes: true }) : [];
  for (const entry of entries) {
    if (!entry.isDirectory() || /^[._]/.test(entry.name)) continue;
    for (const file of JSON_FILES) {
      const source = path.join(collectionsDir, entry.name, file);
      if (!(await exists(source))) continue;
      await fsp.mkdir(path.join(temp, entry.name), { recursive: true });
      await fsp.copyFile(source, path.join(temp, entry.name, file));
    }
  }
  const workspace = path.join(dataDir, 'workspace.json');
  if (await exists(workspace)) await fsp.copyFile(workspace, path.join(temp, 'workspace.json'));
  await fsp.rm(dest, { recursive: true, force: true });
  await fsp.rename(temp, dest);
  return { name, path: dest };
}

async function listBackups(dataDir) {
  const dir = backupsDir(dataDir);
  if (!(await exists(dir))) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}/.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
}

async function pruneBackups(dataDir, keep = KEEP) {
  const names = await listBackups(dataDir);
  for (const name of names.slice(keep)) {
    await fsp.rm(path.join(backupsDir(dataDir), name), { recursive: true, force: true });
  }
}

// Creates today's backup if it does not exist yet. Returns it, or null.
async function ensureDailyBackup(dataDir, keep = KEEP) {
  const today = localDate();
  const names = await listBackups(dataDir);
  if (names.some((n) => n.startsWith(today))) return null;
  const result = await createBackup(dataDir, today);
  await pruneBackups(dataDir, keep);
  return result;
}

module.exports = { createBackup, listBackups, pruneBackups, ensureDailyBackup, backupsDir, KEEP };
