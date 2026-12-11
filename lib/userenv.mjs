// `setx` writes the Windows user environment, but terminals (and Windows Terminal tabs) opened before it keep
// the old one — so read missing variables from the registry. A variable set at all, even to '', wins.
import { execFileSync } from 'node:child_process';

/** { name: value } from this process's environment, else the Windows user environment; '' when set nowhere. */
export function readUserEnv(names) {
  return Object.fromEntries(names.map(name => {
    if (name in process.env || process.platform !== 'win32') return [name, process.env[name] ?? ''];
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      return [name, /REG_(?:EXPAND_)?SZ[ \t]+(.*)$/m.exec(out)?.[1].trim() ?? ''];
    } catch { return [name, '']; }
  }));
}
