export const WORKSPACES = ['product', 'today', 'sprint', 'agents', 'notes', 'settings', 'setup'];

const LEGACY_PAGES = ['questions', 'repos', 'standup', 'review', 'sync', 'prs'];
const AGENT_PAGES = ['agents', 'sessions', 'usage'];
const agentsHash = ([page, ...rest]) => ['#/agents', ...(page === 'agents' ? [] : [page]), ...rest].join('/');

export function legacyRedirect(hash) {
  const [head, ...rest] = String(hash ?? '').replace(/^#\/?/, '').split('/');
  if (head === '') return '#/today';
  if (head === 'sprint' && AGENT_PAGES.includes(rest[0])) return agentsHash(rest);
  if (WORKSPACES.includes(head)) return null;
  if (head === 't' && /^L?\d+$/.test(rest[0] ?? '')) return `#/sprint/t/${rest.join('/')}`;
  if (AGENT_PAGES.includes(head)) return agentsHash([head, ...rest]);
  if (LEGACY_PAGES.includes(head)) return `#/sprint/${[head, ...rest].join('/')}`;
  return '#/today';
}

export function parseHash(hash) {
  const redirect = legacyRedirect(hash);
  const [ws, page = '', ...params] = String(redirect ?? hash).replace(/^#\/?/, '').split('/');
  return { ws, page, params, redirect };
}
