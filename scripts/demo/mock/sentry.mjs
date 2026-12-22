import { H, iso, json } from './common.mjs';

export const RELEASE = 'orders-service@2.4.0';
const issue = (id, title, count, hoursAgo) => ({ id: String(id), shortId: `ORDERS-SERVICE-${id}`, title, count: String(count), firstSeen: iso(hoursAgo * H),
  project: { slug: 'orders-service' }, firstRelease: { version: RELEASE } });
const ISSUES = [
  issue(31, 'IllegalStateException: consumer still RECONNECTING after 5 s', 42, 6),
  issue(32, 'TimeoutException: payment callback took longer than 10 s', 3, 20),
];

export function reset() {}

export function handle(url, init) {
  if ((init?.method ?? 'GET') !== 'GET' || url.pathname !== '/api/0/organizations/acme/issues/') return null;
  const release = /^firstRelease:"(.+)"$/.exec(url.searchParams.get('query') ?? '')?.[1];
  return json(ISSUES.filter(i => !release || i.firstRelease.version === release).slice(0, Number(url.searchParams.get('limit'))));
}
