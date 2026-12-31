// The review screen: a ticket's change in one repo, compared between Git trees. The worktree as it is now becomes a tree in
// a temporary folder (its own index and object store), so new files are in it and the user's repository stays as it is.
// What the user marked read and noted is in <dir>/<KEY>.json: { repos: { <repo>: { round, read: { path: blob }, notes: [note], dismissed } } }.
// round = { tree, at }: the version on the screen when the last review ended; the objects of that tree are in <dir>/<KEY>/<repo>/.
// note = { id, path, side, line, end, code, body, state: 'draft' | 'sent', at, sentAt, finding }. The lines of a sent note are those of the round.
// <dir>/<repo>-PR<id>.json has the same for a pull request, for its repo: round = { commit, at }, read = { path: hash of its part of the diff }.
// dismissed = ids (<run id>:<index>) of findings of the newest agent review that the user has dealt with; finding = the one a note came from.
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { placeNote } from '../../public/ws/sprint/review/notes.js';
import { contractChanges } from '../contracts.mjs';
import { git } from '../git.mjs';
import { readJson, writeJson } from '../json-file.mjs';
import { withStale } from '../requirements.mjs';
import { withSecurity } from '../security.mjs';
import { carryLines, fitLines, groupOf, indentOnly, parsePatch, parseRaw } from '../patch.mjs';

const MAX_NEW_FILE = 1 << 20, MAX_WHOLE = 1 << 20, MAX_LINES = 5000;
const MAX_NOTES = 50, MAX_BODY = 1000, MAX_CODE = 2000;
const SCOPES = ['auto', 'all', 'local', 'new'];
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

export function createReviews({ dir, on, ticketRepos, runsOf = () => [], httpError }) {
  const fileOf = key => join(dir, `${key}.json`);
  /** The folder of a round. A repo name comes from a plan, so it is never used as a path. */
  const roundDir = (key, repo) => join(dir, key, repo.replace(/[^\w-]/g, c => `%${c.charCodeAt(0).toString(16)}`));
  const load = key => ({ repos: {}, ...readJson(fileOf(key)) });
  const NONE = { round: null, read: {}, notes: [], dismissed: [] };
  const marksOf = (data, repo) => ({ ...structuredClone(NONE), ...(Object.hasOwn(data.repos, repo) && data.repos[repo]) });
  /** Changes what is kept for one repo: fn gets it and edits it. Reads the file again each time, so no other change is lost. */
  function update(key, repo, fn) {
    const data = load(key), marks = marksOf(data, repo), result = fn(marks);
    data.repos = { ...data.repos, [repo]: marks };
    writeJson(fileOf(key), data);
    return result;
  }
  const need = () => { if (!on()) throw httpError(409, 'Review tools are turned off in Settings.'); };
  const repoOf = async (t, index) => (await ticketRepos(t))[Number(index)] ?? (() => { throw httpError(400, 'Unknown repo.'); })();

  /** Runs fn({ diff, from, tree, … }) with the two trees of a scope; the temporary objects are gone afterwards. */
  async function compare(t, { repo, scope = 'all' }, fn) {
    if (!SCOPES.includes(scope)) throw httpError(400, `scope must be one of: ${SCOPES.join(', ')}.`);
    const r = await repoOf(t, repo);
    const { branch, ref, baseRef } = r.state, worktree = existsSync(r.state.worktree ?? '') ? r.state.worktree : null;
    if (!branch) throw httpError(409, `${r.name} has no branch for this ticket yet.`);
    if (scope === 'local' && !worktree) throw httpError(409, `${r.name} has no worktree for ${branch}, so nothing can be uncommitted.`);
    const cwd = worktree ?? r.scan.path, temp = mkdtempSync(join(tmpdir(), 'hq-review-'));
    try {
      const head = (await git(cwd, ['rev-parse', '--verify', worktree ? 'HEAD' : ref])).trim();
      const { tree, left } = worktree ? await snapshot(worktree, temp) : { tree: (await git(cwd, ['rev-parse', `${head}^{tree}`])).trim(), left: [] };
      // Without a base branch, or with one that has no common commit, only what is not committed can be compared.
      const base = baseRef ? (await git(cwd, ['merge-base', baseRef, head]).catch(() => head)).trim() : head;
      let marks = null, broken = null;
      if (on()) try { marks = marksOf(load(t.key), r.name); } catch (e) { broken = e.message; }
      const env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: [temp, roundDir(t.key, r.name)].filter(existsSync).join(delimiter) };
      const diff = (args, paths = []) => git(cwd, [...DIFF, ...args, '--', ...paths.map(p => `:(top,literal)${p}`)], { env });
      const changed = async (from, more = []) => parseRaw(...await Promise.all([['--raw', '--no-abbrev'], ['--numstat']].map(what => diff([...what, '-z', ...more, from, tree]))));
      // Git may have cleaned up what a kept tree needs of the repo itself; then there is nothing to compare with.
      const since = marks?.round && await changed(marks.round.tree).catch(() => null);
      if (scope === 'new' && !since) throw httpError(409, 'The version of your last review is gone. Read all changes instead.');
      const shown = scope === 'auto' ? (since?.length ? 'new' : 'all') : scope;
      return await fn({ r, cwd, env, diff, changed, head, base, tree, left, worktree, marks, broken, since, scope: shown, temp,
        from: { all: base, local: head, new: marks?.round?.tree }[shown] });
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

  /** The notes as they stand now: a sent one with where its lines are and whether they changed since. */
  async function notesNow({ diff, tree, marks, since }) {
    const sent = marks.notes.filter(n => n.state === 'sent');
    if (!sent.length || !since) return marks.notes;
    const touched = new Map(since.map(f => [f.oldPath, f])), paths = sent.flatMap(n => { const f = touched.get(n.path); return f ? [f.oldPath, f.path] : []; });
    const parsed = paths.length ? parsePatch(await diff(['-U0', marks.round.tree, tree], [...new Set(paths)])) : [];
    return marks.notes.map(n => {
      const f = n.state === 'sent' && touched.get(n.path);
      if (!f) return n.state === 'sent' ? { ...n, change: n.change ?? 'none' } : n;
      const now = f.status === 'removed' ? { state: 'here' } : carryLines(parsed.find(p => p.path === f.path)?.lines ?? [], n.near ?? n.line, n.near ?? n.end);
      const change = [n.change, now.state].find(s => s === 'here') ?? [n.change, now.state].find(s => s === 'near') ?? 'none';
      return { ...n, path: f.path, ...now.line && (n.near ? { near: now.line } : { line: now.line, end: now.end }), change };
    });
  }

  /** The newest run of a kind that reviewed this branch. */
  const newest = (t, r, kind) => runsOf(t.key).find(x => x.kind === kind && x.ok && x.review && x.repo === r.name && x.branch === r.state.branch);
  /** The newest agent review of this branch and of its security, with the findings that are neither dismissed nor a note: { id, at, summary, total, findings, security }. */
  function reviewOf(t, r, marks, head, security) {
    const run = newest(t, r, 'review');
    if (!run && !security) return null;
    const { requirements } = withStale(run?.review, { commit: run?.commit, head, t }) ?? {};
    const settled = new Set([...marks.dismissed, ...marks.notes.map(n => n.finding)]);
    const findings = run?.review.findings.map((f, i) => ({ ...f, id: `${run.id}:${i}` }));
    const review = withSecurity(run && { id: run.id, at: run.finishedAt, summary: run.review.summary, total: findings.length, ...requirements && { requirements }, findings }, security);
    return { ...review, findings: review.findings.filter(f => !settled.has(f.id)) };
  }

  /** The commits from base to head, newest first, each with the files it changed. */
  async function commits(cwd, base, head) {
    const out = await git(cwd, ['log', '--format=%x01%h%x09%ad%x09%s', '--date=short', '--name-only', '-z', `${base}..${head}`]);
    return out.split('\x01').slice(1).map(part => {
      const [line, ...files] = part.split('\0'), [sha, at, ...subject] = line.split('\t');
      return { sha, at, subject: subject.join('\t'), files: files.map(f => f.replace(/^\n/, '')).filter(Boolean) };
    });
  }

  const list = (t, q) => compare(t, q, async at => {
    const { r, cwd, from, changed, head, base, tree, left, worktree, marks, broken, since } = at;
    const [files, local, log] = await Promise.all([changed(from), worktree ? changed(head) : [], commits(cwd, base, head)]);
    const [moved, uncommitted] = [await indented(at, files), new Set(local.map(f => f.path))];
    const read = f => (!Object.hasOwn(marks.read, f.path) ? 'no' : marks.read[f.path] === f.blob ? 'yes' : 'again');
    const security = newest(t, r, 'security');
    return { repo: r.name, branch: r.state.branch, baseRef: r.state.baseRef, worktree: worktree && r.state.worktree, head, tree, left, log,
      scope: at.scope, ...security && { security: security.commit === head ? 'now' : 'older' }, ...broken && { broken }, ...marks && { notes: await notesNow(at), review: reviewOf(t, r, marks, head, security), round: marks.round && { at: marks.round.at, gone: !since, files: since?.length ?? 0 } },
      files: files.map(f => ({ ...f, ...groupOf({ ...f, indent: moved.has(f.path) }), local: uncommitted.has(f.path), ...marks && { read: read(f) } }))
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

  const text = (v, max, name) => {
    const s = String(v ?? '').trim();
    if (!s || s.length > max) throw httpError(400, s ? `${name} has at most ${max} characters.` : `${name} is empty.`);
    return s;
  };
  const whole = n => { if (!Number.isSafeInteger(n) || n < 1) throw httpError(400, 'A note needs its line.'); return n; };
  const place = b => {
    if (!['new', 'old'].includes(b.side)) throw httpError(400, 'A note is on the new or the old side.');
    const line = whole(b.line);
    return { side: b.side, line, end: Math.max(line, whole(b.end ?? line)), code: String(b.code ?? '').slice(0, MAX_CODE) };
  };

  /** Finding ids of older reviews are not kept: a new review brings its findings again. */
  function settle(t, r, marks, id) {
    const runs = [id.split(':')[0], ...['review', 'security'].map(kind => newest(t, r, kind)?.id)];
    marks.dismissed = [...marks.dismissed.filter(x => x !== id && runs.includes(x.split(':')[0])), id];
  }
  /** Hides a finding of an agent review; the review itself stays as it was. */
  async function dismiss(t, b) {
    need();
    const r = await repoOf(t, b.repo), id = text(b.finding, 200, 'The finding');
    update(t.key, r.name, marks => settle(t, r, marks, id));
    return { dismissed: id };
  }

  /** Adds a note, changes its text (edit), asks about the lines as they are now (again) or takes it away. Answers with the note. */
  async function note(t, b) {
    need();
    const r = await repoOf(t, b.repo);
    return update(t.key, r.name, marks => {
      if (b.action === 'add') {
        if (marks.notes.length >= MAX_NOTES) throw httpError(409, `One repo has at most ${MAX_NOTES} open notes. Resolve or send some first.`);
        const made = { id: randomUUID(), path: text(b.path, 1000, 'The path'), ...place(b), body: text(b.body, MAX_BODY, 'A note'), state: 'draft', at: new Date().toISOString(),
          ...b.finding && { finding: text(b.finding, 200, 'The finding') } };
        marks.notes.push(made);
        return { note: made };
      }
      const i = marks.notes.findIndex(n => n.id === b.id), n = marks.notes[i];
      if (!n) throw httpError(409, 'That note is gone. Reload the page.');
      if (b.action === 'remove') {
        marks.notes.splice(i, 1);
        if (n.finding && n.state === 'sent') settle(t, r, marks, n.finding); // removing a draft brings its finding back
        return { removed: n.id };
      }
      if (b.action === 'edit') n.body = text(b.body, MAX_BODY, 'A note');
      else if (b.action === 'again') {
        marks.notes[i] = { id: n.id, path: text(b.path, 1000, 'The path'), ...place(b), body: n.body, state: 'draft', at: n.at, ...n.finding && { finding: n.finding } };
      } else throw httpError(400, 'Unknown action.');
      return { note: marks.notes[i] };
    });
  }

  /** Copies the objects of the version on the screen next to the round before it; use() makes it the round, drop() forgets it. */
  function keep(key, repo, { tree, temp }, now) {
    const kept = roundDir(key, repo), fresh = `${kept}.new`;
    const drop = () => rmSync(fresh, { recursive: true, force: true });
    drop();
    mkdirSync(fresh, { recursive: true });
    cpSync(temp, fresh, { recursive: true, filter: path => !['index', 'paths'].includes(basename(path)) });
    const use = () => update(key, repo, marks => {
      rmSync(kept, { recursive: true, force: true });
      renameSync(fresh, kept);
      marks.round = { tree, at: new Date().toISOString() };
      // The lines of a sent note count from the round, so they move along with it.
      const moved = new Map(now.map(n => [n.id, n]));
      marks.notes = marks.notes.map(n => (moved.has(n.id) ? { ...n, ...moved.get(n.id) } : n));
      return marks.round;
    });
    return { use, drop };
  }

  /** Marks one version of a file as read, or not. */
  function tick(key, repo, b) {
    need();
    const path = text(b.path, 1000, 'The path');
    if (!/^[0-9a-f]{40,64}$/.test(b.blob ?? '')) throw httpError(400, 'Unknown version of the file.');
    update(key, repo, marks => {
      if (b.read) marks.read = { ...marks.read, [path]: b.blob };
      else delete marks.read[path];
    });
  }
  /** last: every file on the page is read; when that is true of the whole change, the review is over. */
  async function read(t, b) {
    need();
    const r = await repoOf(t, b.repo);
    tick(t.key, r.name, b);
    if (!b.read || !b.last) return { round: null };
    return compare(t, { repo: b.repo }, async at => {
      const files = await at.changed(at.base);
      if (at.tree !== b.last || !files.every(f => at.marks?.read[f.path] === f.blob)) return { round: null };
      const { at: ended } = keep(t.key, r.name, at, (await notesNow(at)).filter(n => n.state === 'sent')).use();
      return { round: { at: ended, gone: false, files: 0 } };
    });
  }

  /** Before a session gets the notes: keeps the version they are about, or a 409 when the files are another version by now. */
  async function hold(t, { repo, tree }) {
    need();
    return compare(t, { repo }, async at => {
      const drafts = at.marks?.notes.filter(n => n.state === 'draft') ?? [];
      if (!drafts.length) return { use() {}, drop() {} };
      if (at.tree !== tree) throw httpError(409, 'The files changed after you wrote these notes. Close this, look at the new version in Changes, then send them.');
      const paths = new Set(drafts.map(n => n.path)), files = (await at.changed(at.base)).filter(f => paths.has(f.path));
      const parsed = files.length ? parsePatch(await at.diff(['-U1000000', at.base, tree], [...new Set(files.flatMap(f => [f.oldPath, f.path]))])) : [];
      const sentAt = new Date().toISOString(), settled = drafts.map(n => {
        const lines = parsed.find(f => f.path === n.path)?.lines ?? [], spot = placeNote(lines, n);
        const next = spot && { line: lines[spot.from][n.side], end: lines[spot.to][n.side],
          // A removed line is not in this version: the note follows the line after it.
          ...n.side === 'old' && { near: (lines.slice(spot.to).find(l => l.new) ?? lines.findLast(l => l.new))?.new ?? 1 } };
        return { ...n, ...next, state: 'sent', sentAt };
      });
      return keep(t.key, at.r.name, at, [...(await notesNow(at)).filter(n => n.state === 'sent'), ...settled]);
    });
  }

  /** What an agent session gets, null when the switch is off: the notes last sent, per repo. With a repo, before its session starts: the notes not sent yet. */
  function notes(key, only = null) {
    if (!on()) return null;
    return Object.entries(load(key).repos).filter(([repo]) => only === null || repo === only).flatMap(([repo, { notes: all = [] }]) => {
      const drafts = only === null ? [] : all.filter(n => n.state === 'draft'), last = all.reduce((at, n) => (n.sentAt > at ? n.sentAt : at), '');
      return (drafts.length ? drafts : all.filter(n => n.state === 'sent' && n.sentAt === last)).map(n => ({ repo, ...n }));
    });
  }

  /** For the pull requests, whose diff comes from the code host: what is kept (null when the switch is off), and the end of a round. */
  const marks = (key, repo) => (on() ? marksOf(load(key), repo) : null);
  const endRound = (key, repo, round) => update(key, repo, m => { m.round = round; });

  const kept = (key, repo) => existsSync(roundDir(key, repo));
  /** Takes away what is kept of a repo's reviews: its notes and marks, and the copy of its files. */
  function forget(key, repo) {
    rmSync(roundDir(key, repo), { recursive: true, force: true });
    if (existsSync(fileOf(key))) update(key, repo, marks => { Object.assign(marks, NONE); });
  }

  return { list, file, more, note, dismiss, read, tick, marks, endRound, hold, notes, kept, forget };
}
