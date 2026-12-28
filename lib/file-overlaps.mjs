import { normPath } from './git.mjs';

// Compare declarations only. Never read files or infer edits from references in Findings.
export function fileOverlaps(tickets) {
  const owners = new Map(), pairs = new Map(), incomplete = [];
  for (const ticket of tickets) {
    const repos = ticket.plan?.repos.filter(r => r.path) ?? [];
    let missing = !repos.length;
    for (const repo of repos) {
      for (const entry of (repo.plannedFiles ?? '').split(',')) {
        const file = entry.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
        if (/^(?:-|—|unknown|tbd)$/i.test(file) || /[:*?]/.test(file) ||
            file.split('/').some(part => !part || part === '.' || part === '..')) {
          missing = true;
          continue;
        }
        const id = JSON.stringify([normPath(repo.path), file]);
        if (!owners.has(id)) owners.set(id, new Set());
        const keys = owners.get(id);
        if (keys.has(ticket.key)) continue;
        for (const other of keys) {
          const key = JSON.stringify([other, ticket.key, normPath(repo.path)]);
          if (!pairs.has(key)) pairs.set(key, { first: other, second: ticket.key, repo: repo.name, files: [] });
          pairs.get(key).files.push(file);
        }
        keys.add(ticket.key);
      }
    }
    if (missing) incomplete.push(ticket.key);
  }
  return { pairs: [...pairs.values()], incomplete };
}
