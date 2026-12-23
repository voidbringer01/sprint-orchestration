// The review screen: a ticket's change in one repo, compared between Git trees. The worktree as it is now becomes a tree in
// a temporary folder (its own index and object store), so new files are in it and the user's repository stays as it is.
import { copyFileSync, existsSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contractChanges } from '../contracts.mjs';
import { git } from '../git.mjs';
import { fitLines, groupOf, indentOnly, parsePatch, parseRaw } from '../patch.mjs';

const MAX_NEW_FILE = 1 << 20, MAX_WHOLE = 1 << 20, MAX_LINES = 5000;
const SCOPES = ['all', 'local'];
// The user's own diff settings must not change what is parsed here.
const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', '-M'];

/** The worktree as a tree whose new objects are in `dir`: { tree, left }; left = new files that are too big, and nested repositories. */
export async function snapshot(worktree, dir) {
  const pathOf = async name => (await git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', name])).trim();
  const [index, objects, others] = await Promise.all([pathOf('index'), pathOf('objects'), git(worktree, ['ls-files', '--others', '--exclude-standard', '-z'])]);
  const left = others.split('\0').filter(f => {
    if (!f) return false;
    if (f.endsWith('/')) return true;
    try { return lstatSync(join(worktree, f)).size > MAX_NEW_FILE; } catch { return false; } // gone since the list was made
  });
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index'), GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
  // A copy knows which files are unchanged; an index built from HEAD would make git read every file again.
  if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
  const paths = join(dir, 'paths');
  writeFileSync(paths, [':/', ...left.map(f => `:(top,exclude,literal)${f.replace(/\/$/, '')}`)].join('\0'));
  await git(worktree, ['add', '-A', `--pathspec-from-file=${paths}`, '--pathspec-file-nul'], { env });
  return { tree: (await git(worktree, ['write-tree'], { env })).trim(), left };
}

export function createReviews({ ticketRepos, httpError }) {
  /** Runs fn({ diff, from, to, … }) with the two trees of a scope; the temporary objects are gone afterwards. */
  async function compare(t, { repo, scope = 'all' }, fn) {
    if (!SCOPES.includes(scope)) throw httpError(400, `scope must be one of: ${SCOPES.join(', ')}.`);
    const r = (await ticketRepos(t))[Number(repo)];
    if (!r) throw httpError(400, 'Unknown repo.');
    const { branch, ref, baseRef } = r.state, worktree = existsSync(r.state.worktree ?? '') ? r.state.worktree : null;
    if (!branch) throw httpError(409, `${r.name} has no branch for this ticket yet.`);
    if (scope === 'local' && !worktree) throw httpError(409, `${r.name} has no worktree for ${branch}, so nothing can be uncommitted.`);
    const cwd = worktree ?? r.scan.path, temp = mkdtempSync(join(tmpdir(), 'hq-review-'));
    try {
      const head = (await git(cwd, ['rev-parse', '--verify', worktree ? 'HEAD' : ref])).trim();
      const { tree, left } = worktree ? await snapshot(worktree, temp) : { tree: (await git(cwd, ['rev-parse', `${head}^{tree}`])).trim(), left: [] };
      // Without a base branch, or with one that has no common commit, only what is not committed can be compared.
      const base = baseRef ? (await git(cwd, ['merge-base', baseRef, head]).catch(() => head)).trim() : head;
      const env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: temp };
      const diff = (args, paths = []) => git(cwd, [...DIFF, ...args, '--', ...paths.map(p => `:(top,literal)${p}`)], { env });
      const changed = async (from, more = []) => parseRaw(...await Promise.all([['--raw', '--no-abbrev'], ['--numstat']].map(what => diff([...what, '-z', ...more, from, tree]))));
      return await fn({ r, cwd, env, diff, changed, head, base, tree, left, worktree, from: scope === 'local' ? head : base });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }

  /** The files whose change is only another indentation. Git names the candidates; their lines decide. */
  async function indented({ diff, changed, from, tree }, files) {
    if (!files.some(f => f.status === 'modified' && f.del)) return new Set();
    const beyondSpaces = new Set((await changed(from, ['-w'])).filter(f => f.add || f.del || f.binary).map(f => f.path));
    const paths = files.filter(f => f.status === 'modified' && f.del && !beyondSpaces.has(f.path)).map(f => f.path);
    if (!paths.length) return new Set();
    // The command line has room for a few hundred names; the rest is read like any other file.
    return new Set(parsePatch(await diff(['-U0', from, tree], paths.slice(0, 200))).filter(indentOnly).map(f => f.path));
  }

  const list = (t, q) => compare(t, q, async at => {
    const { r, cwd, from, changed, head, base, tree, left, worktree } = at;
    const [files, local, log] = await Promise.all([changed(from), worktree ? changed(head) : [],
      git(cwd, ['log', '--format=%h%x09%ad%x09%s', '--date=short', `${base}..${head}`])]);
    const [moved, uncommitted] = [await indented(at, files), new Set(local.map(f => f.path))];
    return { repo: r.name, branch: r.state.branch, baseRef: r.state.baseRef, worktree: !!worktree, head, tree, left, log: log.split('\n').filter(Boolean),
      files: files.map(f => ({ ...f, ...groupOf({ ...f, indent: moved.has(f.path) }), local: uncommitted.has(f.path) }))
        .sort((a, b) => a.group - b.group || (a.path < b.path ? -1 : 1)) };
  });

  const sizeOf = ({ cwd, env }, blob) => (/^0*$/.test(blob) ? 0 : git(cwd, ['cat-file', '-s', blob], { env }).then(Number, () => Infinity));

  /** One file of the change with its lines. `whole`: every unchanged line is there too, so the page can open them. */
  const file = (t, q) => compare(t, q, async at => {
    const { diff, changed, from, tree } = at;
    const f = (await changed(from)).find(x => x.path === q.path);
    if (!f) throw httpError(404, 'That file is not part of this change any more.');
    const patch = async context => {
      const parsed = parsePatch(await diff([`-U${context}`, from, tree], [...new Set([f.oldPath, f.path])])).find(x => x.path === f.path);
      const [shown] = fitLines([{ ...parsed, ...f, lines: parsed?.lines ?? [], threads: [] }], { perFile: MAX_LINES, total: MAX_LINES });
      delete shown.threads;
      return shown;
    };
    const full = !f.binary && await sizeOf(at, f.blob) <= MAX_WHOLE && await patch(1e6);
    return full && !full.hidden ? { tree, whole: true, file: full } : { tree, whole: false, file: await patch(3) };
  });

  /** For the checks that look at the whole change: removed properties of committed JSON schemas, and the patch, cut at 3 MB. */
  const more = (t, q) => compare(t, q, async ({ r, diff, from, head, tree }) => {
    const [contracts, patch] = await Promise.all([contractChanges(r.scan, head).catch(() => null), diff(['-U0', from, tree])]);
    return { contracts, patch: patch.slice(0, 3 << 20) };
  });

  return { list, file, more };
}
