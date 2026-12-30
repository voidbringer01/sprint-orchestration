import { addLocalWork } from '../services/issue-import.mjs';

const nameOf = e => `${e.service || 'production'}: ${e.title.slice(0, 80)}`;

export default app => {
  const { HQ, prodErrors } = app, feature = 'proderrors';
  return [
    { method: 'GET', path: '/api/prod-errors', scope: 'none', handler: () => prodErrors.view() },
    { method: 'GET', path: '/api/prod-errors/due', scope: 'none', handler: () => prodErrors.due() },
    { method: 'POST', path: '/api/prod-errors/look', scope: 'none', feature, handler: async () => {
      await prodErrors.look();
      return prodErrors.view();
    } },
    { method: 'POST', path: '/api/prod-errors/hide', scope: 'none', feature, audit: ({ result }) => `Not a problem · ${nameOf(result)}`, handler: ({ b }) => prodErrors.hide(b.id) },
    { method: 'POST', path: '/api/prod-errors/restore', scope: 'none', feature, audit: ({ result }) => `Look at again · ${nameOf(result)}`, handler: ({ b }) => prodErrors.restore(b.id) },
    { method: 'POST', path: '/api/prod-errors/ticket', scope: 'sprint', feature, audit: ({ result }) => `Created local work ${result.key} from a production error`,
      handler: ({ b, n }) => prodErrors.promote(b.id, b, link => addLocalWork(HQ, n, b, app.repoList(), link)) },
    { method: 'GET', path: '/api/prod-errors/run', scope: 'none', feature, handler: ({ q }) => prodErrors.draft(q.get('id'), q.get('repo')) },
    { method: 'POST', path: '/api/prod-errors/run', scope: 'none', feature, audit: ({ result }) => `Started in the background: ${result.about}`, handler: ({ b }) => prodErrors.investigate(b) },
    { method: 'POST', path: '/api/prod-errors/run/stop', scope: 'none', feature, audit: ({ result }) => `Stopped background run: ${result.about}`, handler: ({ b }) => prodErrors.stop(b.key, b.id) },
  ];
};
