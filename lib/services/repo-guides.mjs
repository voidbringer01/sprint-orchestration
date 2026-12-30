// Repo guides: reads and writes ref/repos/<folder>.md, has a background run write or check one, and compares each with the base branch. Only local Git: nothing is fetched.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { changedBetween, filesOf, git, normPath } from '../git.mjs';
import { readJson, writeJson } from '../json-file.mjs';
import { guidePrompt } from '../prompts.mjs';
import { GUIDES_DIR, guideFile, keepsChanging, outdated, parseAnswer, parseGuide, renderGuide, unknownPaths } from '../repo-guide.mjs';

const MAX_TEXT = 20_000;
const runKey = folder => `guide-${folder}`;

export function createRepoGuides({ hq, worktreeRoot, repoList, scans, headless, today, redact, httpError }) {
  const checked = new Map(); // folder -> { of, why }: the check of this text against this commit of the base branch
  const settledFile = join(hq, '.config', 'repo-guides.json'); // folder -> the last run whose answer was saved or discarded
  const read = folder => (existsSync(join(hq, guideFile(folder))) ? readFileSync(join(hq, guideFile(folder)), 'utf8') : '');
  const worktreeOf = folder => join(worktreeRoot(), `guide-${folder}`);

  function repoOf(folder) {
    const repo = repoList().find(r => r.path && basename(r.path) === folder);
    if (!repo) throw httpError(400, 'Unknown repo.');
    return repo;
  }

  /** The commit of the base branch on origin as of the last fetch, or null. */
  async function baseOf(repo) {
    const scan = await (await scans()).map.get(normPath(repo.path))?.scan;
    return scan?.baseRef ? scan.branches.get(scan.baseRef.slice('origin/'.length)).remote : null;
  }

  async function reasons(repo, folder, md) {
    const base = await baseOf(repo), { commit, text } = parseGuide(md);
    if (!base || base === commit) return [];
    const of = `${base}\n${md}`;
    if (checked.get(folder)?.of !== of) {
      const [before, now] = await Promise.all([commit && filesOf(repo.path, commit).catch(() => null), filesOf(repo.path, base)]);
      checked.set(folder, { of, why: outdated(text, { before, now, changed: before ? await changedBetween(repo.path, commit, base) : [] }) });
    }
    return checked.get(folder).why;
  }

  async function look(repo) {
    const folder = basename(repo.path), md = read(folder), [run] = headless.list(runKey(folder));
    const answered = run?.ok && run.guide && run.facts?.before === md && readJson(settledFile, {})[folder] !== run.id;
    return { folder, exists: !!md, commit: parseGuide(md).commit, why: md ? await reasons(repo, folder, md) : [], often: keepsChanging(parseGuide(md).replaced, today()).length,
      running: !!run && !run.finishedAt, answered: answered ? run.id : null, md, run };
  }
  const brief = ({ md, run, ...g }) => g;

  /** One repo for the Repositories page; a guide that cannot be checked must not take the page down. */
  const row = path => look({ path }).then(brief, e => ({ folder: basename(path), exists: true, why: [], error: e.message }));

  async function all() {
    let files = [];
    try { files = readdirSync(join(hq, GUIDES_DIR)); } catch { /* no guide yet */ }
    const guides = await Promise.all(repoList().filter(r => r.path && files.includes(`${basename(r.path)}.md`)).map(r => look(r).then(brief, () => null)));
    return guides.filter(Boolean);
  }
  const due = async () => (await all()).filter(g => g.why.length || g.answered);
  /** The guides that nothing speaks against: the only ones an agent hears about. */
  const current = async () => (await all()).filter(g => !g.why.length).map(g => g.folder);

  async function view(folder) {
    const repo = repoOf(folder), g = await look(repo), { text, commit, date } = parseGuide(g.md), { run } = g;
    const answer = g.answered && { id: run.id, commit: run.commit, at: run.finishedAt, right: !!run.guide.right, wrong: redact(run.guide.wrong ?? ''), text: redact(run.guide.text ?? '') };
    if (answer?.text) answer.unknown = unknownPaths(answer.text, await filesOf(repo.path, run.commit).catch(() => []));
    return { ...brief(g), file: guideFile(folder), worktree: worktreeOf(folder), md: g.md, text, commit, date, answer,
      run: run ? { id: run.id, key: run.key, kind: run.kind, about: run.about, error: run.error ?? null } : null };
  }

  async function subject(folder, shorter) {
    const repo = repoOf(folder), g = await look(repo), base = await baseOf(repo);
    if (!base) throw httpError(409, `${folder} has no base branch on origin to read. Check its row in REPOS.md and fetch.`);
    if (g.running) throw httpError(409, `An agent is already working on the guide of ${folder}.`);
    const { text, replaced } = parseGuide(g.md);
    return { repo, base, t: { key: runKey(folder), subject: { r: { name: folder, path: repo.path, state: { worktree: worktreeOf(folder), localSha: base } },
      about: `Guide of ${folder} at ${base.slice(0, 7)}`, url: null, facts: { before: g.md },
      promptWith: () => guidePrompt(folder, { text, why: g.why, avoid: shorter ? keepsChanging(replaced, today()) : [] }) } } };
  }

  async function start(b) {
    const { repo, base, t } = await subject(b.repo), folder = worktreeOf(b.repo);
    // --force: Git still lists the worktree when only its folder was deleted.
    await (existsSync(folder) ? git(folder, ['checkout', '--quiet', '--detach', base]) : git(repo.path, ['worktree', 'add', '--quiet', '--force', '--detach', folder, base]));
    return headless.start(t, { ...b, kind: 'guide' });
  }

  function stop(key, id) {
    if (!String(key).startsWith(runKey(''))) throw httpError(400, 'Not the run of a guide.');
    return headless.stop(key, id);
  }

  async function answerOf(b) {
    const repo = repoOf(b.folder), g = await look(repo);
    if (!g.answered || g.run.id !== b.run) throw httpError(409, 'The guide or the answer changed. Close this and open it again.');
    return g;
  }
  const settle = (folder, id) => writeJson(settledFile, { ...readJson(settledFile, {}), [folder]: id });

  async function save(b) {
    const { md, run } = await answerOf(b), old = parseGuide(md);
    let { text, replaced } = old;
    if (!run.guide.right) {
      const next = String(b.text ?? '').length <= MAX_TEXT ? parseAnswer(redact(String(b.text ?? ''))) : null;
      if (!next?.text) throw httpError(400, `Keep the four headings of the guide and at most ${MAX_TEXT} characters.`);
      if (md) replaced = [{ date: today(), wrong: redact(run.guide.wrong) }, ...replaced];
      text = next.text;
    }
    mkdirSync(join(hq, GUIDES_DIR), { recursive: true });
    writeFileSync(join(hq, guideFile(b.folder)), renderGuide({ name: b.folder, commit: run.commit, date: today(), replaced, text }));
    settle(b.folder, run.id);
    return { folder: b.folder, file: guideFile(b.folder), kept: !!run.guide.right };
  }

  async function discard(b) {
    const { run } = await answerOf(b);
    settle(b.folder, run.id);
    return { folder: b.folder };
  }

  async function remove(b) {
    const repo = repoOf(b.folder), g = await look(repo), folder = worktreeOf(b.folder);
    if (g.running) throw httpError(409, `An agent is working on the guide of ${b.folder}. Stop it first.`);
    if (!g.md || b.expect !== g.md) throw httpError(409, 'The guide changed. Close this and open it again.');
    if (g.run) settle(b.folder, g.run.id);
    rmSync(join(hq, guideFile(b.folder)));
    const left = existsSync(folder) && await git(repo.path, ['worktree', 'remove', folder]).then(() => false, () => true);
    return { folder: b.folder, ...(left && { left: folder }) };
  }

  return { row, due, current, view, draft: async (folder, shorter) => headless.draft((await subject(folder, shorter)).t, { kind: 'guide' }), start, stop, save, discard, remove };
}
