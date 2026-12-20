// Local, interactive only. Never accept commands from a ticket, branch or remote.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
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
  return { cwd, tips, intents, conflicts, verified: false };
}

export function checkResolution(cwd, command, args) {
  const revision = () => {
    if (git(cwd, 'branch', '--show-current') !== 'codex/rehearsal' || git(cwd, 'status', '--porcelain'))
      throw new Error('Resolve conflicts and commit the rehearsal before testing.');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const sha = revision();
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
