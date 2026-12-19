import { readdir } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { loadSettings, trackerTokenSaved, saveSettings } from '../settings.mjs';
import { PRESET_VARS } from '../prompts.mjs';

export default app => {
  const { applyServices, integrations, presets, repoList, root, settingsView, setup, testService } = app;
  return [
    { method: 'GET', path: '/api/settings', scope: 'none', handler: async () => {
      return settingsView();
    } },
    { method: 'GET', path: '/api/settings/repos', scope: 'none', handler: async () => {
      const actions = loadSettings().workspaces.ci?.type === 'actions';
      const repos = await Promise.all(repoList().map(async r => {
        const repo = { folder: basename(r.path), label: r.label, path: r.path };
        if (actions) repo.workflows = (await readdir(join(r.path, '.github', 'workflows')).catch(() => []))
          .filter(file => /\.ya?ml$/i.test(file)).sort();
        return repo;
      }));
      return { repos, root: root() };
    } },
    { method: 'GET', path: '/api/settings/presets', scope: 'none', handler: async () => {
      return { dir: presets.dir, presets: presets.list(), vars: PRESET_VARS };
    } },
    { method: 'POST', path: '/api/settings/presets', scope: 'none', audit: ({ b }) => `Saved task preset ${b.id}`, handler: async ({ b }) => {
      return { presets: presets.save(b.id, b.text) };
    } },
    { method: 'POST', path: '/api/settings/presets/reset', scope: 'none', audit: ({ b, result }) => (result.builtin ? `Reset task preset ${b.id} to built-in` : `Deleted task preset ${b.id}`), handler: async ({ b }) => {
      return presets.reset(b.id);
    } },
    { method: 'POST', path: '/api/settings', scope: 'none', audit: () => 'Saved settings', handler: async ({ b }) => {
      const s = saveSettings(b);
      await applyServices(s);
      return settingsView(s);
    } },
    { method: 'POST', path: '/api/settings/secret', scope: 'none', audit: ({ b }) => `${b.value ? 'Saved' : 'Removed'} token ${b.name}`, handler: async ({ b }) => {
      await integrations.secrets.set(String(b.name ?? ''), b.value ?? '', loadSettings().workspaces.github?.api);
      if (b.value) trackerTokenSaved(b.name);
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
