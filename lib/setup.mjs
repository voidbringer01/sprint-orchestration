import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { APP_DIR } from './project.mjs';

const TEMPLATE = join(APP_DIR, 'workspace-template');
const IGNORED = ['.config/', 'events/', 'wiki-cache/', 'runs/', 'context/'];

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

/** Adds the folders HQ keeps private (tokens, the event log, copies of wiki pages, headless runs) to the workspace's .gitignore; true when it changed it. */
export function ensureIgnored(dir) {
  const ignore = join(dir, '.gitignore');
  const had = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  const missing = IGNORED.filter(p => !new RegExp(`^${p.replace(/[.]/g, '\\.').replace(/\/$/, '')}/?$`, 'm').test(had));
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
