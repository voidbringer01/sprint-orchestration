import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeJson } from './json-file.mjs';
import { APP_DIR } from './project.mjs';

const TEMPLATE = join(APP_DIR, 'workspace-template');
const IGNORED = ['.config/', 'events/', 'wiki-cache/', 'runs/', 'context/', 'pipelines/', 'findings/', 'errors/', 'local-reviews/'];

const filesIn = dir => readdirSync(dir).flatMap(f => (statSync(join(dir, f)).isDirectory() ? filesIn(join(dir, f)) : [join(dir, f)]));

export function fill(text, instance) {
  const v = {
    PROJECT: instance.projectKey,
    BASE: instance.baseBranch || 'develop',
    FEATURE: instance.featurePrefix || 'feature/',
    BUG: instance.bugPrefix || 'bugfix/',
    REPOS_ROOT: instance.reposRoot,
    WORKTREES_ROOT: instance.worktreesRoot || `${instance.reposRoot}\\_worktrees`,
    CLONE_HINT: instance.gitWorkspace ? ` (\`git clone https://bitbucket.org/${instance.gitWorkspace}/<repo>.git ${instance.reposRoot}\\<repo>\`)` : '',
  };
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => v[k] ?? m);
}

/** Other servers in the file are the user's, who may want to commit them. */
function hasOnlyOurMcp(dir) {
  try {
    const config = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8'));
    return Object.keys(config).join() === 'mcpServers' && Object.keys(config.mcpServers).join() === 'sprint-hq';
  } catch { return false; }
}

/** Adds what HQ keeps private (tokens, the event log, copies of wiki pages, headless runs, a .mcp.json with only HQ's entry) to the workspace's .gitignore; true when it changed it. */
export function ensureIgnored(dir) {
  const ignore = join(dir, '.gitignore');
  const had = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  const missing = [...IGNORED, ...(hasOnlyOurMcp(dir) ? ['.mcp.json'] : [])].filter(p => !new RegExp(`^${p.replace(/[.]/g, '\\.').replace(/\/$/, '')}/?$`, 'm').test(had));
  if (!missing.length) return false;
  writeFileSync(ignore, had + (had && !had.endsWith('\n') ? '\n' : '') + missing.map(p => p + '\n').join(''));
  return true;
}

/** Creates the workspace folder from workspace-template (never overwrites a file), the .config ignore and, optionally, a git repo. */
export function seedWorkspace(dir, instance, { gitInit = true } = {}) {
  const created = [];
  for (const src of filesIn(TEMPLATE)) {
    const rel = relative(TEMPLATE, src);
    // Presets are read from the app folder: a copy would hide every later change to the built-in texts.
    if (rel.replace(/\\/g, '/').startsWith('templates/presets/')) continue;
    const dest = join(dir, rel);
    if (existsSync(dest)) continue;
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(dest, fill(readFileSync(src, 'utf8'), instance));
    created.push(rel.replace(/\\/g, '/'));
  }
  for (const d of ['.config', 'reviews', join('notes', 'collections')]) mkdirSync(join(dir, d), { recursive: true });
  if (ensureIgnored(dir)) created.push('.gitignore');
  let git = existsSync(join(dir, '.git'));
  if (gitInit && !git) {
    execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true, stdio: 'ignore' });
    git = true;
  }
  return { created, git };
}

/** A Kanban workspace's one board, board/README.md, with an empty ticket table; true when it wrote the file. */
export function ensureBoard(dir, instance) {
  const file = join(dir, 'board', 'README.md');
  if (instance.method !== 'kanban' || existsSync(file)) return false;
  mkdirSync(join(dir, 'board'), { recursive: true });
  writeFileSync(file, `# ${instance.projectKey || 'Project'} board\n\n| Ticket | Title | Type / SP | Repos | Status | Plan |\n|---|---|---|---|---|---|\n`);
  return true;
}

const mcpServer = port => ({ command: process.execPath, args: [join(APP_DIR, 'scripts', 'mcp.mjs')], env: { HQ_PORT: String(port) } });

/** Writes HQ's server alone to .config, in the form Copilot reads, for the agents that do not read the workspace .mcp.json. */
export function mcpFile(dir, port) {
  const file = join(dir, '.config', 'mcp.json');
  writeFileSync(file, JSON.stringify({ mcpServers: { 'sprint-hq': { type: 'local', tools: ['*'], ...mcpServer(port) } } }, null, 2));
  return file;
}

/**
 * Adds, updates or removes only the sprint-hq entry of the workspace .mcp.json; true when it wrote the file.
 * Throws, and leaves the file alone, when it is not a JSON object.
 */
export function syncMcp(dir, on, port) {
  const file = join(dir, '.mcp.json');
  let config = {};
  if (existsSync(file)) {
    const unreadable = () => new Error(`${file} is not a JSON object, so the sprint-hq entry was not ${on ? 'added' : 'removed'}. Fix the file and save Settings.`);
    try { config = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { throw unreadable(); }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw unreadable();
  }
  if (!on && !config.mcpServers?.['sprint-hq']) return false;
  const servers = { ...config.mcpServers };
  if (on) servers['sprint-hq'] = mcpServer(port);
  else delete servers['sprint-hq'];
  const next = { ...config, mcpServers: servers };
  if (JSON.stringify(next) === JSON.stringify(config)) return false;
  writeJson(file, next);
  if (existsSync(join(dir, '.git'))) ensureIgnored(dir);
  return true;
}
