export default app => {
  const { pipeline } = app;
  return [
    { method: 'GET', path: '/api/pipelines', scope: 'none', handler: async () => ({ waiting: pipeline.waiting() }) },
    { method: 'GET', path: '/api/pipeline', scope: 'ticket', handler: ({ sprint, t }) => pipeline.draft(t, sprint) },
    { method: 'POST', path: '/api/pipeline', scope: 'ticket', audit: ({ b }) => `Pipeline on: ${Object.entries(b.modes).map(([step, mode]) => `${step} ${mode}`).join(', ')}`, handler: ({ b, sprint, t }) => pipeline.turnOn(t, b, sprint) },
    { method: 'POST', path: '/api/pipeline/pause', scope: 'ticket', audit: () => 'Pipeline paused', handler: async ({ t }) => pipeline.pause(t) },
  ];
};
