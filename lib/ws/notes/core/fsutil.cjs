'use strict';
// Small file helpers shared by the store, settings and backups.
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

// OneDrive and virus scanners briefly lock files; these errors are worth a retry.
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(file) {
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM from Notepad & co.
  return JSON.parse(text);
}

// Write to a temp file, fsync, then rename over the target, so a crash or
// power loss never leaves a half-written JSON file behind.
async function writeFileAtomic(file, content) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  const handle = await fsp.open(tmp, 'w');
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (attempt >= 7 || !RETRYABLE.has(err.code)) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
      await sleep(40 * 2 ** attempt);
    }
  }
}

async function moveWithRetry(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      if (err.code === 'EXDEV') {
        await fsp.cp(from, to, { recursive: true });
        await fsp.rm(from, { recursive: true, force: true });
        return;
      }
      if (attempt >= 5 || !RETRYABLE.has(err.code)) throw err;
      await sleep(80 * 2 ** attempt);
    }
  }
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Filesystem-friendly timestamp, e.g. 2026-09-29_101530
function stamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${localDate(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

module.exports = { readJson, writeFileAtomic, moveWithRetry, exists, localDate, stamp, sleep };
