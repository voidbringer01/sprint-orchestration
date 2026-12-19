import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const sessionFlags = new Map();
/** The option that starts a session with an ID HQ picks: newer versions have one of its own. */
export async function sessionFlag(cli) {
  if (!sessionFlags.has(cli)) {
    const { stdout } = await run(cli, ['--help'], { windowsHide: true, timeout: 10000, maxBuffer: 1 << 20 });
    sessionFlags.set(cli, /\s--session-id\s/.test(stdout) ? '--session-id' : '--resume');
  }
  return sessionFlags.get(cli);
}

// Only pass ticket text to the native GitHub CLI. A .cmd shim would parse the prompt as shell input.
export async function probeCopilot(override = process.env.HQ_COPILOT, exec = run) {
  const options = { windowsHide: true, timeout: 10000, maxBuffer: 32768 };
  try {
    const paths = override ? [override] : (await exec('where.exe', ['copilot.exe'], options)).stdout.trim().split(/\r?\n/);
    for (const cli of paths) {
      if (!isAbsolute(cli) || !/\.exe$/i.test(cli)) continue;
      const { stdout } = await exec(cli, ['--version'], { ...options, env: { ...process.env, COPILOT_AUTO_UPDATE: 'false' } });
      const version = stdout.trim().split(/\r?\n/)[0];
      if (/^GitHub Copilot CLI \d+\./i.test(version)) return { ready: true, cli, version, message: version + ' Sign in to Copilot before starting work.' };
    }
  } catch { /* unavailable or failed version check */ }
  return { ready: false, message: 'Install GitHub Copilot CLI or set HQ_COPILOT to its full .exe path.' };
}
