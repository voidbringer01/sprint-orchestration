// Tests that start PowerShell 7 (pwsh.exe) pass `{ skip: needsPwsh }`: false when they can run, else the reason they are skipped.
import { spawnSync } from 'node:child_process';

const found = process.platform === 'win32'
  && !spawnSync('pwsh.exe', ['-NoProfile', '-Command', 'exit 0'], { windowsHide: true, timeout: 15000 }).error;

export const needsPwsh = process.platform !== 'win32' ? 'needs Windows and PowerShell 7 (pwsh.exe)'
  : found ? false : 'PowerShell 7 (pwsh.exe) is not installed or not on PATH';
