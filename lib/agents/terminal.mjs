import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { APP_DIR } from '../project.mjs';
import { mcpFile } from '../setup.mjs';
import { which } from './claude.mjs';

const LAUNCHER = join(APP_DIR, 'scripts', 'start-agent.ps1');

export function createTerminal({ hq, port, featureOn, hooksFile, httpError, find = which, start = spawn }) {
  /** New Windows Terminal window in `cwd` running the launcher script with `args` (-PromptFile or -Resume), plus what HQ adds to that agent: hooks once turned on, its MCP server. */
  return async function openTerminal(cwd, title, args, agent) {
    const { cli } = agent, [wt, pwsh] = await Promise.all([find('wt.exe'), find('pwsh.exe')]);
    if (!wt) throw httpError(409, 'Windows Terminal (wt.exe) not found.');
    const cliArgs = agent.id !== 'claude'
      ? [agent.id === 'copilot' ? '-Copilot' : '-Codex', cli, ...(agent.demo ? ['-DemoScript', agent.demo] : []),
        ...(featureOn('mcp') && cwd === hq ? ['-McpFile', mcpFile(hq, port)] : [])]
      : [...(existsSync(hooksFile()) ? ['-Settings', hooksFile()] : []), '-Claude', cli];
    const child = start(wt, ['-w', 'new', 'new-tab', '--title', title.replace(/[;\r\n]/g, ' ').slice(0, 120), '-d', cwd,
      pwsh ?? 'powershell.exe', '-NoExit', '-NoProfile', '-File', LAUNCHER, ...args, ...cliArgs],
    { detached: true, stdio: 'ignore', windowsHide: false });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    child.unref();
  };
}
