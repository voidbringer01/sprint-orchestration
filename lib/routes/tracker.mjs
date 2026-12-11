export default app => {
  const { trackerViews } = app;
  return [
    { method: 'GET', path: '/api/tracker/drift', scope: 'sprint', handler: async ({ sprint }) => {
      return trackerViews.drift(sprint);
    } },
    { method: 'GET', path: '/api/tracker/ticket', scope: 'ticket', handler: async ({ t }) => {
      return trackerViews.ticket(t);
    } },
    { method: 'POST', path: '/api/tracker/comment', scope: 'ticket', handler: async ({ b, t }) => {
      return trackerViews.comment(t, b.text);
    } },
    { method: 'POST', path: '/api/tracker/transition', scope: 'ticket', handler: async ({ b, t }) => {
      return trackerViews.transition(t, String(b.toStatusId ?? ''));
    } },
  ];
};
