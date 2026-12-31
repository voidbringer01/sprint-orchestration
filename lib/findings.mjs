// Problems noticed outside the active ticket: what one report holds, which reports are the same problem, and merging
// them without losing where each came from. Pure; services/findings.mjs keeps them.
import { matcher, ownersOf } from './codeowners.mjs';

export const LIMITS = { title: 160, source: 500, steps: 5000, reason: 500 };
const LABEL = { title: 'the problem in one line', source: 'where you saw it', steps: 'how to reproduce it', reason: 'why you dismiss it' };

/** The trimmed text of one field; throws what to fix. */
export function checked(name, value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  const text = name === 'title' ? raw.replace(/\s+/g, ' ') : raw;
  if (!text) throw Object.assign(new Error(`Enter ${LABEL[name]}.`), { status: 400 });
  if (text.length > LIMITS[name]) throw Object.assign(new Error(`Use at most ${LIMITS[name]} characters for ${LABEL[name]}.`), { status: 400 });
  return text;
}

// Only case, spaces and the final stop: "x < 1 fails" and "x > 1 fails" are two problems.
const norm = title => title.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!]+$/, '');
export const sameTitle = (f, title) => f.titles.some(x => norm(x) === norm(title));

const ORIGIN = ['by', 'id', 'key', 'source', 'steps'];
const sameOrigin = (a, b) => ORIGIN.every(k => (a[k] ?? null) === (b[k] ?? null));

/** `into` with the titles and origins of `from` added, each once. */
export function merged(into, from) {
  return {
    ...into,
    ...(!into.remind && from.remind && { remind: from.remind }),
    titles: [...into.titles, ...from.titles.filter(x => !sameTitle(into, x))],
    origins: [...into.origins, ...from.origins.filter(o => !into.origins.some(x => sameOrigin(x, o)))],
  };
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Where an open review thread is and what it says, as a report; the problem line is the user's. */
export function fromThread({ repo, pr, path, line, side, outdated, url, comments }) {
  const place = path && `${path}${line ? `:${line}${side === 'old' ? ' before the change' : ''}${outdated ? ' in an older version' : ''}` : ''}`;
  return {
    source: /^https?:\/\//i.test(url ?? '') ? url : `${repo} #${pr}`,
    steps: clip([[`${repo} #${pr}`, place].filter(Boolean).join(' · '), ...comments.map(c => `${c.author}: ${c.text}`)].join('\n\n'), LIMITS.steps),
  };
}

/** The finding that has a review thread, also after it was merged, dismissed or made local work. */
export const withThread = (findings, id) => findings.find(f => f.origins.some(o => o.by === 'review' && o.id === id));

/** One finding of a review run as a report. */
export function fromReview(run, f) {
  const steps = [f.issue, f.suggested_fix && `Suggested fix: ${f.suggested_fix}`, run.commit && `Seen at commit ${run.commit.slice(0, 12)}.`].filter(Boolean).join('\n');
  return {
    title: clip((run.kind === 'security' ? `Security: ${f.issue.split('\n')[0]}` : f.issue).replace(/\s+/g, ' '), LIMITS.title),
    source: clip([run.repo, f.file && `${f.file}${f.line == null ? '' : `:${f.line}`}`].filter(Boolean).join(' · ') || run.about, LIMITS.source),
    steps: clip(steps, LIMITS.steps),
  };
}

/** A reminder's paths, one pattern per line as in CODEOWNERS; throws what to fix. */
export function checkedPaths(text) {
  const paths = [...new Set(String(text ?? '').split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
  if (!paths.length) throw Object.assign(new Error('Enter at least one path or pattern.'), { status: 400 });
  if (paths.length > 20 || paths.some(p => p.length > 200 || p.startsWith('!') || /\s/.test(p))) {
    throw Object.assign(new Error('Use at most 20 patterns as in CODEOWNERS, one per line, without spaces or "!".'), { status: 400 });
  }
  return paths;
}

const covered = (paths, files) => {
  const tests = paths.map(matcher);
  return files.filter(f => tests.some(t => t.test(f)));
};

/** How many files of `tree` the paths cover, and the CODEOWNERS owners of those files, sorted. */
export function coverage(paths, tree, rules) {
  const files = covered(paths, tree);
  return { files: files.length, owners: ownersOf(rules, files).map(o => o.owner).sort() };
}

/** Why a reminder no longer holds, or null: none of its paths are left, or the files it covers have other owners. */
export function expiredWhy(remind, tree, rules) {
  const now = coverage(remind.paths, tree, rules), names = list => list.join(', ') || 'nobody';
  if (!now.files) return 'none of its paths are in the repo any more';
  return now.owners.join(' ') === remind.owners.join(' ') ? null : `its owners changed: ${names(remind.owners)} → ${names(now.owners)}`;
}

/** The reminders of `repo` that cover a changed file, with those files and the link to their thread. */
export function remindersFor(findings, repo, changed) {
  return findings.filter(f => f.remind?.repo === repo).flatMap(f => {
    const files = covered(f.remind.paths, changed);
    return files.length ? [{ id: f.id, title: f.titles[0], url: f.origins.find(o => o.by === 'review')?.source ?? null, files, remind: f.remind }] : [];
  });
}
