export function documentation(files, reviewed, current, checkpoint) {
  const messages = [];
  if (current && [reviewed, checkpoint].some(commit => commit && !commit.startsWith(current))) messages.push('Review snapshot is stale. Recheck the final commit, including documentation changes.');
  const relevant = files.filter(f => /(?:^|\/)(?:api|cli|config|routes|controllers?|schemas?)(?:\/|\.)|\.schema\.json$|openapi/i.test(f.path));
  const guides = files.filter(f => /(?:^|\/)docs\/|\.(md|rst|adoc)$/i.test(f.path));
  if (relevant.length && !guides.length) messages.push('Check the guide for changes to ' + relevant.map(f => f.path).slice(0, 3).join(', ') + '. No documentation changed in this view.');
  if (relevant.length && guides.length) messages.push('Check the updated examples against the current interface before you finish the review.');
  return messages.join(' ');
}
