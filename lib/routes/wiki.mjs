export default app => {
  const { featureOn, wikiViews } = app;
  return [
    { method: 'GET', path: '/api/wiki/freshness', scope: 'ticket', handler: ({ n, t }) =>
      featureOn('sharingreview') && featureOn('wiki') ? wikiViews.freshness(n, t.key) : [] },
    { method: 'GET', path: '/api/wiki/ticket', scope: 'ticket', handler: async ({ n, t }) => {
      return wikiViews.ticket(n, t);
    } },
    { method: 'GET', path: '/api/wiki/search', scope: 'none', handler: async ({ q }) => {
      return wikiViews.search(q.get('q'));
    } },
    { method: 'POST', path: '/api/wiki/link', scope: 'ticket', audit: ({ result }) => `Linked wiki page: ${result.title}`, handler: async ({ b, n, t }) => {
      return wikiViews.link(n, t, b.id);
    } },
    { method: 'POST', path: '/api/wiki/unlink', scope: 'ticket', audit: ({ result }) => `Unlinked wiki page: ${result.title}`, handler: async ({ b, n, t }) => {
      return wikiViews.unlink(n, t, String(b.id ?? ''));
    } },
    { method: 'GET', path: '/api/wiki/publish', scope: 'ticket', handler: async ({ q, n, t }) => {
      return wikiViews.publishTarget(n, t, q.get('kind'));
    } },
    { method: 'POST', path: '/api/wiki/publish', scope: 'ticket', audit: ({ result }) => `${result.created ? 'Published' : 'Updated'} wiki page: ${result.title}`, handler: async ({ b, n, t }) => {
      return wikiViews.publish(n, t, b);
    } },
  ];
};
