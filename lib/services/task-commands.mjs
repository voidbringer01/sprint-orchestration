import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, delimiter } from 'node:path';
import { git, normPath } from '../git.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const real = path => realpathSync.native(path);
const file = path => {
  try { return statSync(path).isFile(); } catch { return false; }
};

export async function checkout(r) {
  const { worktree, branch } = r.state;
  if (!worktree || !branch) throw new Error('Create a ticket worktree first.');
  const cwd = real(worktree);
  const query = (dir, ...args) => git(dir, ['rev-parse', ...args]).then(s => s.trim());
  const [common, root, head, status] = await Promise.all([
    query(r.path, '--path-format=absolute', '--git-common-dir'),
    query(cwd, '--path-format=absolute', '--git-common-dir', '--absolute-git-dir', '--show-toplevel', '--abbrev-ref', 'HEAD'),
    query(cwd, 'HEAD'), git(cwd, ['status', '--porcelain']),
  ]);
  const [shared, local, top, current] = root.split(/\r?\n/);
  const lock = normPath(real(common));
  if (lock !== normPath(real(shared)) || lock === normPath(real(local)) || normPath(real(top)) !== normPath(cwd)
    || current !== branch || current === 'HEAD') throw new Error('Use the linked worktree on the ticket branch. Rescan after changing branches.');
  return { lock, cwd, branch, head, dirty: status.split('\n').filter(Boolean).length };
}

// Search absolute PATH entries only. A build must never resolve a global tool from its working directory.
export function findTool(name, cwd) {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder)) continue;
    const path = join(folder, name);
    if (!file(path)) continue;
    const target = real(path);
    if (!normPath(target).startsWith(normPath(cwd) + '/')) return target;
  }
  return null;
}

function readInput(cwd, name) {
  const path = join(cwd, name);
  if (!existsSync(path)) return null;
  if (!file(path) || normPath(real(path)) !== normPath(path) || statSync(path).size > 2 ** 20) throw new Error('Invalid build file.');
  return readFileSync(path, 'utf8');
}

const npmName = /^npm run ([a-zA-Z0-9][a-zA-Z0-9:_.-]*)$/;
const maven = /^mvn (?:-B )?(?:test|package|verify|[a-zA-Z0-9][a-zA-Z0-9_.-]*:[a-zA-Z0-9_-]+)$/;
const defaults = { test: 'test', lint: null, build: 'package' };

export function discover(info, overrides = {}, tool = findTool) {
  const { cwd } = info;
  let manifest, scripts, pom, wrapper, npmError, mvnError;
  try {
    manifest = readInput(cwd, 'package.json');
    scripts = manifest && JSON.parse(manifest)?.scripts;
  } catch { npmError = 'Cannot read package.json. Check its size and JSON syntax.'; }
  try {
    pom = readInput(cwd, 'pom.xml');
    wrapper = readInput(cwd, 'mvnw.cmd');
  } catch { mvnError = 'Check pom.xml and mvnw.cmd. Use regular files up to 1 MiB.'; }
  const has = name => typeof scripts?.[name] === 'string' && !!scripts[name].trim();
  const choices = [];
  const issues = new Set();
  if (npmError) issues.add(npmError);
  if (mvnError) issues.add(mvnError);
  for (const [id, goal] of Object.entries(defaults)) {
    const explicit = overrides[id];
    if (explicit === '-') continue;
    const script = id === 'test' && has('test:ci') ? 'test:ci' : id;
    const npm = has(script), mvn = pom != null && goal;
    const problem = text => issues.add(id + ': ' + text);
    if (!explicit && npm && mvn) { problem('Choose npm or Maven in REPOS.md.'); continue; }
    const command = explicit || (npm ? 'npm run ' + script : mvn ? 'mvn -B ' + goal : '');
    if (!command) continue;
    if (command.length > 256 || /[\r\n]/.test(command)) { problem('Invalid task command.'); continue; }
    const match = npmName.exec(command);
    const source = explicit ? 'REPOS.md' : match ? 'package.json' : 'pom.xml';
    if (match) {
      if (!has(match[1])) { problem('Missing npm script.'); continue; }
      const cli = tool('node_modules/npm/bin/npm-cli.js', cwd) ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
      if (!file(cli)) { problem('Install npm alongside Node.js.'); continue; }
      const name = match[1];
      const hooks = ['pre' + name, name, 'post' + name].filter(has);
      const args = [cli, 'run', name];
      choices.push({ id, source, file: process.execPath, args, command, script: hooks.map(k => k + ': ' + scripts[k]).join('\n'),
        fingerprint: digest([info, source, command, args, manifest]) });
    } else if (maven.test(command)) {
      if (mvnError || !pom) { problem('Missing or unreadable pom.xml.'); continue; }
      const launcher = wrapper != null ? join(cwd, 'mvnw.cmd') : tool('mvn.cmd', cwd);
      if (!launcher) { problem('Install Maven or add mvnw.cmd.'); continue; }
      if (/["%!\r\n]/.test(launcher)) { problem('Unsupported Maven launcher path.'); continue; }
      const args = command.split(' ').slice(1);
      const display = `"${launcher}" ${args.join(' ')}`;
      choices.push({ id, source, file: join(process.env.SystemRoot, 'System32', 'cmd.exe'),
        args: ['/d', '/v:off', '/s', '/c', '"' + display + '"'], windowsVerbatimArguments: true,
        command: display, fingerprint: digest([info, source, display, pom, wrapper]) });
    } else problem('Invalid override. Use npm run <script> or a supported Maven goal.');
  }
  if (manifest && !npmError && file(join(cwd, 'package-lock.json'))) {
    const cli = tool('node_modules/npm/bin/npm-cli.js', cwd) ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    if (file(cli)) choices.push({ id: 'audit', source: 'package-lock.json', file: process.execPath,
      command: 'npm audit --json', args: [cli, 'audit', '--json'], fingerprint: digest([info, cli, manifest, 'audit']) });
  }
  return { choices, issues: [...issues] };
}
