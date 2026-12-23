import { spawnSync } from 'node:child_process';

function check(name, ok, remedy) {
  console.log(ok ? 'OK    ' + name : 'FAIL  ' + name + ' - ' + remedy);
  if (!ok) process.exitCode = 1;
}

function runs(command, args) {
  return spawnSync(command, args, { stdio: 'ignore', windowsHide: true, timeout: 10000 }).status === 0;
}

check('Node.js ' + process.version, Number(process.versions.node.split('.')[0]) >= 22, 'Install Node.js 22 or newer.');
check('Git', runs('git', ['--version']), 'Install Git and add it to PATH.');
check('PowerShell 7+', runs('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'if ($PSVersionTable.PSVersion.Major -lt 7) { exit 1 }']),
  'Install PowerShell 7 and add pwsh to PATH.');
for (const name of ['marked', 'oxlint', '@oxlint/plugins']) {
  let installed = false;
  try { import.meta.resolve(name); installed = true; } catch { /* missing dependency */ }
  check(name, installed, 'Run npm ci including dev dependencies.');
}
