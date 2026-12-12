export default app => {
  const { trackerName, trackerViews } = app;
  return [
    { method: 'GET', path: '/api/tracker/drift', scope: 'sprint', handler: async ({ sprint }) => {
      return trackerViews.drift(sprint);
    } },
    { method: 'GET', path: '/api/tracker/mentions', scope: 'none', handler: async ({ q }) => {
      const since = q.get('since') ?? '';
      if (since && Number.isNaN(Date.parse(since))) return { error: 'since is not a date.' };
      return trackerViews.mentions(since || null, { fresh: q.get('fresh') === '1' });
    } },
    { method: 'GET', path: '/api/tracker/ticket', scope: 'ticket', handler: async ({ t }) => {
      return trackerViews.ticket(t);
    } },
    { method: 'POST', path: '/api/tracker/comment', scope: 'ticket', audit: () => `Posted a comment to ${trackerName()}`, handler: async ({ b, t }) => {
      return trackerViews.comment(t, b.text);
    } },
    { method: 'POST', path: '/api/tracker/transition', scope: 'ticket', audit: ({ result }) => `${trackerName()} status → ${result.status}`, handler: async ({ b, t }) => {
      return trackerViews.transition(t, String(b.toStatusId ?? ''));
    } },
  ];
};
