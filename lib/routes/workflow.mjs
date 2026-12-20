export default app => {
  const { HQ, ticketRepos, workflow, workflowFacts } = app;
  return [
    { method: 'POST', path: '/api/workflow/mark', scope: 'ticket', audit: ({ b }) => `Workflow step ${b.step}: ${b.state ? `marked ${b.state}` : 'mark taken away'}`, handler: async ({ b, sprint, t }) => {
      return workflow.mark(await workflowFacts(t, sprint), String(b.step ?? ''), b.state ?? null, b.reason);
    } },
    { method: 'POST', path: '/api/workflow/run', scope: 'ticket', audit: ({ b, result }) => `Workflow step ${b.step}: ran “${result.label}”`, handler: async ({ b, sprint, t }) => {
      const repos = (await ticketRepos(t)).map(r => ({ name: r.name, path: r.path, branch: r.state.branch ?? null, worktree: r.state.worktree ?? null }));
      return workflow.run(await workflowFacts(t, sprint), String(b.step ?? ''), Number(b.action), { key: t.key, hq: HQ, repos });
    } },
  ];
};
