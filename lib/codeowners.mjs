// CODEOWNERS files: who owns which paths. Patterns as in .gitignore, without "!", "[ ]" and "\#". Pure.

export const CODEOWNERS_PATHS = ['.bitbucket/CODEOWNERS', '.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];

/** A pattern with a slash before its end starts at the root of the repo, any other matches at every depth; a folder covers all below it. */
export function matcher(pattern) {
  const anchored = pattern.slice(0, -1).includes('/');
  const body = pattern.replace(/^\/|\/$/g, '').replace(/\*\*\/|\/\*\*$|\*+|\?|[^\w/]/g, m =>
    (m === '**/' ? '(?:.*/)?' : m === '/**' ? '/.+' : m[0] === '*' ? '[^/]*' : m === '?' ? '[^/]' : `\\${m}`));
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}${pattern.endsWith('/') ? '/' : '(?:/|$)'}`);
}

/** "<pattern> <owner> …" per line → [{ pattern, owners, matches }]. ":random(2)" and the like are cut off an owner. */
export function parseCodeowners(text) {
  return text.split(/\r?\n/).map(l => l.replace(/(^|\s)#.*$/, '').trim()).filter(Boolean).map(line => {
    const [pattern, ...owners] = line.split(/\s+/);
    return { pattern, owners: owners.map(o => o.replace(/:\w+(\(\d*\))?$/, '')), matches: matcher(pattern) };
  });
}

/** Owners of the changed files, with the patterns that name them. For each file only the last matching rule counts. */
export function ownersOf(rules, files) {
  const out = new Map();
  for (const file of files) {
    const rule = rules.findLast(r => r.matches.test(file));
    for (const owner of rule?.owners ?? []) out.set(owner, (out.get(owner) ?? new Set()).add(rule.pattern));
  }
  return [...out].map(([owner, patterns]) => ({ owner, patterns: [...patterns] }));
}
