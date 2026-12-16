// Composition root: builds the integration clients from the active profile and the token file, and builds them anew
// whenever settings or tokens change. Nothing else creates a client or reads a token.
import { join } from 'node:path';
import { loadSettings, saveSettings } from '../settings.mjs';
import { createSecrets, removeUserEnv } from '../secrets.mjs';
import { readUserEnv } from '../userenv.mjs';
import { createCodeHost } from '../code-host/index.mjs';
import { createCi } from '../ci/index.mjs';
import { createTracker, TRACKERS } from '../tracker/index.mjs';
import { createWiki, WIKIS } from '../wiki/index.mjs';
import { setInstance, workspaceDir } from '../project.mjs';
import { isOn } from '../../public/shell/features.js';
import { loadAdapters } from './adapters.mjs';
import { WORKFLOW_STEPS } from '../workflow.mjs';

// Legacy: an older app kept these in the Windows user environment; they still count until Settings > Import moves them.
export const LEGACY_ENV = ['BITBUCKET_USER', 'BITBUCKET_TOKEN', 'JENKINS_URL', 'JENKINS_USER', 'JENKINS_TOKEN'];

export function createContainer({ legacyEnv = readUserEnv(LEGACY_ENV), removeEnv = removeUserEnv,
  secrets = createSecrets({ env: { read: n => legacyEnv[n] || null, remove: removeEnv } }),
  adaptersDir = join(workspaceDir(), 'adapters') } = {}) {
  let codeHost = createCodeHost(), ci = createCi(), tracker = null, wiki = createWiki();
  const adapters = loadAdapters(adaptersDir, { tracker: TRACKERS, wiki: WIKIS, workflow: WORKFLOW_STEPS }).then(r => {
    for (const a of r.loaded) console.log(`[adapters] ${a.kind} ${a.id}: ${a.label}`);
    for (const a of r.failed) console.warn(`[adapters] ${a.kind} ${a.id}: ${a.error}`);
    return r;
  });

  /** Instance config, then the active profile's switches, fields and tokens into new clients (with empty caches). */
  async function rebuild(s = loadSettings()) {
    await adapters;
    setInstance(s.instance);
    const stored = await secrets.load().catch(e => { console.warn(`[settings] token file: ${e.message}`); return {}; });
    const ws = s.workspaces, on = id => isOn(s, id), t = ws.tracker ?? {};
    // One code host at a time: GitHub when it is switched on, else Bitbucket.
    codeHost = createCodeHost(on('github') ? { type: 'github', token: stored.GITHUB_TOKEN, ...(ws.github?.api ? { api: ws.github.api } : {}) }
      : on('bitbucket') ? { type: 'bitbucket', user: ws.bitbucket?.user || legacyEnv.BITBUCKET_USER, token: stored.BITBUCKET_TOKEN || legacyEnv.BITBUCKET_TOKEN } : {});
    ci = createCi({ type: 'jenkins', url: ws.jenkins?.url || legacyEnv.JENKINS_URL, repoJobs: ws.jenkins?.repos,
      ...(on('jenkins') ? { user: ws.jenkins?.user || legacyEnv.JENKINS_USER, token: stored.JENKINS_TOKEN || legacyEnv.JENKINS_TOKEN } : {}) });
    tracker = createTracker(on('tracker') ? { type: t.type ?? 'jira', url: t.url, user: t.user, board: t.board, token: stored.TRACKER_TOKEN } : {});
    wiki = createWiki(on('wiki') ? { type: ws.wiki?.type ?? 'confluence', url: ws.wiki?.url, user: ws.wiki?.user, token: stored.WIKI_TOKEN } : {}) ?? createWiki();
  }

  /** Moves the legacy tokens into the token file and the user names and URL into this profile, then removes all of them there. */
  async function importFromEnvironment() {
    const moved = await secrets.importFromEnvironment();
    const fields = { bitbucket: { user: legacyEnv.BITBUCKET_USER }, jenkins: { user: legacyEnv.JENKINS_USER, url: legacyEnv.JENKINS_URL } };
    const s = loadSettings();
    const patch = Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, Object.fromEntries(Object.entries(f).filter(([k, v]) => v && !s.workspaces[id]?.[k]))]));
    const saved = saveSettings({ workspaces: patch });
    for (const n of ['BITBUCKET_USER', 'JENKINS_USER', 'JENKINS_URL']) if (legacyEnv[n]) removeEnv(n);
    return { saved, moved };
  }

  const byFeature = { tracker: ['The issue tracker', () => tracker], bitbucket: ['Bitbucket', () => codeHost], github: ['GitHub', () => codeHost], jenkins: ['Jenkins', () => ci], wiki: ['The wiki', () => wiki] };

  /** Settings > Test for a service's feature switch; null for a feature that has no client. */
  async function check(feature, s = loadSettings()) {
    const [label, client] = byFeature[feature] ?? [];
    if (!client) return null;
    if (!isOn(s, feature)) return { ok: false, text: `${label} is turned off in this profile.` };
    if (feature === 'bitbucket' && isOn(s, 'github')) return { ok: false, text: 'GitHub is on in this profile, so it is the code host and Bitbucket is not used.' };
    return client()?.check() ?? { ok: false, text: 'No URL or token: enter both and save first.' };
  }

  return {
    secrets,
    rebuild,
    importFromEnvironment,
    check,
    codeHost: () => codeHost,
    ci: () => ci,
    tracker: () => tracker,
    trackerName: () => tracker?.name ?? 'the issue tracker',
    trackerConfigured: () => !!tracker?.configured(),
    wiki: () => wiki,
    clearCaches() { codeHost.clearCache(); ci.clearCache(); tracker?.clearCache(); wiki.clearCache(); },
    /** For the Sync page, under the names the page reads. */
    status: () => ({ bitbucket: { configured: codeHost.configured(), name: codeHost.name, ...codeHost.stats }, jenkins: { configured: ci.configured(), url: ci.url, ...ci.stats } }),
  };
}
