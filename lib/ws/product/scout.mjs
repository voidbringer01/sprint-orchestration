import { existsSync } from 'node:fs';
import { sameTitle } from '../../findings.mjs';
import { git } from '../../git.mjs';
import { groupFor } from '../../../public/ws/product/demand.js';

export function candidate(idea, all, findings) {
  const { members } = groupFor(idea, all);
  const sources = members.filter(i => i.demand.kind === 'customer' && i.demand.sourceId);
  if (new Set(sources.map(i => i.demand.sourceId.toLowerCase())).size < 2 ||
    members.some(i => i.dropped || i.demand.released || i.tickets.length)) return null;
  const title = idea.demand.job;
  if (findings.some(f => sameTitle(f, title)) || all.some(i => !members.includes(i) &&
    sameTitle({ titles: [i.title, ...(i.tickets ?? []).map(t => t.title)] }, title))) return null;
  return { title, sources: sources.map(i => i.id).sort() };
}

export async function scout(ctx, idea, all) {
  const result = candidate(idea, all, ctx.findingTitles());
  if (!result) return null;
  const terms = result.title.toLowerCase().match(/[a-z0-9]{4,}/g);
  if (!terms) return null;
  const repos = ctx.repoList();
  if (!repos.length) return null;
  const evidence = [];
  for (const repo of repos) {
    if (!repo.path) return null;
    if (!existsSync(repo.path)) { evidence.push((repo.label || repo.name) + ': not cloned here'); continue; }
    const paths = await git(repo.path, ['ls-tree', '-r', '--name-only', 'HEAD'], { maxBuffer: 4 << 20 });
    const matches = paths.split('\n').filter(p => terms.some(word => p.toLowerCase().includes(word)));
    evidence.push((repo.label || repo.name) + ': ' + (matches.slice(0, 5).join(', ') || 'no matching paths'));
  }
  return { ...result, evidence };
}
