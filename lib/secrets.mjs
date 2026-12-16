import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configDir } from './project.mjs';
import { execFileSync } from 'node:child_process';
import { windowsDpapi, refusal } from './ws/notes/vault.mjs';

export const SECRET_NAMES = ['BITBUCKET_TOKEN', 'GITHUB_TOKEN', 'JENKINS_TOKEN', 'TRACKER_TOKEN', 'WIKI_TOKEN'];
// GITHUB_TOKEN in the Windows environment belongs to other tools (gh, scripts): HQ never reads it there, nor removes it.
const FROM_ENV = SECRET_NAMES.filter(n => n !== 'GITHUB_TOKEN');
export const defaultSecretsPath = () => process.env.HQ_SECRETS ?? join(configDir(), 'secrets.bin');

const bad = (status, message) => Object.assign(new Error(message), { status });

const userEnv = {
  read: name => {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      return /REG_(?:EXPAND_)?SZ[ \t]+(.*)$/m.exec(out)?.[1].trim() || null;
    } catch { return null; }
  },
  remove: name => { try { execFileSync('reg', ['delete', 'HKCU\\Environment', '/v', name, '/f'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ } },
};

export const removeUserEnv = name => userEnv.remove(name);

/** Tokens for the outside services, DPAPI-encrypted for the Windows user; values never leave this module except to the caller. */
export function createSecrets({ path = defaultSecretsPath(), protect = windowsDpapi.protect, unprotect = windowsDpapi.unprotect, env = userEnv } = {}) {
  let data = null;
  let queue = Promise.resolve();

  async function load() {
    if (data) return data;
    data = existsSync(path) ? JSON.parse((await unprotect(readFileSync(path))).toString('utf8')) : {};
    return data;
  }

  async function write(next) {
    const why = refusal(path);
    if (why) throw bad(409, why.replace(/^Vault path/, 'Token file').replace('HQ_VAULT', 'HQ_SECRETS'));
    const bytes = await protect(Buffer.from(JSON.stringify(next), 'utf8'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path + '.tmp', bytes);
    renameSync(path + '.tmp', path);
    data = next;
  }

  const serial = fn => (queue = queue.then(fn, fn));

  return {
    path,
    load,
    async get(name) { return (await load())[name] ?? null; },
    async status() {
      const d = await load();
      return Object.fromEntries(SECRET_NAMES.map(n => [n, d[n] ? 'file' : FROM_ENV.includes(n) && env.read(n) ? 'environment' : null]));
    },
    set(name, value) {
      if (!SECRET_NAMES.includes(name)) return Promise.reject(bad(400, `Unknown token ${name}.`));
      if (typeof value !== 'string' || value.length > 4000 || /\s/.test(value)) return Promise.reject(bad(400, 'A token is one line without spaces, at most 4000 characters.'));
      return serial(async () => {
        const next = { ...await load() };
        if (value) next[name] = value; else delete next[name];
        await write(next);
      });
    },
    /** Moves tokens still in the Windows user environment into the file, then removes them there. */
    importFromEnvironment() {
      return serial(async () => {
        const next = { ...await load() };
        const moved = FROM_ENV.filter(n => !next[n] && env.read(n));
        for (const n of moved) next[n] = env.read(n);
        if (moved.length) await write(next);
        for (const n of FROM_ENV) if (next[n] && env.read(n)) env.remove(n);
        return moved;
      });
    },
  };
}
