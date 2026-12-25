import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Absolute path of a command (where.exe), or null. HQ_CLAUDE may also be an absolute path.
 * npm puts an extensionless sh shim next to claude.cmd and where.exe lists it first; Windows can't run it.
 */
export async function which(cmd) {
  if (existsSync(cmd)) return cmd;
  try {
    const hits = (await run('where.exe', [cmd], { windowsHide: true })).stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return hits.find(h => /\.(exe|cmd|bat|ps1)$/i.test(h)) ?? null;
  } catch { return null; }
}

export async function findClaude(cmd = process.env.HQ_CLAUDE ?? 'claude') {
  const cli = await which(cmd);
  return { cli, ready: !!cli, message: cli ? 'CLI installed' : 'Claude Code CLI not found. Install it or copy the prompt.' };
}
