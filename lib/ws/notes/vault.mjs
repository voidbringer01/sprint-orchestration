import { spawn } from 'node:child_process';
import { execFileOff } from '../../offthread.mjs';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { configDir } from '../../project.mjs';
import { dirname, join, resolve, sep } from 'node:path';

const IDLE_MS = 5 * 60_000;
const CLEAR_CLIPBOARD_S = 30;
const LIMITS = { name: 200, user: 200, url: 1000, notes: 5000, value: 10000 };

export const defaultPath = () => process.env.HQ_VAULT ?? join(configDir(), 'vault.bin');

const gitIgnored = p => { try { execFileSync('git', ['-C', dirname(p), 'check-ignore', '-q', p], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } };

const inside = (path, dir) => !!dir && (path + sep).toLowerCase().startsWith(resolve(dir).toLowerCase() + sep);

export function refusal(path) {
  const p = resolve(path);
  const roots = [process.env.OneDrive, process.env.OneDriveCommercial, process.env.OneDriveConsumer];
  if (roots.some(d => inside(p, d)) || /[\\/]onedrive( - [^\\/]+)?[\\/]/i.test(p)) return `Vault path ${p} is inside OneDrive; refused (set HQ_VAULT to a local folder).`;
  for (let d = dirname(p); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return gitIgnored(p) ? null : `Vault path ${p} is inside the git repository ${d} and not git-ignored; refused.`;
    if (dirname(d) === d) return null;
  }
}

const STDIN_BYTES = '[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())';

function powershell(script, stdin) {
  const ps = `$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'\n${script}`;
  const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true });
  p.stdin.end(stdin);
  return p;
}

const encoded = script => Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'\n${script}`, 'utf16le').toString('base64');

const dpapi = method => buf => execFileOff('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(`Add-Type -AssemblyName System.Security
[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${method}(${STDIN_BYTES}, $null, 'CurrentUser'))`)],
{ windowsHide: true, maxBuffer: 64 << 20 }, buf.toString('base64'))
  .then(r => Buffer.from(r.stdout.trim(), 'base64'), e => {
    throw new Error(`DPAPI ${method} failed: ${String(e.stderr ?? '').split(/\r?\n/).find(l => l.trim() && !l.startsWith('#<')) ?? `exit ${e.code}`}`.slice(0, 300));
  });

export const windowsDpapi = { protect: dpapi('Protect'), unprotect: dpapi('Unprotect') };

export const windowsClipboard = (value, clearAfterS) => new Promise((ok, fail) => {
  // shortcut: the 30 s clear lives in this PowerShell process; logoff or reboot ends it, which empties the clipboard anyway.
  const p = powershell(`$v = [Text.Encoding]::UTF8.GetString(${STDIN_BYTES})
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object Windows.Forms.DataObject
$d.SetText($v)
# keeps the value out of Win+V history and cloud clipboard sync
$d.SetData('ExcludeClipboardContentFromMonitorProcessing', (New-Object IO.MemoryStream(,[byte[]](1,0,0,0))))
$d.SetData('CanIncludeInClipboardHistory', (New-Object IO.MemoryStream(,[byte[]](0,0,0,0))))
$d.SetData('CanUploadToCloudClipboard', (New-Object IO.MemoryStream(,[byte[]](0,0,0,0))))
[Windows.Forms.Clipboard]::SetDataObject($d, $true)
'set'
Start-Sleep -Seconds ${Number(clearAfterS)}
if ((Get-Clipboard -Raw) -ceq $v) { Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::Clear() }`, Buffer.from(value, 'utf8').toString('base64'));
  p.stdout.once('data', () => ok());
  p.on('error', fail);
  p.on('close', code => fail(new Error(`Clipboard failed (PowerShell exit ${code}).`)));
});

const httpError = (status, message) => Object.assign(new Error(message), { status });
const text = (v, key) => {
  const s = String(v ?? '').trim();
  if (s.length > LIMITS[key]) throw httpError(400, `${key} is longer than ${LIMITS[key]} characters.`);
  return s;
};
const tagsOf = v => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(t => String(t).trim()).filter(Boolean).slice(0, 20).map(t => t.slice(0, 40));
const publicEntry = ({ value, ...rest }) => ({ ...rest, hasValue: !!value });
const oneLine = s => String(s).replace(/\s+/g, ' ');

export function createVault({ path = defaultPath(), protect = windowsDpapi.protect, unprotect = windowsDpapi.unprotect,
  clip = windowsClipboard, idleMs = IDLE_MS, now = Date.now } = {}) {
  let data = null, lockAt = 0, timer = null, queue = Promise.resolve();
  const tombstones = new Map();
  const auditPath = join(dirname(path), 'vault-audit.log');

  const lock = () => { data = null; lockAt = 0; tombstones.clear(); clearTimeout(timer); };
  const expired = () => { if (data && now() >= lockAt) lock(); };
  const touch = () => {
    lockAt = now() + idleMs;
    clearTimeout(timer);
    timer = setTimeout(lock, idleMs);
    timer.unref?.();
  };
  const open = () => {
    expired();
    if (!data) throw httpError(423, 'Vault is locked.');
    touch();
    return data;
  };
  const find = id => open().entries.find(e => e.id === id) ?? (() => { throw httpError(404, 'No such vault entry.'); })();
  const audit = async (action, entry) => {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(auditPath, `${new Date(now()).toISOString()}\t${action}\t${entry.id}\t${oneLine(entry.name)}\n`);
  };

  async function load() {
    if (!existsSync(path)) return { version: 1, entries: [] };
    const plain = await unprotect(await readFile(path));
    let parsed;
    try { parsed = JSON.parse(plain.toString('utf8')); } catch { parsed = null; }
    if (!Array.isArray(parsed?.entries)) throw httpError(500, 'Vault file could not be read.');
    return parsed;
  }
  const save = () => {
    const plain = Buffer.from(JSON.stringify(data), 'utf8');
    return queue = queue.catch(() => {}).then(async () => {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, await protect(plain));
      await rename(tmp, path);
    });
  };
  const state = () => ({ locked: !data, lockAt: data ? new Date(lockAt).toISOString() : null, idleMs, path,
    entries: data ? data.entries.map(publicEntry).sort((a, b) => a.name.localeCompare(b.name)) : [],
    deleted: [...tombstones.values()].map(publicEntry) });

  const routes = {
    'GET ': () => { expired(); return state(); },
    'POST unlock': async () => { data ??= await load(); touch(); return state(); },
    'POST lock': () => { lock(); return state(); },
    'POST save': async body => {
      const d = open();
      const fields = { name: text(body.name, 'name'), user: text(body.user, 'user'), url: text(body.url, 'url'), notes: text(body.notes, 'notes'), tags: tagsOf(body.tags) };
      if (!fields.name) throw httpError(400, 'Name is required.');
      const value = body.value == null || body.value === '' ? null : String(body.value);
      if (value != null && value.length > LIMITS.value) throw httpError(400, `value is longer than ${LIMITS.value} characters.`);
      const updatedAt = new Date(now()).toISOString();
      const entry = body.id ? Object.assign(find(body.id), fields, value != null ? { value } : {}, { updatedAt })
        : { id: randomUUID(), ...fields, value: value ?? '', updatedAt };
      if (!body.id) d.entries.push(entry);
      await save();
      await audit(body.id ? 'edit' : 'create', entry);
      return { entry: publicEntry(entry) };
    },
    'POST delete': async body => {
      const d = open(), entry = find(body.id);
      d.entries = d.entries.filter(e => e !== entry);
      tombstones.set(entry.id, entry);
      await save();
      await audit('delete', entry);
      return { deleted: publicEntry(entry) };
    },
    'POST undo': async body => {
      const d = open(), entry = tombstones.get(body.id);
      if (!entry) throw httpError(404, 'Nothing to restore: the vault was locked since, or the entry was not deleted.');
      tombstones.delete(entry.id);
      d.entries.push(entry);
      await save();
      await audit('restore', entry);
      return { entry: publicEntry(entry) };
    },
    'POST reveal': async body => {
      const entry = find(body.id);
      await audit('reveal', entry);
      return { id: entry.id, value: entry.value };
    },
    'POST copy': async body => {
      const entry = find(body.id);
      await clip(entry.value, CLEAR_CLIPBOARD_S);
      await audit('copy', entry);
      return { ok: true, clearsInS: CLEAR_CLIPBOARD_S };
    },
  };

  async function handle(req, res, subpath, ctx) {
    const route = routes[`${req.method} ${subpath.replace(/^\/+|\/+$/g, '')}`];
    if (!route) return false;
    const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    const refused = refusal(path);
    if (refused) { send(409, { error: refused }); return true; }
    try {
      const body = req.method === 'POST' ? await ctx.readBody().catch(() => { throw httpError(400, 'Body is not JSON.'); }) : {};
      send(200, await route(body ?? {}));
    } catch (e) {
      send(e.status ?? 500, { error: e.message });
    }
    return true;
  }

  return { handle, lock, auditPath };
}

let vault;
export const handle = (req, res, subpath, ctx) => (vault ??= createVault()).handle(req, res, subpath, ctx);
