export default app => {
  const { sprintOn, today, trackerName, trackerViews, worklog } = app;
  const hours = s => `${+(s / 3600).toFixed(2)} h`;
  return [
    { method: 'GET', path: '/api/tracker/issues', scope: 'none', handler: async ({ q }) =>
      trackerViews.intake.list({ mine: q.get('mine') === '1', lookup: q.get('lookup'), fresh: q.get('fresh') === '1' }) },
    { method: 'POST', path: '/api/tracker/issues', scope: 'none', audit: ({ result }) => `Created issue ${result.url}`,
      handler: ({ b }) => trackerViews.intake.create(b) },
    { method: 'GET', path: '/api/tracker/drift', scope: 'sprint', handler: async ({ sprint, q }) => {
      return trackerViews.drift(sprint, { fresh: q.get('fresh') === '1' });
    } },
    { method: 'GET', path: '/api/tracker/mentions', scope: 'none', handler: async ({ q }) => {
      const since = q.get('since') ?? '';
      if (since && Number.isNaN(Date.parse(since))) return { error: 'since is not a date.' };
      return trackerViews.mentions(since || null, { fresh: q.get('fresh') === '1' });
    } },
    { method: 'GET', path: '/api/tracker/ticket', scope: 'ticket', handler: async ({ t, q }) => {
      return trackerViews.ticket(t, { fresh: q.get('fresh') === '1' });
    } },
    { method: 'POST', path: '/api/tracker/comment', scope: 'ticket', audit: ({ t, result }) => `Posted a comment to ${t.issueUrl ? result.url : trackerName()}`, handler: async ({ b, t }) => {
      return trackerViews.comment(t, b.text, b.targetUrl);
    } },
    { method: 'GET', path: '/api/tracker/worklog', scope: 'sprint', handler: async ({ q, sprint: picked }) => {
      const day = q.get('day') || today();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return { error: 'day must be a date (YYYY-MM-DD).' };
      if (day > today()) return { error: 'day is in the future.' };
      const sprint = q.get('sprint') ? picked : sprintOn(day);
      return { n: sprint.n, ...await worklog.draft(sprint, day) };
    } },
    { method: 'POST', path: '/api/tracker/worklog', scope: 'ticket', audit: ({ result: r }) => (r.already
      ? `Work log of ${hours(r.seconds)} for ${r.day} was already in ${trackerName()}` : `Logged ${hours(r.seconds)} in ${trackerName()} for ${r.day}`), handler: async ({ b, t }) => {
      return worklog.log(t, b);
    } },
    { method: 'POST', path: '/api/tracker/transition', scope: 'ticket', audit: ({ t, result }) => `${t.issueUrl || trackerName()} status → ${result.status}`, handler: async ({ b, t }) => {
      return trackerViews.transition(t, String(b.toStatusId ?? ''), b.targetUrl);
    } },
  ];
};
