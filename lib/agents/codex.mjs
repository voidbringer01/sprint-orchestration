import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join, isAbsolute } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 5000, maxBuffer: 32768 };

// An unrelated npm "codex" package also installs codex.cmd. Never pass it a prompt.
// Resolve npm's native binary directly to avoid cmd.exe interpreting user text.
export function nativeCandidates(paths) {
  const candidates = [];

  for (const path of paths) {
    if (!isAbsolute(path)) continue;

    if (/\.exe$/i.test(path)) candidates.push(path);
    else if (/codex\.(cmd|ps1)$/i.test(path)) {
      const pkg = join(dirname(path), 'node_modules', '@openai', 'codex');

      try {
        if (JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).name !== '@openai/codex') continue;
        const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
        const target = arch === 'arm64' ? 'aarch64' : 'x86_64';

        for (const root of [pkg, join(pkg, 'node_modules', '@openai', 'codex-win32-' + arch)]) {
          const exe = join(root, 'vendor', target + '-pc-windows-msvc', 'codex', 'codex.exe');

          if (existsSync(exe)) candidates.push(exe);
        }
      } catch { /* unrelated or incomplete npm installation */ }
    }
  }

  return [...new Set(candidates)];
}

export async function probeCodex(override = process.env.HQ_CODEX, exec = run) {
  let paths = override ? [override] : [];

  if (!override) {
    try { paths = (await exec('where.exe', ['codex'], options)).stdout.trim().split(/\r?\n/).filter(Boolean); } catch { /* not installed */ }
  }

  for (const cli of nativeCandidates(paths)) {
    try {
      const version = (await exec(cli, ['--version'], options)).stdout.trim();

      if (!/^codex-cli \d+\./.test(version)) continue;
      const result = await exec(cli, ['login', 'status'], options).catch(e => e);
      const status = [result.stdout, result.stderr].join('\n');

      if (/not logged in/i.test(status)) return { cli, version, login: true, message: 'Sign in to Codex, then check again.' };

      if (result.code || !/logged in/i.test(status)) return { cli, version, message: 'Cannot verify Codex sign-in. Run login status in Terminal.' };

      return { cli, version, ready: true, message: /ChatGPT/i.test(status) ? 'Signed in with ChatGPT' : /API key/i.test(status) ? 'Signed in with an API key' : 'Signed in to Codex' };
    } catch { /* try the next PATH entry */ }
  }

  return { message: paths.length ? 'Could not verify OpenAI Codex at ' + paths[0] + '. Set HQ_CODEX to the full path of codex.exe.' : 'OpenAI Codex CLI not found. Install Codex or set HQ_CODEX.' };
}
