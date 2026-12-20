// Local, interactive only. Never accept commands from a ticket, branch or remote.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function mergeObject(base, left, right) {
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  if (![base, left, right].every(plain)) return null;
  const merged = Object.create(null);
  for (const key of new Set([base, left, right].flatMap(Object.keys))) {
    const [a, b, c] = [base, left, right].map(object => Object.hasOwn(object, key) ? JSON.stringify(object[key]) : undefined);
    if (b !== c && a !== b && a !== c) return null;
    const chosen = a === b ? c : b;
    if (chosen !== undefined) merged[key] = JSON.parse(chosen);
  }
  return merged;
}

function suggest(cwd, path) {
  if (path.endsWith('.json')) {
    try {
      const versions = [1, 2, 3].map(stage => JSON.parse(git(cwd, 'show', ':' + stage + ':' + path)));
      const proposed = mergeObject(...versions);
      if (proposed) return { path, proposed, reason: 'Only independent property changes. Check the combined behavior.' };
    } catch { /* non-JSON, binary or a missing stage */ }
  }
  return { path, reason: 'Review both changes against the base. Resolve overlapping edits manually.' };
}

export function rehearse(repo, left, right) {
  const tips = [left, right].map(ref => git(repo, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}'));
  const intents = tips.map((tip, i) => git(repo, 'log', '-8', '--oneline', tips[1 - i] + '..' + tip));
  const cwd = mkdtempSync(join(tmpdir(), 'hq-rehearse-'));
  git(cwd, 'clone', '--no-checkout', '--no-hardlinks', '--', resolve(repo), '.');
  git(cwd, 'remote', 'remove', 'origin');
  git(cwd, 'switch', '-c', 'codex/rehearsal', tips[0]);
  try {
    git(cwd, '-c', 'user.name=HQ', '-c', 'user.email=hq@example.invalid', '-c', 'merge.conflictStyle=diff3',
      'merge', '--no-commit', '--no-ff', tips[1]);
  } catch (e) {
    if (!git(cwd, 'ls-files', '-u')) throw e;
  }
  const conflicts = git(cwd, 'diff', '--name-only', '--diff-filter=U');
  const files = git(cwd, 'diff', '--name-only', '--diff-filter=U', '-z').split('\0').filter(Boolean);
  const suggestions = files.slice(0, 20).map(path => suggest(cwd, path));
  writeFileSync(join(cwd, '.git', 'hq-tips.json'), JSON.stringify(tips));
  return { cwd, tips, intents, conflicts, suggestions, verified: false };
}

export function checkResolution(cwd, command, args) {
  const revision = () => {
    if (git(cwd, 'branch', '--show-current') !== 'codex/rehearsal' || git(cwd, 'status', '--porcelain'))
      throw new Error('Resolve conflicts and commit the rehearsal before testing.');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const sha = revision();
  const tips = JSON.parse(readFileSync(join(cwd, '.git', 'hq-tips.json'), 'utf8'));
  for (const tip of tips) git(cwd, 'merge-base', '--is-ancestor', tip, sha);
  execFileSync(command, args, { cwd, stdio: 'inherit' });
  if (revision() !== sha) throw new Error('Revision changed during checks.');
  return { sha, verified: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, path, a, ...rest] = process.argv.slice(2);
  if (action === 'prepare' && rest.length === 1) {
    const result = rehearse(path, a, rest[0]);
    console.log(result);
    console.log('Review both commit lists. Keep compatible edits from both sides of each diff3 marker. Commit only inside the disposable clone and run a fresh check.');
  } else if (action === 'check' && a) console.log(checkResolution(path, a, rest));
  else throw new Error('Use prepare <repo> <left> <right> or check <clone> <executable> [args].');
}
