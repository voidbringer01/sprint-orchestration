// Composition root: builds the integration clients from the active profile and the token file, and builds them anew
// whenever settings or tokens change. Nothing else creates a client or reads a token.
import { join } from 'node:path';
import { loadSettings, saveSettings } from '../settings.mjs';
import { createSecrets, removeUserEnv, secretKey } from '../secrets.mjs';
import { readUserEnv } from '../userenv.mjs';
import { createCodeHost } from '../code-host/index.mjs';
import { createCi } from '../ci/index.mjs';
import { createTracker, DEFAULT_TRACKER, TRACKERS, trackerTokenName } from '../tracker/index.mjs';
import { createWiki, WIKIS } from '../wiki/index.mjs';
import { createCalendar } from '../calendar/index.mjs';
import { setInstance, workspaceDir } from '../project.mjs';
import { isOn } from '../../public/shell/features.js';
import { createErrors, createLogs } from '../errors/index.mjs';
import { loadAdapters } from './adapters.mjs';
import { WORKFLOW_STEPS } from '../workflow.mjs';

// Legacy: an older app kept these in the Windows user environment; they still count until Settings > Import moves them.
export const LEGACY_ENV = ['BITBUCKET_USER', 'BITBUCKET_TOKEN', 'JENKINS_URL', 'JENKINS_USER', 'JENKINS_TOKEN'];

export function createContainer({ legacyEnv = readUserEnv(LEGACY_ENV), removeEnv = removeUserEnv,
  secrets = createSecrets({ env: { read: n => legacyEnv[n] || null, remove: removeEnv } }),
  adaptersDir = join(workspaceDir(), 'adapters') } = {}) {
  const masks = new Set();
  let errors = null, logs = createLogs({}), codeHost = createCodeHost(), ci = createCi(), tracker = null, wiki = createWiki(), calendar = createCalendar();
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
    for (const token of [...Object.values(stored), legacyEnv.BITBUCKET_TOKEN, legacyEnv.JENKINS_TOKEN]) {
      if (token) masks.add(token);
    }
    const ws = s.workspaces, on = id => isOn(s, id), t = ws.tracker ?? {};
    codeHost = createCodeHost(on('github')
      ? { type: 'github', token: stored[secretKey('GITHUB_HOST_TOKEN', ws.github?.api)], api: ws.github?.api || undefined }
      : on('bitbucket')
      ? { type: 'bitbucket', user: ws.bitbucket?.user || legacyEnv.BITBUCKET_USER, token: stored.BITBUCKET_TOKEN || legacyEnv.BITBUCKET_TOKEN } : {});
    const ciConfig = { type: 'jenkins', url: ws.jenkins?.url || legacyEnv.JENKINS_URL, repoJobs: ws.jenkins?.repos };
    if (on('jenkins')) Object.assign(ciConfig, { user: ws.jenkins?.user || legacyEnv.JENKINS_USER, token: stored.JENKINS_TOKEN || legacyEnv.JENKINS_TOKEN });
    ci = ws.ci?.type === 'actions'
      ? createCi({ type: 'actions', api: ws.github?.api || undefined, repoJobs: ws.actions?.repos,
        token: on('github') ? stored[secretKey('GITHUB_HOST_TOKEN', ws.github?.api)] : null })
      : createCi(ciConfig);
    tracker = createTracker(on('tracker') ? { type: t.type ?? DEFAULT_TRACKER, url: t.url, user: t.user, board: t.board, access: t.access, token: t.needsToken ? null : stored[trackerTokenName(t.type)] } : {});
    errors = on('sentry') ? createErrors({ type: 'sentry', organization: ws.sentry?.organization,
      project: ws.sentry?.project, repo: ws.sentry?.repo, token: stored.SENTRY_TOKEN }) : null;
    logs = createLogs(on('proderrors') ? { link: ws.grafana?.link, metrics: ws.grafana?.metrics, fields: ws.grafana, token: stored.GRAFANA_TOKEN } : {});
    wiki = createWiki(on('wiki') ? { type: ws.wiki?.type ?? 'confluence', url: ws.wiki?.url, user: ws.wiki?.user, token: stored.WIKI_TOKEN } : {}) ?? createWiki();
    calendar = createCalendar(on('calendar') ? { url: stored.CALENDAR_URL } : {});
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

  const byFeature = { sentry: ['Sentry', () => errors], proderrors: ['Grafana', () => logs], tracker: ['The issue tracker', () => tracker], github: ['GitHub', () => codeHost], bitbucket: ['Bitbucket', () => codeHost], jenkins: ['Jenkins', () => ci], wiki: ['The wiki', () => wiki], calendar: ['The calendar', () => calendar] };

  /** Settings > Test for a service's feature switch; null for a feature that has no client. */
  async function check(feature, s = loadSettings()) {
    if (feature === 'jenkins' && s.workspaces.ci?.type === 'actions') return { ok: false, text: 'GitHub Actions is selected.' };
    const [label, client] = byFeature[feature] ?? [];
    if (!client) return null;
    if (!isOn(s, feature)) return { ok: false, text: `${label} is turned off in this profile.` };
    if (feature === 'bitbucket' && isOn(s, 'github')) return { ok: false, text: 'GitHub is the active code host.' };
    return client()?.check() ?? { ok: false, text: 'No URL or token: enter both and save first.' };
  }

  return {
    secrets,
    redact(text) {
      for (const value of masks) text = text.replaceAll(value, '[redacted]');
      return text;
    },
    rebuild,
    importFromEnvironment,
    check,
    codeHost: () => codeHost,
    ci: () => ci,
    tracker: () => tracker,
    trackerName: () => tracker?.name ?? 'the issue tracker',
    trackerConfigured: () => !!tracker?.configured(),
    errors: () => errors,
    logs: () => logs,
    wiki: () => wiki,
    calendar: () => calendar,
    clearCaches() { codeHost.clearCache(); ci.clearCache(); tracker?.clearCache(); wiki.clearCache(); calendar.clearCache(); },
    /** For the Sync page, under the names the page reads. */
    status: () => ({ bitbucket: { configured: codeHost.configured(), name: codeHost.name, ...codeHost.stats }, jenkins: { name: ci.name, configured: ci.configured(), url: ci.url, ...ci.stats } }),
  };
}
