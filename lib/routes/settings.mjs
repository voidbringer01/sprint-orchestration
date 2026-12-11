import { basename } from 'node:path';
import { saveSettings } from '../settings.mjs';

export default app => {
  const { applyServices, integrations, repoList, root, settingsView, setup, testService } = app;
  return [
    { method: 'GET', path: '/api/settings', scope: 'none', handler: async () => {
      return settingsView();
    } },
    { method: 'GET', path: '/api/settings/repos', scope: 'none', handler: async () => {
      return { repos: repoList().map(r => ({ folder: basename(r.path), label: r.label, path: r.path })), root: root() };
    } },
    { method: 'POST', path: '/api/settings', scope: 'none', audit: () => 'Saved settings', handler: async ({ b }) => {
      const s = saveSettings(b);
      await applyServices(s);
      return settingsView(s);
    } },
    { method: 'POST', path: '/api/settings/secret', scope: 'none', audit: ({ b }) => `${b.value ? 'Saved' : 'Removed'} token ${b.name}`, handler: async ({ b }) => {
      await integrations.secrets.set(String(b.name ?? ''), b.value ?? '');
      await applyServices();
      return settingsView();
    } },
    { method: 'POST', path: '/api/settings/import', scope: 'none', audit: () => 'Imported settings and tokens from the Windows environment', handler: async () => {
      const { saved, moved } = await integrations.importFromEnvironment();
      await applyServices(saved);
      return { ...await settingsView(saved), moved };
    } },
    { method: 'POST', path: '/api/settings/test', scope: 'none', handler: async ({ b }) => {
      return testService(String(b.feature ?? ''));
    } },
    { method: 'POST', path: '/api/settings/setup', scope: 'none', audit: () => 'Set up the workspace', handler: async ({ b }) => {
      return setup(b);
    } },
  ];
};
