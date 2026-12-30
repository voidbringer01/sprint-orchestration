import { addLocalWork } from '../services/issue-import.mjs';
import { boardConfig, projectKey, sprintDir } from '../project.mjs';

export default app => {
  const { HQ, addTicketPlan, agents, featureOn, httpError, sprintPlan, trackerName, trackerSprints } = app;
  const { intake } = app.trackerViews;
  // A guide only helps to plan; the dialog opens without it.
  const guides = () => (featureOn('repoguides') ? app.repoGuides.current().catch(() => []) : []);
  const audit = message => ({ result, n }) => result.added == null ? message(n)
    : `Imported ${result.added} tickets and linked ${result.linked} issues locally in ${sprintDir(result.n)}`;
  return [
    { method: 'POST', path: '/api/local-work', scope: 'sprint', audit: ({ result }) => `Created local work ${result.key}`,
      handler: ({ n, b }) => addLocalWork(HQ, n, b, app.repoList()) },
    { method: 'GET', path: '/api/newsprint', scope: 'none', handler: async ({ q }) => {
      return { ...await agents.options(), hq: HQ, tracker: trackerName(), ...await intake.options(), trackerSprints: await trackerSprints(), ...sprintPlan(Object.fromEntries(q), await guides()) };
    } },
    { method: 'GET', path: '/api/addticket', scope: 'sprint', handler: async ({ n, q, sprint }) => {
      return { ...await agents.options(), hq: HQ, tracker: trackerName(), ...await intake.options(), dir: sprintDir(n), method: boardConfig().method, ...addTicketPlan(sprint, Object.fromEntries(q), await guides()) };
    } },
    { method: 'POST', path: '/api/newsprint', scope: 'none', audit: audit(() => 'Started a sprint planning session'), handler: async ({ b }) => {
      if (b.issues) return intake.add(Number(b.num), b, true);
      const { n } = sprintPlan(b);
      await agents.open(b.agent, HQ, b.prompt, `Sprint ${n} planning`, { plan: true });
      return { ok: true };
    } },
    { method: 'POST', path: '/api/addticket', scope: 'sprint', audit: audit(n => `Started a session to add tickets to sprint ${n}`), handler: async ({ b, n, sprint }) => {
      if (b.issues) return intake.add(n, b);
      const plan = addTicketPlan(sprint, b);
      if (!plan.keys.length) throw httpError(400, `Name at least one ticket (e.g. ${projectKey()}-123).`);
      if (String(b.prompt ?? '').includes(plan.placeholder)) throw httpError(400, `The prompt still says ${plan.placeholder} — put the ticket keys in.`);
      await agents.open(b.agent, HQ, b.prompt, `${plan.keys[0]} (add to sprint ${n})`, { plan: true });
      return { ok: true };
    } },
  ];
};
