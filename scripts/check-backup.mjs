import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSprintReadme } from '../lib/parse.mjs';

export function inspectBackup(root) {
  const issues = [], info = [], files = new Map(), plans = new Set(), decisions = new Set(), references = [];
  if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory()) throw Error('Select a regular backup directory.');
  function walk(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), name = prefix + entry.name;
      if (entry.isSymbolicLink()) { issues.push('Skipped link ' + name); continue; }
      if (entry.isDirectory()) {
        if (!['.git', 'node_modules'].includes(entry.name)) walk(path, name + '/');
      } else if (entry.isFile()) files.set(name, path);
    }
  }
  walk(root);
  for (const [name, path] of files) {
    if (!name.endsWith('.md')) continue;
    if (lstatSync(path).size > 2 << 20) { issues.push('Oversize ' + name); continue; }
    const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    if (/^(?:(?:sprint-\d+|board)\/README|board\/done-\d{4}-\d{2})\.md$/.test(name)) {
      for (const t of parseSprintReadme(text).tickets) {
        const plan = posix.join(posix.dirname(name), t.planFile ?? t.key + '.md');
        if (!files.has(plan)) issues.push(name + ' missing plan ' + plan);
        else plans.add(t.key);
      }
    }
    if (/^product\/ideas\/[^/]+\.md$/.test(name)) {
      try {
        const tickets = JSON.parse(text.match(/^## Tickets\n~~~json\n([\s\S]*?)\n~~~/m)?.[1]);
        for (const t of tickets) if (t.key) references.push([name, t.key]);
      } catch { issues.push('Invalid idea ' + name); }
    }
    if (/(^|\/)docs\/decisions\//.test(name)) {
      for (const m of text.matchAll(/^- \*\*Id:\*\* (decision-[\w-]+)/gm)) decisions.add(m[1]);
    }
    for (const m of text.matchAll(/\[(decision-[\w-]+)\]/g)) references.push([name, m[1]]);
  }
  for (const [name, id] of references) {
    if (id.startsWith('decision-') ? decisions.has(id) : plans.has(id)) continue;
    if (/^[A-Z][A-Z0-9_]*-\d+$/.test(id)) info.push(name + ' tracker ticket outside local boards: ' + id);
    else issues.push(name + ' unresolved ' + id);
  }
  if (!plans.size) info.push('No board plans verified.');
  return { plans: plans.size, decisions: decisions.size, info, issues };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Usage: node scripts/check-backup.mjs <backup directory>');
  const report = inspectBackup(resolve(process.argv[2]));
  console.log(JSON.stringify(report, null, 2));
  if (report.issues.length) process.exitCode = 1;
}
