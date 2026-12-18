export const WORKSPACES = ['product', 'today', 'sprint', 'notes', 'settings', 'setup'];

const LEGACY_PAGES = ['questions', 'repos', 'standup', 'review', 'sessions', 'sync', 'usage', 'prs'];

export function legacyRedirect(hash) {
  const [head, ...rest] = String(hash ?? '').replace(/^#\/?/, '').split('/');
  if (head === '') return '#/today';
  if (head === 'sprint' && rest[0] === 'agents') return '#/sprint/sessions';
  if (WORKSPACES.includes(head)) return null;
  if (head === 't' && /^\d+$/.test(rest[0] ?? '')) return `#/sprint/t/${rest.join('/')}`;
  if (LEGACY_PAGES.includes(head)) return `#/sprint/${[head, ...rest].join('/')}`;
  return '#/today';
}

export function parseHash(hash) {
  const redirect = legacyRedirect(hash);
  const [ws, page = '', ...params] = String(redirect ?? hash).replace(/^#\/?/, '').split('/');
  return { ws, page, params, redirect };
}
