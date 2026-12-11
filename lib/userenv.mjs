// `setx` writes the Windows user environment, but terminals (and Windows Terminal tabs) opened before it keep
// the old one — so fill in missing variables from the registry. A variable set at all, even to '', wins
// (tests set '' to stay offline).
import { execFileSync } from 'node:child_process';

export function loadUserEnv(names) {
  if (process.platform !== 'win32') return;
  for (const name of names) {
    if (name in process.env) continue;
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const value = /REG_(?:EXPAND_)?SZ[ \t]+(.*)$/m.exec(out)?.[1].trim();
      if (value) process.env[name] = value;
    } catch { /* not set */ }
  }
}
