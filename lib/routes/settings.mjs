import { basename } from 'node:path';
import { loadSettings, saveSettings } from '../settings.mjs';
import { removeUserEnv } from '../secrets.mjs';

export default app => {
  const { ENV_FALLBACK, applyServices, repoList, root, secrets, settingsView, setup, testService } = app;
  return [
    { method: 'GET', path: '/api/settings', scope: 'none', handler: async () => {
      return settingsView();
    } },
    { method: 'GET', path: '/api/settings/repos', scope: 'none', handler: async () => {
      return { repos: repoList().map(r => ({ folder: basename(r.path), label: r.label, path: r.path })), root: root() };
    } },
    { method: 'POST', path: '/api/settings', scope: 'none', handler: async ({ b }) => {
      const s = saveSettings(b);
      await applyServices(s);
      return settingsView(s);
    } },
    { method: 'POST', path: '/api/settings/secret', scope: 'none', handler: async ({ b }) => {
      await secrets.set(String(b.name ?? ''), b.value ?? '');
      await applyServices();
      return settingsView();
    } },
    { method: 'POST', path: '/api/settings/import', scope: 'none', handler: async () => {
      const moved = await secrets.importFromEnvironment();
      const fields = { bitbucket: { user: ENV_FALLBACK.BITBUCKET_USER }, jenkins: { user: ENV_FALLBACK.JENKINS_USER, url: ENV_FALLBACK.JENKINS_URL } };
      const s = loadSettings();
      const patch = Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !s.workspaces[id]?.[k]))]));
      const saved = saveSettings({ workspaces: patch });
      for (const n of ['BITBUCKET_USER', 'JENKINS_USER', 'JENKINS_URL']) removeUserEnv(n);
      await applyServices(saved);
      return { ...await settingsView(saved), moved };
    } },
    { method: 'POST', path: '/api/settings/test', scope: 'none', handler: async ({ b }) => {
      return testService(String(b.feature ?? ''));
    } },
    { method: 'POST', path: '/api/settings/setup', scope: 'none', handler: async ({ b }) => {
      return setup(b);
    } },
  ];
};
