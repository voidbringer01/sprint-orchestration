import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { trackerTokens } from './tracker/index.mjs';
import { configDir } from './project.mjs';
import { execFileSync } from 'node:child_process';
import { windowsDpapi, refusal } from './ws/notes/vault.mjs';

const LEGACY_NAMES = ['BITBUCKET_TOKEN', 'JENKINS_TOKEN', ...trackerTokens(), 'WIKI_TOKEN'];
export const SECRET_NAMES = [...LEGACY_NAMES, 'GITHUB_HOST_TOKEN', 'SENTRY_TOKEN', 'GRAFANA_TOKEN', 'CALENDAR_URL'];
export const defaultSecretsPath = () => process.env.HQ_SECRETS ?? join(configDir(), 'secrets.bin');

// The API address is per profile. A token saved for one GitHub server must never follow a profile switch to another.
export const secretKey = (name, api) => name === 'GITHUB_HOST_TOKEN' ? name + '@' + new URL(api || 'https://api.github.com').origin : name;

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
    async get(name, api) { return (await load())[secretKey(name, api)] ?? null; },
    async status(api) {
      const d = await load();
      return Object.fromEntries(SECRET_NAMES.map(n => [n, d[secretKey(n, api)] ? 'file' : LEGACY_NAMES.includes(n) && env.read(n) ? 'environment' : null]));
    },
    set(name, value, api) {
      if (!SECRET_NAMES.includes(name)) return Promise.reject(bad(400, `Unknown token ${name}.`));
      if (typeof value !== 'string' || value.length > 4000 || /\s/.test(value)) return Promise.reject(bad(400, 'A token is one line without spaces, at most 4000 characters.'));
      return serial(async () => {
        const next = { ...await load() };
        const key = secretKey(name, api);
        if (value) next[key] = value; else delete next[key];
        await write(next);
      });
    },
    /** Moves tokens still in the Windows user environment into the file, then removes them there. */
    importFromEnvironment() {
      return serial(async () => {
        const next = { ...await load() };
        const moved = LEGACY_NAMES.filter(n => !next[n] && env.read(n));
        for (const n of moved) next[n] = env.read(n);
        if (moved.length) await write(next);
        for (const n of LEGACY_NAMES) if (next[n] && env.read(n)) env.remove(n);
        return moved;
      });
    },
  };
}
