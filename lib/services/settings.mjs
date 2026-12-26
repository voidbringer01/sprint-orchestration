import { statSync } from 'node:fs';
import { choices, workspaceFeatures } from '../../public/shell/features.js';
import { loadSettings, saveSettings } from '../settings.mjs';
import { seedWorkspace } from '../setup.mjs';
import { DEFAULT_TRACKER, trackerForms, trackerTokenName } from '../tracker/index.mjs';

/** `onSeeded`: the workspace folder is there; `onReady`: the clients work with the new settings too. */
export function createSettingsViews({ hq, secrets, wikis, check, ready, applyServices, onSeeded, onReady, httpError }) {
  const settingsView = async (s = loadSettings()) => ({ ...s, secrets: await secrets.status(s.workspaces.github?.api), workspace: hq,
    trackers: trackerForms(), wikis: Object.entries(wikis).map(([id, w]) => ({ id, label: w.label })) });

  async function testService(feature) {
    await ready;
    const result = await check(feature);
    if (!result) throw httpError(400, `No test for ${feature}.`);
    return result;
  }

  /** First start: instance settings, tracker and Jenkins, then the workspace folder (templates, CLAUDE.md, REPOS.md, optional git). */
  async function setup(b) {
    const i = b.instance ?? {};
    if (!i.projectKey) throw httpError(400, 'A project key is needed.');
    if (typeof i.reposRoot !== 'string' || !statSync(i.reposRoot, { throwIfNoEntry: false })?.isDirectory())
      throw httpError(400, 'Repos folder must be an existing directory. Choose the folder containing your cloned repositories.');
    if (b.mode != null && !choices.some(([id]) => id === b.mode)) throw httpError(400, 'Unknown workspace.');
    const tr = b.tracker ?? {}, jk = b.jenkins ?? {}, bb = b.bitbucket ?? {};
    const token = String(tr.token ?? '').trim();
    const features = { tracker: !!tr.url, jenkins: !!jk.url, bitbucket: !!bb.token };
    if (b.mode) Object.assign(features, workspaceFeatures(b.mode));
    let s = saveSettings({
      instance: { ...i, onboarded: true },
      workspaces: {
        tracker: { type: tr.type || DEFAULT_TRACKER, url: tr.url || null, access: tr.access || null, user: tr.user || null, board: tr.board ? Number(tr.board) : null },
        jenkins: { url: jk.url || null, user: jk.user || null },
        bitbucket: { user: bb.user || null },
      },
      features,
    });
    const seeded = seedWorkspace(hq, s.instance, { gitInit: b.gitInit !== false });
    onSeeded();
    for (const [name, value] of [[trackerTokenName(tr.type), token], ['JENKINS_TOKEN', jk.token], ['BITBUCKET_TOKEN', bb.token]])
      if (value) await secrets.set(name, String(value).trim());
    if (token && s.workspaces.tracker.needsToken) s = saveSettings({}, undefined, trackerTokenName(tr.type));
    await applyServices(s);
    onReady();
    return { ...await settingsView(), seeded };
  }

  return { settingsView, testService, setup };
}
