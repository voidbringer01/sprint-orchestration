export default app => [
  { method: 'GET', path: '/api/projects', scope: 'none', handler: () => app.projects.view() },
  { method: 'POST', path: '/api/projects', scope: 'none', audit: ({ result }) => `Added project ${result.dir}`, handler: ({ b }) => app.projects.add(b.dir) },
  { method: 'POST', path: '/api/projects/remove', scope: 'none', audit: ({ result }) => `Removed project ${result.dir} from the list`, handler: ({ b }) => app.projects.remove(b.port) },
];
