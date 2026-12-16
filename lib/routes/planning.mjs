import { boardConfig, projectKey, sprintDir } from '../project.mjs';

export default app => {
  const { agentCli, HQ, addTicketPlan, httpError, launchClaude, sprintPlan, trackerName, trackerSprints, which } = app;
  return [
    { method: 'GET', path: '/api/newsprint', scope: 'none', handler: async ({ q }) => {
      return { cli: await which(agentCli()), hq: HQ, tracker: trackerName(), trackerSprints: await trackerSprints(), ...sprintPlan(Object.fromEntries(q)) };
    } },
    { method: 'GET', path: '/api/addticket', scope: 'sprint', handler: async ({ n, q, sprint }) => {
      return { cli: await which(agentCli()), hq: HQ, tracker: trackerName(), dir: sprintDir(n), method: boardConfig().method, ...addTicketPlan(sprint, Object.fromEntries(q)) };
    } },
    { method: 'POST', path: '/api/newsprint', scope: 'none', audit: () => 'Started a sprint planning session', handler: async ({ b }) => {
      const { n } = sprintPlan(b);
      await launchClaude(HQ, b.prompt, `Sprint ${n} planning`, 'plan');
      return { ok: true };
    } },
    { method: 'POST', path: '/api/addticket', scope: 'sprint', audit: ({ n }) => `Started a session to add tickets to sprint ${n}`, handler: async ({ b, n, sprint }) => {
      const plan = addTicketPlan(sprint, b);
      if (!plan.keys.length) throw httpError(400, `Name at least one ticket (e.g. ${projectKey()}-123).`);
      if (String(b.prompt ?? '').includes(plan.placeholder)) throw httpError(400, `The prompt still says ${plan.placeholder} — put the ticket keys in.`);
      await launchClaude(HQ, b.prompt, `${plan.keys[0]} (add to sprint ${n})`, 'plan');
      return { ok: true };
    } },
  ];
};
