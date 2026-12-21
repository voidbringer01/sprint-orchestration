const normalized = s => String(s ?? '').trim().toLowerCase();
const words = idea => new Set(normalized(idea.title + ' ' + idea.problem).match(/[\p{L}\p{N}]{4,}/gu) ?? []);

export function related(idea, all) {
  const terms = words(idea);
  return all.filter(other => !other.error && other.id !== idea.id &&
    [...words(other)].some(w => terms.has(w)));
}

export function groupFor(idea, all) {
  const job = normalized(idea.demand?.job);
  const members = all.filter(i => !i.error && job && normalized(i.demand?.job) === job);
  const sources = new Set(members.map(i => normalized(i.demand.sourceId)).filter(Boolean));
  const segments = new Set(members.filter(i => i.demand.kind === 'customer').map(i => normalized(i.demand.segment)));
  const gaps = (idea.demand?.targets ?? '').split(',').map(normalized).filter(s => s && !segments.has(s));
  return { members, sources: sources.size, gaps };
}
