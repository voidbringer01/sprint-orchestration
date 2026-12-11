import { driftOf } from '../tracker/index.mjs';
import { projectKey } from '../project.mjs';

export default app => {
  const { httpError, services } = app;
  const { tracker, trackerConfigured, trackerName } = services;
  return [
    { method: 'GET', path: '/api/tracker/drift', scope: 'sprint', handler: async ({ sprint }) => {
      if (!trackerConfigured()) return { configured: false, name: trackerName() };
      try {
        const g = await tracker().activeSprint(projectKey());
        return { configured: true, name: trackerName(), sprint: g.sprint, browse: tracker().browseUrl(''),
          drift: driftOf(sprint.tickets.map(x => ({ key: x.key, title: x.plan?.title || x.title, status: x.status })), g, trackerName()) };
      } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
    } },
    { method: 'GET', path: '/api/tracker/ticket', scope: 'ticket', handler: async ({ t }) => {
      if (!trackerConfigured()) return { configured: false, name: trackerName() };
      try {
        const tr = tracker();
        const [i, comments, choices] = await Promise.all([tr.issue(t.key), tr.comments(t.key), tr.statusChoices(t.key)]);
        const posted = kind => comments.filter(c => c.text.includes(kind)).map(c => c.createdAt).sort().at(-1) ?? null;
        return { configured: true, name: tr.name, url: tr.browseUrl(t.key), ...i, choices,
          posted: { release: posted('RELEASE INFO:'), tests: posted('Test results (HQ)') } };
      } catch (e) { return { configured: true, name: trackerName(), error: e.message }; }
    } },
    { method: 'POST', path: '/api/tracker/comment', scope: 'ticket', handler: async ({ b, t }) => {
      if (!trackerConfigured()) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
      const text = String(b.text ?? '').trim();
      if (!text || text.length > 20_000) throw httpError(400, 'Comment must be 1–20000 characters.');
      await tracker().addComment(t.key, text);
      return { ok: true, url: tracker().browseUrl(t.key) };
    } },
    { method: 'POST', path: '/api/tracker/transition', scope: 'ticket', handler: async ({ b, t }) => {
      if (!trackerConfigured()) throw httpError(409, 'The issue tracker is not set up: Settings > Services > Issue tracker.');
      const to = (await tracker().statusChoices(t.key)).find(c => c.id === String(b.toStatusId ?? ''));
      if (!to) throw httpError(400, 'Not a transition the workflow offers for this ticket now.');
      await tracker().transition(t.key, to.id);
      return { ok: true, status: to.name };
    } },
  ];
};
