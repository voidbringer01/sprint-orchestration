import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legacyRedirect, parseHash } from '../public/shell/router.js';
import product, { hasSource } from '../public/ws/product/index.js';
import { FEATURE_IDS, agentIds, isOn, codeHostChoice, codeHostPatch, workspaceFeatures } from '../public/shell/features.js';
import settingsWorkspace, { INSTANCE, agentsCard, codeHostHtml, sectionStatus } from '../public/shell/settings.js';
import { modeOf, navigation } from '../public/shell/workspaces.js';
import { notification, awaySummary, NOTIFY_KINDS } from '../public/ws/sprint/events.js';
import { holdFocus, pollLine, pollTable } from '../public/ui/kit.js';
import { historyFilter } from '../public/ws/sprint/sessions.js';
import { agentCards, backgroundRuns, todayChip } from '../public/ws/sprint/agents.js';
import { boardChipState, inlineMd, linkedFilter, md, menuTickets, withoutWho } from '../public/ws/sprint/core.js';
import { pick } from '../public/shell/palette.js';
import { repoRows, syncState } from '../public/ws/sprint/pages.js';
import { byFile } from '../public/ws/sprint/prs.js';
import { aggregate, updateInbox } from '../lib/ws/today/routes.mjs';
import { scrollMemory } from '../public/shell/scroll.js';
import { crumbs, detailParent } from '../public/shell/crumbs.js';
import { summary as sprintSummary } from '../lib/ws/sprint/routes.mjs';
import { match, dispatch } from '../lib/ws/index.mjs';
import { loadSettings, saveSettings, mergeSettings } from '../lib/settings.mjs';

test('background runs show reservations, actions and escaped errors across boards', () => {
  const run = { id: 'a', key: 'DEMO-1', about: 'Build', url: 'https://example.com', startedAt: new Date().toISOString(), runUsd: 0.5 };
  const done = { ...run, id: 'b', key: 'DEMO-2', finishedAt: run.startedAt, costUsd: 0.1, ok: true };
  const html = backgroundRuns({ spentToday: 0.7, dayUsd: 5, reserved: 0.5, runs: [
    { ...run, kind: 'implement' }, { ...done, automatic: true }, { ...done, id: 'c', ok: false, error: '<failed>' },
  ] }, [{ key: run.key }]);
  for (const part of ['$0.70 of $5.00', '$0.50 reserved', 'DEMO-2', 'Manual', 'Automatic', 'changes files', '&lt;failed&gt;', '/t/1/sessions']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('/t/2/sessions'));
  assert.deepEqual(html.match(/data-act="run-\w+"/g), ['data-act="run-stop"', 'data-act="run-result"']);
});

const sectionIds = ['general', 'projects', 'project', 'services', 'builds', 'agents', 'presets', 'automation', 'notifications', 'advanced'];

function settingsView(id, features = {}, overrides = {}) {
  const requests = [], handlers = {}, updates = [];
  const el = {
    addEventListener(event, fn) { handlers[event] = fn; },
    querySelectorAll: () => [],
    querySelector(selector) { return { set innerHTML(html) { updates.push([selector, html]); } }; },
  };
  const settings = {
    profiles: [{ id: 'demo', name: 'Demo' }], profile: 'demo', features, workspaces: {},
    trackers: [{ id: 'demo', label: 'Demo', fields: [] }], secrets: { JENKINS_TOKEN: 'environment' },
  };
  const ctx = {
    settings, toast: () => {}, stale: () => false, on: () => () => {},
    api(path) { requests.push(path); return new Promise(() => {}); },
    ...overrides,
  };
  settingsWorkspace.pages[id](el, [], ctx);
  return { el, requests, handlers, updates };
}

test('Settings index and sidebar link to the same sections in route order', t => {
  t.after(() => { delete globalThis.localStorage; });
  globalThis.localStorage = { getItem: () => null };
  const { el, requests } = settingsView('index');
  const links = sectionIds.map(id => '#/settings/' + id);
  assert.deepEqual(Object.keys(settingsWorkspace.pages), ['index', ...sectionIds]);
  assert.deepEqual([...el.innerHTML.matchAll(/href="([^"]+)"/g)].map(m => m[1]), links);
  assert.deepEqual(settingsWorkspace.menu()[0].items, [{ label: 'All settings', href: '#/settings' },
    ...sectionIds.map((id, i) => ({ label: settingsWorkspace.pageTitles[id], href: links[i] }))]);
  assert.match(el.innerHTML, /Tokens available to import/);
  assert.doesNotMatch(el.innerHTML, /JENKINS_TOKEN|<input|<select/);
  assert.deepEqual(requests, ['/api/polls']);
  for (const mode of ['development', 'product', 'both']) {
    const nav = navigation({ features: workspaceFeatures(mode) }, { getItem: () => 'product' });
    const active = nav.active;
    for (const link of links) {
      assert.ok(nav.enter(link));
      assert.equal(nav.active, active);
    }
  }
});

test('Settings assigns each field and feature once and loads only section data', t => {
  const browser = new EventTarget();
  t.after(() => { delete globalThis.window; });
  globalThis.window = browser;
  const expected = {
    general: ['notes', 'vault', 'sharingreview', 'demand', 'examples', 'assumptions', 'slices', 'clarify', 'measure', 'replies', 'unblock', 'wipwarn', 'deadlines', 'reviewcap', 'waits'], project: ['exclusions', 'boundary', 'requirements', 'decisionaudit', 'playbooks', 'posttask'], services: ['tracker', 'wiki', 'sentry', 'proderrors', 'calendar', 'bitbucket'],
    builds: ['jenkins'], agents: ['claude', 'codex', 'copilot', 'runs', 'securityreview', 'repoguides', 'runreviews', 'competition', 'delegation', 'workers', 'pipeline', 'mcp', 'findings', 'reminders'], presets: [],
    automation: ['gitfetch', 'testwarnings', 'taskhistory', 'diffnotes', 'flagreviews', 'releasedrafts', 'claudeapp', 'codexapp', 'trackertab'], advanced: [],
  };
  const endpoints = {
    agents: ['/api/agents', '/api/hooks'], presets: ['/api/settings/presets'],
    builds: ['/api/settings/repos'], automation: ['/api/polls'],
  };
  const fields = [], switches = [];
  let off = 0;
  for (const [id, ids] of Object.entries(expected)) {
    const { el, requests } = settingsView(id, {}, { on: () => () => { off++; } });
    const html = el.innerHTML;
    assert.ok(html.includes('<h1>' + settingsWorkspace.pageTitles[id] + '</h1>'));
    assert.deepEqual(requests, endpoints[id] ?? []);
    assert.deepEqual([...html.matchAll(/data-feature="([^"]+)"/g)].map(m => m[1]), ids);
    fields.push(...[...html.matchAll(/data-instance="([^"]+)"/g)].map(m => m[1]));
    switches.push(...ids);
    if (id === 'general') assert.match(html, /id="set-mode"/);
    if (id === 'services') assert.match(html, /value="github"/);
  }
  browser.dispatchEvent(new Event('hashchange'));
  assert.equal(off, 1);
  assert.deepEqual(fields.sort(), INSTANCE.map(f => f.key).sort());
  assert.deepEqual([...switches, 'product', 'sprint', 'github'].sort(), [...FEATURE_IDS].sort());
  const presets = settingsView('presets', { claude: false, codex: false, copilot: false });
  assert.deepEqual(presets.requests, []);
  assert.match(presets.el.innerHTML, /href="#\/settings\/agents"/);
  assert.deepEqual(settingsView('agents', { claude: false }).requests, ['/api/agents']);
});

test('Builds suggests local workflows and keeps Actions settings separate from Jenkins', async () => {
  const settings = { features: { github: true }, workspaces: { ci: { type: 'actions' }, jenkins: { repos: { api: { ci: 'job/api' } } } }, profiles: [] };
  const view = settingsView('builds', {}, {
    settings, api: async () => ({ repos: [{ folder: 'api', workflows: ['test.yml'] }] }),
    saveSettings: async patch => {
      assert.deepEqual(patch, { workspaces: { actions: { repos: { api: { ci: 'test.yml' } } } } });
      return settings;
    },
  });
  await Promise.resolve();
  assert.match(view.updates[0][1], /option value="test.yml"/);
  assert.doesNotMatch(view.el.innerHTML, /JENKINS_TOKEN|job\/api/);
  await view.handlers.change({ target: { matches: s => s === '[data-job]', dataset: { job: 'ci' }, value: 'test.yml',
    closest: () => ({ dataset: { repo: 'api' } }) } });
});

test('Builds loads jobs when enabled and ignores late responses after navigation', async () => {
  const features = { jenkins: false };
  const disabled = settingsView('builds', features);
  assert.deepEqual(disabled.requests, []);
  assert.match(disabled.el.innerHTML, /data-feature="jenkins"/);
  const view = settingsView('builds', features, {
    saveSettings: async patch => {
      assert.deepEqual(patch, { features: { jenkins: true } });
      return { features: patch.features, profiles: [], workspaces: {} };
    },
  });
  const pending = Promise.withResolvers();
  let stale = false;
  const late = settingsView('builds', {}, { api: () => pending.promise, stale: () => stale });
  stale = true;
  pending.resolve({ repos: [{ folder: 'example' }] });
  await pending.promise;
  assert.deepEqual(late.updates, []);
  const loaded = settingsView('builds', {}, { api: async () => ({ repos: [{ folder: 'example' }] }) });
  await Promise.resolve();
  assert.equal(loaded.updates[0][0], '#set-jobs');
  assert.match(loaded.updates[0][1], /data-repo="example"/);
  await view.handlers.change({ target: {
    matches: selector => selector === '[data-switch]', checked: true,
    closest: () => ({ dataset: { feature: 'jenkins' } }),
  } });
  assert.deepEqual(view.requests, ['/api/settings/repos']);
});

test('Code host selects one provider, remembers it while off and preserves both configurations', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-provider-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.json');
  const save = patch => saveSettings(patch, file);
  const old = save({ features: { github: true, bitbucket: true },
    workspaces: { bitbucket: { user: 'ada@example.com' }, github: { api: 'https://git.example.com/api/v3' } } });
  const html = codeHostHtml(old);
  assert.match(html, /<strong>Code host<\/strong>/);
  assert.match(html, /value="github" selected/);
  assert.match(html, /data-secret="GITHUB_HOST_TOKEN"/);
  assert.doesNotMatch(html, /BITBUCKET_TOKEN|bitbucket.user/);
  const off = save(codeHostPatch('github', false));
  assert.equal(off.features.github || off.features.bitbucket, false);
  assert.doesNotMatch(codeHostHtml(off), /data-secret/);
  const restored = save(codeHostPatch(codeHostChoice(loadSettings(file)), true));
  assert.match(codeHostHtml(restored), /git.example.com/);
  const other = save(codeHostPatch('bitbucket', true));
  assert.equal(other.features.github, false);
  assert.match(codeHostHtml(other), /ada@example.com/);
  assert.match(codeHostHtml(other), /data-secret="BITBUCKET_TOKEN"/);
  assert.doesNotMatch(codeHostHtml(other), /GITHUB_HOST_TOKEN|github.api/);
});

test('Agent sessions offers the enabled agents; background limits need one of them, not Claude Code', () => {
  const s = { features: { claude: false, codex: true, copilot: true }, workspaces: { agents: { default: 'copilot' } } };
  const html = agentsCard(s);
  assert.match(html, /<h2>Agent sessions<\/h2>/);
  assert.match(html, /value="copilot" selected/);
  assert.doesNotMatch(html, /value="claude"/);
  assert.equal(isOn(s, 'runs'), true);
  assert.equal(isOn({ features: { claude: false, codex: false, copilot: false } }, 'runs'), false);
});

test('workspace choices scope routes, preserve existing switches and isolate project history', () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const open = (mode, projectKey = 'DEMO') => navigation({ instance: { projectKey }, features: workspaceFeatures(mode) }, storage);
  assert.equal(modeOf({}), 'development');
  assert.equal(modeOf({ features: { sprint: false } }), 'shared');
  const both = open('both');
  assert.equal(both.resume(), '#/today');
  assert.ok(both.enter('#/sprint/t/4122/plan'));
  assert.ok(both.enter('#/product/draft'));
  assert.ok(both.enter('#/notes'));
  assert.equal(both.allowed('sprint'), false);
  assert.equal(both.resume('development'), '#/sprint/t/4122/plan');
  assert.equal(open('both').resume(), '#/product/draft');
  assert.equal(open('both', 'OTHER').resume(), '#/today');
  values.set([...values.keys()].find(k => k.endsWith(':development')), '#/sprint/agents');
  assert.equal(open('both').resume('development'), '#/agents');
  const pm = open('product');
  assert.equal(pm.both, false);
  assert.equal(pm.enter('#/sprint/t/4122'), false);
  assert.equal(pm.resume(), '#/product');
  assert.equal(open('development').enter('#/product'), false);
});

test('Agents is a Development workspace, there only while an agent is turned on', () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const open = (mode, agents) => navigation({ instance: { projectKey: 'DEMO' }, features: { ...workspaceFeatures(mode), ...Object.fromEntries(agentIds.map(id => [id, agents])) } }, storage);
  assert.equal(open('development', true).allowed('agents'), true);
  assert.equal(open('development', false).allowed('agents'), false);
  assert.equal(open('product', true).allowed('agents'), false);
  const both = open('both', true);
  assert.ok(both.enter('#/agents/sessions'));
  assert.equal(both.active, 'development');
  assert.equal(open('both', true).resume('development'), '#/agents/sessions');
});

test('Product draft survives a switch and only links back from the matching ticket', async () => {
  const fields = { '#idea-title': {}, '#idea-source': {}, '[data-act=save-idea]': {}, textarea: {}, '#product-key': {}, '[data-act=open-ticket]': {} };
  const el = { querySelector: selector => fields[selector] };
  let opened;
  const ctx = {
    both: true, settings: { instance: { projectKey: 'DEMO' } }, stale: () => false,
    api: path => { assert.equal(path, '/api/product/ticket/DEMO-4122'); return { key: 'DEMO-4122', sprint: 57 }; },
    openTicket: ticket => { opened = ticket; },
  };
  product.pages.draft(el, [], ctx);
  assert.equal(hasSource('DEMO-4122'), false);
  fields.textarea.oninput({ target: { value: 'Only filtered orders' } });
  fields['#product-key'].oninput({ target: { value: 'demo-4122' } });
  await fields['[data-act=open-ticket]'].onclick();
  assert.deepEqual(opened, { key: 'DEMO-4122', sprint: 57 });
  assert.equal(hasSource('DEMO-4122'), true);
  assert.equal(hasSource('DEMO-4123'), false);
  product.pages.draft(el, [], { ...ctx, both: false });
  assert.match(el.innerHTML, /Only filtered orders/);
  assert.doesNotMatch(el.innerHTML, /Open in Development/);
});

test('old hashes redirect into the Sprint workspace; workspace hashes stay', () => {
  assert.equal(legacyRedirect('#/'), '#/today');
  assert.equal(legacyRedirect(''), '#/today');
  assert.equal(legacyRedirect('#/t/4118/plan'), '#/sprint/t/4118/plan');
  assert.equal(legacyRedirect('#/t/4118/changes/2'), '#/sprint/t/4118/changes/2');
  for (const p of ['questions', 'repos', 'standup', 'review', 'sync']) assert.equal(legacyRedirect(`#/${p}`), `#/sprint/${p}`);
  assert.equal(legacyRedirect('#/sessions/demo'), '#/agents/sessions/demo');
  assert.equal(legacyRedirect('#/usage'), '#/agents/usage');
  assert.equal(legacyRedirect('#/sprint/agents'), '#/agents');
  assert.equal(legacyRedirect('#/sprint/sessions/fix%20login'), '#/agents/sessions/fix%20login');
  assert.equal(legacyRedirect('#/sprint/usage'), '#/agents/usage');
  assert.equal(legacyRedirect('#/sprint/sync'), null);
  assert.equal(legacyRedirect('#/prs/reporting-service/439'), '#/sprint/prs/reporting-service/439');
  assert.equal(legacyRedirect('#/nonsense'), '#/today');
  for (const h of ['#/today', '#/sprint', '#/agents', '#/agents/usage', '#/notes/list/x', '#/settings', '#/setup']) assert.equal(legacyRedirect(h), null);
  assert.equal(legacyRedirect('#/orders/order/WS-1'), '#/today');
});

test('parseHash splits workspace, page and params', () => {
  assert.deepEqual(parseHash('#/notes/list/todo'), { ws: 'notes', page: 'list', params: ['todo'], redirect: null });
  assert.equal(parseHash('#/t/4118').ws, 'sprint');
});

test('today: one failing and one slow summary are unavailable, the rest still answer, waiting oldest first', async () => {
  const d = await aggregate({
    a: { summary: () => ({ waiting: [{ title: 'new', since: '2026-12-05T10:00:00Z' }], card: { title: 'A' } }) },
    b: { summary: () => { throw new Error('boom'); } },
    c: { summary: () => new Promise(r => setTimeout(() => r({ waiting: [{ title: 'late' }] }), 500)) },
    d: { summary: async () => ({ waiting: [{ title: 'old', since: '2026-12-05T08:00:00Z' }, { title: 'undated' }] }) },
    e: {},
  }, {}, 100);
  assert.equal(d.workspaces.b.ok, false);
  assert.match(d.workspaces.b.error, /boom/);
  assert.equal(d.workspaces.c.ok, false);
  assert.match(d.workspaces.c.error, /100 ms/);
  assert.equal(d.workspaces.e.ok, true);
  assert.deepEqual(d.waiting.map(w => w.title), ['old', 'new', 'undated']);
  assert.deepEqual(d.waiting.map(w => w.workspace), ['d', 'a', 'd']);
  assert.equal(d.workspaces.a.card.title, 'A');
});

test('today: a slow source answers from its last summary instead of holding the page up, and the run updates it', async () => {
  let n = 0;
  const slow = { summary: () => new Promise(r => setTimeout(() => r({ card: { title: `run ${++n}` } }), n ? 600 : 0)) };
  assert.equal((await aggregate({ slow }, {}, 2000)).workspaces.slow.card.title, 'run 1');
  const t = Date.now();
  assert.equal((await aggregate({ slow }, {}, 2000)).workspaces.slow.card.title, 'run 1');
  assert.ok(Date.now() - t < 550, 'did not wait for the slow run');
  await new Promise(r => setTimeout(r, 700));
  assert.equal((await aggregate({ slow }, {}, 2000)).workspaces.slow.card.title, 'run 2');
});

test('today: blockers first, and done or snoozed items are hidden from the inbox', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-today-inbox-'));
  try {
    updateInbox(dir, { id: 'done', done: true });
    updateInbox(dir, { id: 'snoozed', snoozeUntil: new Date(Date.now() + 3600_000).toISOString() });
    const d = await aggregate({
      sprint: { summary: async () => ({ waiting: [
        { id: 'later-blocker', title: 'later blocker', kind: 'review', blocksOthers: true, since: '2026-12-05T10:00:00Z' },
        { id: 'done', title: 'done', kind: 'review', blocksOthers: true, since: '2026-12-05T09:00:00Z' },
        { id: 'snoozed', title: 'snoozed', kind: 'build', blocksOthers: true, since: '2026-12-05T08:00:00Z' },
        { id: 'old-blocker', title: 'old blocker', kind: 'review', blocksOthers: true, since: '2026-12-05T07:00:00Z' },
        { id: 'old-non-blocker', title: 'old non blocker', kind: 'session', blocksOthers: false, since: '2026-12-05T06:00:00Z' },
      ] }) },
    }, { root: dir }, 200);
    assert.deepEqual(d.waiting.map(w => w.id), ['old-blocker', 'later-blocker', 'old-non-blocker']);
    assert.deepEqual(d.hidden.map(w => w.id), ['snoozed', 'done'], 'still there to restore');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sprint summary: waiting items use inbox kinds and include review/build/question/mention sources', async () => {
  const out = await sprintSummary({
    api: async (path, params) => {
      if (path === '/api/sprints') return [57];
      if (path === '/api/attention') return [
        { id: 's1', key: 'DEMO-1', title: 'Session title', state: 'waiting', lastAt: '2026-12-05T10:00:00Z', lastBuild: { ok: false, at: '2026-12-05T09:00:00Z' } },
      ];
      if (path === '/api/palette') return { questions: [{ key: 'DEMO-1', index: 0, text: 'Need answer' }], tickets: [] };
      if (path === '/api/release/flags') return { flags: [
        { key: 'DEMO-2', sprint: 56, name: 'legacy.csv', owner: 'Ana', condition: 'All tenants migrated', review: '2025-01-01', revision: 1, due: true },
        { key: 'DEMO-3', name: 'future', due: false },
      ] };
      if (path === '/api/prs') return { prs: [
        { id: 8, repo: 'repo-a', title: 'Needs review', reviewer: true, mine: false, review: null, author: { name: 'Casey' }, updated: '2026-12-05T11:00:00Z' },
        { id: 9, repo: 'repo-a', title: 'My change', reviewer: false, mine: true, review: null, author: { name: 'Robin' }, updated: '2026-12-05T11:30:00Z',
          jenkins: { last: { state: 'FAILURE', at: '2026-12-05T12:00:00Z' } } },
      ] };
      if (path === '/api/tracker/mentions') {
        assert.ok(params?.since);
        return { mentions: [{ id: '31', key: 'DEMO-2', title: 'Please answer', by: 'Alex', url: 'https://example.com/t/DEMO-2', at: '2026-12-05T13:00:00Z' }] };
      }
      if (path === '/api/measures/due') return { checkins: [{ key: 'DEMO-3', statement: 'The manager no longer deletes rows by hand', question: 'Does the manager still delete rows by hand?', owner: 'Ada', due: '2026-12-05' }] };
      if (path === '/api/repos/guides') return { guides: [{ folder: 'api', commit: 'abc1234', why: ['new: src/orders'], often: 2, answered: null }, { folder: 'web', why: [], often: 0, answered: 'run-7' }] };
      return null;
    },
  });
  const kinds = out.waiting.map(x => x.kind);
  assert.equal(out.waiting.find(x => x.id === 'review|repo-a|8').link, '#/sprint/prs/repo-a/8/changes');
  assert.equal(out.waiting.find(x => x.id === 'build|repo-a|9').link, '#/sprint/prs/repo-a/9/changes');
  assert.deepEqual(out.waiting.filter(x => x.kind === 'flag').map(x => x.title), ['DEMO-2 · legacy.csv']);
  assert.ok(kinds.includes('session'));
  assert.ok(kinds.includes('question'));
  assert.equal(kinds.filter(k => k === 'build').length, 2);
  assert.deepEqual(out.waiting.filter(x => x.kind === 'checkin').map(x => [x.title, x.meta, x.link]),
    [['DEMO-3: Does the manager still delete rows by hand?', 'Ask Ada · success statement: The manager no longer deletes rows by hand', '#/sprint/t/3/plan']]);
  assert.deepEqual(out.waiting.filter(x => x.kind === 'review').map(x => x.title), ['repo-a #8: Needs review']);
  assert.ok(out.waiting.some(x => x.kind === 'build' && x.title === 'repo-a #9: My change' && x.meta === 'Your branch build failed'));
  assert.deepEqual(out.waiting.filter(x => x.kind === 'guide').map(x => [x.id, x.title, x.meta, x.link]), [
    ['guide|api|abc1234|new: src/orders', 'The guide of api may be out of date', 'new: src/orders · Replaced 2 times in 90 days', '#/sprint/repos/api'],
    ['guide|web|run-7', 'The agent has checked the guide of web', 'Read its answer', '#/sprint/repos/web']]);
  assert.ok(kinds.includes('mention'));
  assert.ok(out.waiting.every(x => typeof x.blocksOthers === 'boolean' && typeof x.link === 'string' && x.href === x.link));
});

test('sprint summary: sessions with the same title, and their states, have different inbox ids', async () => {
  const session = (id, state) => ({ id, key: 'DEMO-1', title: 'Same title', state, lastAt: '2026-12-05T10:00:00Z' });
  const ids = async attention => (await sprintSummary({
    api: async path => (path === '/api/attention' ? attention : path === '/api/palette' ? { questions: [], tickets: [] } : path === '/api/sprints' ? [57] : {}),
  })).waiting.map(x => x.id);
  const all = [...await ids([session('s1', 'waiting'), session('s2', 'waiting')]), ...await ids([session('s1', 'approval')])];
  assert.equal(new Set(all).size, 3);
});

test('a question loses the part that says who to ask, and nothing else', () => {
  const cut = (text, who) => withoutWho({ text, who });
  assert.equal(cut('Which fields? Who to ask: Ada Lovelace.', 'Ada Lovelace'), 'Which fields?');
  assert.equal(cut('Which fields? **Who to ask:** Ada (Ops). Needed soon.', 'Ada (Ops)'), 'Which fields? Needed soon.');
  assert.equal(cut('Which fields — all of them? — Ada', 'Ada'), 'Which fields — all of them?');
  assert.equal(cut('Which fields? @Ada', 'Ada'), 'Which fields?');
  assert.equal(cut('Can @Ada check?', 'Ada'), 'Can @Ada check?');
  assert.equal(cut('Which fields?', null), 'Which fields?');
});

test('sprint summary: a session title that starts with its ticket key does not get it twice', async () => {
  const titles = async title => (await sprintSummary({
    api: async path => (path === '/api/attention' ? [{ id: 's1', key: 'DEMO-1', title, state: 'waiting', lastBuild: { ok: false } }] : path === '/api/palette' ? { questions: [], tickets: [] } : path === '/api/sprints' ? [57] : {}),
  })).waiting.map(x => x.title);
  assert.deepEqual(await titles('DEMO-1 Export button'), ['DEMO-1 Export button', 'DEMO-1 Export button']);
  assert.deepEqual(await titles('DEMO-12 is related'), ['DEMO-1: DEMO-12 is related', 'DEMO-1: DEMO-12 is related']);
});

test('scroll: each history entry keeps its place, also after a reload', () => {
  const kept = new Map(), storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const history = { state: { other: 1 }, replaceState(state) { this.state = state; } };
  let n = 0;
  const open = () => scrollMemory({ history, storage, newId: () => `e${++n}` });
  const places = open(), visit = (from, y) => { places.leave(y); return places.show(from); };
  const board = places.entry(), boardState = history.state;
  assert.deepEqual(boardState, { other: 1, entry: 'e1' });
  assert.equal(places.show(board), null);
  history.state = null;
  const ticket = places.entry();
  assert.equal(visit(ticket, 700), null, 'a new entry has no place yet');
  history.state = boardState;
  assert.equal(places.entry(), board);
  assert.equal(visit(board, 40), 700);
  places.save();
  assert.equal(open().show(ticket), 40);
  kept.set('hq-scroll', '{');
  assert.equal(open().show(ticket), null);
});

test('a repaint keeps the focus on the same control, or on the one that took its place', () => {
  const button = (act, id) => ({ tagName: 'BUTTON', id: '', dataset: { act, id }, getAttribute: () => null, isConnected: true, focus() { document.activeElement = this; } });
  const root = { rows: [], contains(x) { return this.rows.includes(x); }, querySelectorAll() { return this.rows; } };
  const body = {};
  const repaint = (from, to) => {
    root.rows = from;
    document.activeElement = from[2];
    const refocus = holdFocus(root);
    for (const x of from) x.isConnected = false;
    root.rows = to;
    document.activeElement = body;
    refocus();
    return document.activeElement.dataset;
  };
  const row = id => [button('snooze', id), button('done', id)];
  globalThis.document = { body, activeElement: body };
  try {
    assert.deepEqual(repaint([...row('a'), ...row('b')], [...row('new'), ...row('a'), ...row('b')]), { act: 'snooze', id: 'b' });
    assert.deepEqual(repaint([...row('a'), ...row('b'), ...row('c')], [...row('a'), ...row('c')]), { act: 'snooze', id: 'c' });
    assert.deepEqual(repaint([...row('a'), ...row('b')], row('a')), { act: 'snooze', id: 'a' });
  } finally { delete globalThis.document; }
});

test('today: a done item comes back when it happens again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-today-again-'));
  const shown = async since => (await aggregate({ sprint: { summary: async () => ({ waiting: [{ id: 'x', title: 'x', since }] }) } }, { root: dir }, 200)).waiting.length;
  try {
    updateInbox(dir, { id: 'x', done: true, since: '2026-12-05T10:00:00Z' });
    assert.equal(await shown('2026-12-05T10:00:00Z'), 0);
    assert.equal(await shown('2026-12-05T11:00:00Z'), 1);
    updateInbox(dir, { id: 'x', done: null });
    assert.equal(await shown('2026-12-05T10:00:00Z'), 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('today: an unreadable inbox file is not overwritten, and the page still answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-today-broken-'));
  const file = join(dir, '.config', 'today-inbox.json');
  try {
    updateInbox(dir, { id: 'x', done: true });
    writeFileSync(file, '{"done":{"x":tr');
    assert.throws(() => updateInbox(dir, { id: 'y', done: true }), /Check the JSON in \.config\/today-inbox\.json/);
    assert.equal(readFileSync(file, 'utf8'), '{"done":{"x":tr');
    assert.equal((await aggregate({ a: { summary: async () => ({ waiting: [{ id: 'x', title: 'x' }] }) } }, { root: dir }, 200)).waiting.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('registry: /api/<id>/<sub> goes to that workspace; unknown id = null, handle() === false = false (404)', async () => {
  const seen = [];
  const ws = { orders: { handle: async (_q, _s, sub, ctx) => { seen.push([sub, ctx.workspace]); return sub !== 'missing'; } } };
  assert.equal(match('/api/orders', ws), null);
  assert.equal(match('/api/sprint/x').id, 'sprint');
  assert.equal(match('/api/nope/x', ws), null);
  assert.equal(await dispatch({}, {}, '/api/orders/templates/pv', {}, ws), true);
  assert.equal(await dispatch({}, {}, '/api/orders/missing', {}, ws), false);
  assert.equal(await dispatch({}, {}, '/api/nope/x', {}, ws), null);
  assert.deepEqual(seen, [['templates/pv', 'orders'], ['missing', 'orders']]);
});

test('the default workspace stubs answer nothing yet; notes forwards vault/* to the vault module', async () => {
  for (const p of ['/api/sprint/x', '/api/notes/x', '/api/notes/vault/list']) assert.equal(await dispatch({}, {}, p, {}), false);
  for (const p of ['/api/nope/x', '/api/missing/x']) assert.equal(await dispatch({}, {}, p, {}), null);
});

test('settings: defaults, round trip, validation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-settings-'));
  try {
    const file = join(dir, '.config', 'settings.json');
    const fresh = loadSettings(file);
    assert.deepEqual(fresh.instance, {});
    assert.deepEqual(fresh.workspaces, {});
    assert.deepEqual(Object.keys(fresh.features).filter(id => !fresh.features[id]), ['workers', 'delegation', 'competition', 'flagreviews', 'sharingreview', 'releasedrafts', 'runreviews', 'decisionaudit', 'demand', 'playbooks', 'examples', 'assumptions', 'slices', 'product', 'reminders', 'requirements', 'measure', 'replies', 'unblock', 'wipwarn', 'deadlines', 'reviewcap', 'waits', 'securityreview', 'repoguides', 'github', 'sentry', 'proderrors', 'calendar', 'copilot', 'codexapp']);
    for (const api of ['http://example.com', 'https://token@example.com', 'invalid', 'https://example.com/?a=b']) {
      assert.throws(() => saveSettings({ workspaces: { github: { api } } }, file), /HTTPS GitHub API/);
    }
    assert.deepEqual(fresh.profiles, [{ id: 'default', name: 'Default' }]);
    saveSettings({ workspaces: { tracker: { type: 'jira', url: 'https://x' } } }, file);
    saveSettings({ workspaces: { tracker: { board: 4 } } }, file);
    const s = loadSettings(file);
    assert.deepEqual(s.workspaces, { tracker: { type: 'jira', url: 'https://x', board: 4 } });
    saveSettings({ workspaces: { tracker: { board: null } } }, file);
    assert.deepEqual(loadSettings(file).workspaces.tracker, { type: 'jira', url: 'https://x' }, 'null clears a field');
    assert.throws(() => mergeSettings(loadSettings(file), { workspaces: { tracker: 3 } }), /must be an object/);
    assert.throws(() => mergeSettings(loadSettings(file), { features: { nope: false } }), /known feature/);
    assert.throws(() => mergeSettings(loadSettings(file), { features: { jenkins: 'no' } }), /known feature/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('settings: instance fields are validated and shared by all profiles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-settings-'));
  try {
    const file = join(dir, 'settings.json');
    const s = saveSettings({ instance: { projectKey: 'abc', reposRoot: 'C:\\code\\x\\', onboarded: true } }, file);
    assert.deepEqual(s.instance, { projectKey: 'ABC', reposRoot: 'C:\\code\\x', onboarded: true });
    assert.throws(() => saveSettings({ instance: { projectKey: '1X' } }, file), /Project key/);
    assert.throws(() => saveSettings({ instance: { reposRoot: 'relative' } }, file), /absolute path/);
    assert.throws(() => saveSettings({ instance: { nope: 1 } }, file), /not a setting/);
    assert.equal(saveSettings({ newProfile: 'Two' }, file).instance.projectKey, 'ABC');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('settings: profiles switch, copy, rename, delete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-settings-'));
  try {
    const file = join(dir, 'settings.json');
    saveSettings({ workspaces: { jenkins: { url: 'https://j' } } }, file);
    const other = saveSettings({ newProfile: 'Other project' }, file);
    assert.equal(other.profile, 'other-project');
    assert.equal(other.workspaces.jenkins.url, 'https://j', 'a new profile starts as a copy');
    saveSettings({ features: { sprint: false, jenkins: false } }, file);
    assert.equal(loadSettings(file).features.sprint, false);
    const back = saveSettings({ profile: 'default' }, file);
    assert.equal(back.features.sprint, true, 'switches belong to their profile');
    saveSettings({ profile: 'other-project', renameProfile: 'Side job' }, file);
    assert.deepEqual(loadSettings(file).profiles.map(p => p.name), ['Default', 'Side job']);
    assert.equal(saveSettings({ deleteProfile: 'other-project' }, file).profile, 'default');
    assert.throws(() => saveSettings({ deleteProfile: 'default' }, file), /last profile/);
    assert.throws(() => saveSettings({ profile: 'nope' }, file), /No profile/);
    assert.throws(() => saveSettings({ newProfile: ' ' }, file), /needs a name/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('automatic checks: last run, next run and last error in words; errors are escaped', () => {
  const now = Date.now(), MIN = 60_000;
  const poll = o => ({ id: 'x', label: 'Tracker sprint', enabled: true, running: false, failing: false, lastAt: now - 3 * MIN, nextAt: now + 2 * MIN, lastError: null, lastErrorAt: null, ...o });
  const text = html => html.replace(/<t[dh][^>]*>/g, '|').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const row = o => text(pollTable([poll(o)])).split('Last error')[1];
  assert.equal(row(), ' |Tracker sprint|ok|3 min ago|in 2 min|—');
  assert.equal(row({ lastAt: null, nextAt: now - 1 }), ' |Tracker sprint|not run yet|—|now|—');
  assert.equal(row({ running: true }), ' |Tracker sprint|running|3 min ago|—|—');
  assert.equal(row({ enabled: false, nextAt: null, lastAt: null }), ' |Tracker sprint|off|—|—|—');
  const error = { lastError: 'Jira 503\n<b>busy</b>', lastErrorAt: now - 10 * MIN };
  assert.equal(row(error), ' |Tracker sprint|ok|3 min ago|in 2 min|Jira 503 &lt;b&gt;busy&lt;/b&gt; 10 min ago', 'still there after a success');
  assert.match(row({ ...error, failing: true }), /^ \|Tracker sprint\|failing\|/);

  assert.equal(text(pollLine([poll(), poll({ label: 'Git fetch', enabled: false }), poll({ label: 'PRs', running: true })])), 'Tracker sprint 3 min ago (next in 2 min) · PRs running');
  assert.equal(text(pollLine([poll({ ...error, failing: true })])), 'Tracker sprint failing Jira 503 &lt;b&gt;busy&lt;/b&gt; (next in 2 min)');
  assert.equal(text(pollLine([poll(error)])), 'Tracker sprint 3 min ago (next in 2 min)', 'an old error is for the table only');
  assert.equal(pollLine([poll({ enabled: false })]), '');
});

test('sprint events: which pop up, with links to the ticket tab; HQ\'s own writes and noise do not', () => {
  const href = (key, tab) => `#/sprint/t/${key.split('-')[1]}/${tab}`;
  assert.deepEqual(notification({ kind: 'session.waiting', key: 'DEMO-1', text: 'Claude is waiting for you: Fix it' }, href),
    { title: 'DEMO-1 · Claude is waiting for you: Fix it', body: '', href: '#/sprint/t/1/sessions', tone: '' });
  assert.equal(notification({ kind: 'pr.changes', key: 'DEMO-2', text: 'api PR #7: changes requested' }, href).tone, 'error');
  assert.equal(notification({ kind: 'pr.merged', key: 'DEMO-2', text: 'x' }, href).href, '#/sprint/t/2/repos');
  assert.deepEqual(notification({ kind: 'claude.run.done', key: 'DEMO-2', text: 'x' }, href), { title: 'DEMO-2 · x', body: '', href: '#/sprint/t/2/sessions', tone: 'ok' });
  assert.equal(notification({ kind: 'fetch.failed', text: 'Fetched 2/3 repos (failed: api)' }, href).href, '#/sprint/sync');
  for (const kind of ['hq.ticket.status', 'ci.running', 'ci.passed', 'pr.opened', 'nonsense']) assert.equal(notification({ kind, text: 'x' }, href), null, kind);
  assert.ok(NOTIFY_KINDS.includes('session.approval') && !NOTIFY_KINDS.includes('hq.ticket.status'));
});

test('sprint events: one summary for what happened while you were away', () => {
  assert.equal(awaySummary([]), null);
  assert.equal(awaySummary([{ kind: 'hq.settings', text: 'Saved settings' }]), null);
  const evs = ['a', 'b', 'c', 'd'].map(t => ({ kind: 'pr.approved', key: 'DEMO-1', text: t }));
  const s = awaySummary([...evs, { kind: 'ci.failed', text: 'CI failed on api' }]);
  assert.equal(s.title, '5 things happened while you were away');
  assert.equal(s.body, 'DEMO-1: a · DEMO-1: b · DEMO-1: c · +2 more on Today');
  assert.equal(s.tone, 'error');
});

test('All sessions keeps its own filters apart from search and attention links across refreshes', () => {
  const saved = historyFilter([]);
  const previous = { ...saved };
  saved.agent = 'codex';
  try {
    for (const [id, q] of [['history', 'history'], ['view', 'view'], ['needs', 'needs'], ['a%2Fb', 'a/b'], ['100%', '100%']]) {
      const params = [id];
      const filter = historyFilter(params);
      assert.deepEqual(filter, { agent: 'all', state: 'all', scope: 'all', q, hideDone: false });
      filter.q = 'edited';
      assert.equal(historyFilter(params).q, 'edited');
    }
    assert.deepEqual(historyFilter(['view', 'needs']), { agent: 'all', state: 'needs', scope: 'all', q: '', hideDone: false });
    assert.equal(historyFilter([]).agent, 'codex');
  } finally {
    Object.assign(saved, previous);
  }
});

test('Live shows waiting, approval and working sessions on open tickets even when inactive sessions used tokens today', () => {
  const tok = n => ({ input: 0, output: n, cacheWrite: 0, cacheRead: 0 });
  const k = (key, onBoard = true, done = false) => ({ key, onBoard, done });
  const s = (id, state, lastAt, keys, usage = {}) => ({ id, state, lastAt, keys, usage });
  const tickets = [{ key: 'DEMO-1', title: 'one' }, { key: 'DEMO-2', title: 'two' }, { key: 'DEMO-3', title: 'done' }];
  const { cards, others } = agentCards([
    s('idle-today', 'idle', '2026-12-13T08:00', [k('DEMO-1')], { '2026-12-13': tok(5), '2026-12-12': tok(100) }),
    s('idle-old', 'idle', '2026-12-13T09:00', [k('DEMO-1')], { '2026-12-12': tok(100) }),
    s('closed', 'closed', '2026-12-13T06:00', [k('DEMO-1')], { '2026-12-13': tok(5) }),
    s('working', 'working', '2026-12-13T07:00', [k('DEMO-2')], { '2026-12-13': tok(5) }),
    s('approval', 'approval', '2026-12-13T06:00', [k('DEMO-1')]),
    s('wait-new', 'waiting', '2026-12-13T10:00', [k('DEMO-3', true, true), k('DEMO-2'), k('DEMO-1')]),
    s('wait-old', 'waiting', '2026-12-13T05:00', [k('DEMO-1')]),
    s('done-only', 'waiting', '2026-12-13T05:00', [k('DEMO-3', true, true)]),
    s('off-board', 'approval', '2026-12-13T05:00', [k('DEMO-9', false)]),
    s('no-key', 'working', '2026-12-13T05:00', []),
  ], tickets, '2026-12-13');
  assert.deepEqual(cards.map(c => c.s.id), ['wait-old', 'wait-new', 'approval', 'working']);
  assert.deepEqual([cards[1].key, cards[1].t.title, cards[1].other], ['DEMO-2', 'two', ['DEMO-1']]);
  assert.equal(cards[3].today.total, 5);
  assert.equal(others, 2);
});

test('board: a done ticket\'s last session never shows "waiting" in the sessions cell; launch states still show', () => {
  assert.equal(boardChipState({ active: 0, state: 'waiting' }), 'idle');
  assert.equal(boardChipState({ active: 0, state: 'approval' }), 'idle');
  assert.equal(boardChipState({ active: 0, state: 'closed' }), 'closed');
  assert.equal(boardChipState({ active: 1, state: 'opening' }), 'opening');
  assert.equal(boardChipState({ active: 1, state: 'waiting' }), 'working');
  assert.equal(boardChipState({ active: 0 }), 'idle');
});

test('agents: tokens and estimated cost today, from the per-day usage with usd', () => {
  const { cards } = agentCards([{ id: 'a', state: 'working', lastAt: '2026-12-13T08:00', keys: [{ key: 'DEMO-1', onBoard: true, done: false }], usage: {
    '2026-12-13': { input: 1000, output: 181000, cacheWrite: 0, cacheRead: 0, usd: 1.2 },
    '2026-12-12': { input: 0, output: 5000, cacheWrite: 0, cacheRead: 0, usd: 9 },
  } }], [{ key: 'DEMO-1', title: 'one' }], '2026-12-13');
  assert.equal(cards[0].today.usd, 1.2);
  assert.match(todayChip(cards[0].today), /182k tokens · ≈ \$1\.20 today/);
  assert.equal(todayChip({ total: 0, usd: 0 }), '');
});

test('Markdown from plans, sessions and reviews cannot run scripts: raw HTML is text, only harmless links stay links', async () => {
  globalThis.marked = await import('marked');
  try {
    assert.equal(inlineMd('Which? <img src=x onerror="alert(1)">'), 'Which? &lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    assert.doesNotMatch(md('<script>alert(1)</script>\n\n<div onclick="alert(1)">x</div>'), /<(script|div)/);
    assert.doesNotMatch(md('<!-- a --><<!-- b -->img src=x onerror=alert(1)>'), /<img/);
    for (const href of ['javascript:alert(1)', 'JaVaScript&#58;alert(1)', 'javascript&colon;alert(1)', 'java&Tab;script:alert(1)', 'data:text/html,x', 'vbscript:x'])
      assert.equal(inlineMd(`[**go**](${href})`), '<strong>go</strong>', href);
    assert.doesNotMatch(md('<javascript:alert(1)>'), /href/);
    assert.doesNotMatch(md('[go][1]\n\n[1]: javascript:alert(1)'), /href/);

    assert.equal(inlineMd('a<br>b<br/>c'), 'a<br>b<br>c');
    assert.equal(md('<!-- the last two steps of every plan: -->').trim(), '');
    assert.equal(inlineMd('List<String>'), 'List&lt;String&gt;');
    assert.match(md('- [ ] step'), /<input disabled="" type="checkbox">/);
    for (const href of ['https://example.com/a?b=1&c=2', 'mailto:dev@example.com', '#/sprint/t/4118', 'DEMO-4118-release.md'])
      assert.match(md(`[go](${href})`), /<a href="[^"]+">go<\/a>/, href);
  } finally { delete globalThis.marked; }
});

test('a filter from a link applies to that visit only, and survives soft refreshes of it', () => {
  const filter = { q: '', state: 'needs', other: 'kept' };
  const fromLink = q => ({ q, state: 'all' });
  linkedFilter(['demo%20id'], filter, fromLink);
  assert.deepEqual(filter, { q: 'demo id', state: 'all', other: 'kept' });
  const visit = ['abc'];
  linkedFilter(visit, filter, fromLink);
  filter.q = 'typed';
  filter.other = 'changed';
  linkedFilter(visit, filter, fromLink);
  assert.equal(filter.q, 'typed');
  linkedFilter([], filter, fromLink);
  assert.deepEqual(filter, { q: '', state: 'needs', other: 'changed' });
});

test('sprint menu: tickets in progress first, then PR, blocked, planned; done kept apart; status as a dot with its words', () => {
  const { open, done } = menuTickets([
    { key: 'DEMO-4109', title: 'Order stuck at payment', status: 'Done' },
    { key: 'DEMO-4123', title: 'Edit holidays', status: 'planned' },
    { key: 'DEMO-4200', title: 'Parked idea', status: 'parked' },
    { key: 'DEMO-4094', title: 'Event consumer', status: 'PR — waiting for review' },
    { key: 'DEMO-4150', title: 'Flaky import', status: 'blocked' },
    { key: 'DEMO-4033', title: 'Export customer data', status: 'in progress' },
  ]);
  assert.deepEqual(open.map(i => [i.label, i.dot, i.hint]), [
    ['4033 Export customer data', 'progress', 'in progress'],
    ['4094 Event consumer', 'info', 'PR'],
    ['4150 Flaky import', 'danger', 'blocked'],
    ['4123 Edit holidays', '', 'planned'],
    ['4200 Parked idea', '', 'parked'],
  ]);
  assert.deepEqual(done.map(i => [i.href, i.dot]), [['#/sprint/t/4109', 'ok']]);
});

test('Review findings are grouped by file, the file with the worst finding first', () => {
  const [a, b, c, d] = [{ file: 'A.java' }, { file: null }, { file: 'B.java' }, { file: 'A.java', line: 9 }];
  assert.deepEqual(byFile([a, b, c, d]), [['A.java', [a, d]], ['', [b]], ['B.java', [c]]]);
});

test('Repositories that are not cloned here fold away, unless a ticket, a filter or Show all needs them', () => {
  const row = (name, more) => ({ name, path: `C:/code/${name}`, tickets: [], worktrees: [], ...more });
  const rows = [row('orders', { tickets: ['DEMO-1'] }), row('gone', { error: 'path not found' }), row('needed', { error: 'path not found', tickets: ['DEMO-2'] }), row('broken', { error: 'not a git repo' }), row('idle')];
  const names = (...args) => { const { shown, missing } = repoRows(rows, ...args); return [shown.map(r => r.name), missing.map(r => r.name)]; };
  assert.deepEqual(names('', false), [['orders', 'needed', 'broken'], ['gone']]);
  assert.deepEqual(names('GONE', false), [['gone'], []]);
  assert.deepEqual(names('', true), [rows.map(r => r.name), []]);
});

test('Sync says in one line what needs a look, or that everything works', () => {
  const at = Date.now() - 120_000;
  const s = { polls: [{ label: 'Builds', enabled: true, lastAt: new Date(at).toISOString() }, { label: 'Tracker', enabled: false, failing: true }],
    fetch: { failed: [] }, scan: { at: at - 60_000 }, bitbucket: { configured: true, lastAt: 1 }, jenkins: { configured: false, lastErrorAt: 5 },
    live: { watchers: { plans: { active: true }, sessions: [{ active: true }, { active: true }] } } };
  assert.deepEqual(syncState(s), { bad: [], text: 'All working, last checked 2m ago' });
  s.live.watchers.sessions[0].active = false;
  assert.deepEqual(syncState(s).bad, ['live updates'], 'one transcript folder is enough');
  s.live.watchers.sessions[0].active = true;
  s.polls[0].failing = true;
  assert.equal(syncState(s).text, '1 needs a look: Builds');
  Object.assign(s.bitbucket, { lastErrorAt: 2, name: 'GitHub' });
  s.fetch.failed = [{ repo: 'orders' }];
  s.live.watchers.plans.active = false;
  assert.deepEqual(syncState(s).bad, ['Builds', 'git fetch of orders', 'GitHub', 'live updates']);
});

test('The settings overview calls a service connected only after a check got an answer', () => {
  const s = {
    features: { sprint: true, tracker: true, bitbucket: true, jenkins: true, wiki: true, claude: true, codex: false, gitfetch: true }, instance: { projectKey: 'DEMO', baseBranch: 'develop' },
    trackers: [{ id: 'jira', label: 'Jira', secret: { name: 'TRACKER_TOKEN' } }], secrets: { TRACKER_TOKEN: 'file', BITBUCKET_TOKEN: 'file', JENKINS_TOKEN: 'environment' }, workspaces: { gitfetch: { minutes: 30 } },
  };
  const polls = [{ id: 'tracker', enabled: true, lastAt: '2026-12-14T09:00:00Z' }, { id: 'prs', enabled: true, lastAt: null }, { id: 'builds', enabled: true, lastAt: '2026-12-14T09:00:00Z', failing: true }];
  const status = sectionStatus(s, polls, true);
  assert.deepEqual(status.services, [['Jira · connected', 'green'], ['Bitbucket · token saved'], ['Wiki · token missing', 'amber']]);
  assert.deepEqual(status.builds, [['Jenkins · failing', 'red']]);
  assert.deepEqual(status.project, [['Scrum'], ['DEMO'], ['develop']]);
  assert.deepEqual(status.agents, [['Claude Code']]);
  assert.deepEqual(status.automation, [['Git fetch every 30 min'], ['1 check failing', 'red']]);
  assert.deepEqual(sectionStatus(s, [{ id: 'git', enabled: false }]).automation, [['Git fetch off']], 'the server may have it off');
  assert.deepEqual(status.notifications, [['On in this browser', 'green']]);
  assert.deepEqual(sectionStatus({ ...s, features: { ...s.features, tracker: false, bitbucket: false, wiki: false, jenkins: false } }).services, [['Nothing turned on']]);
});

test('Ctrl+K lists tickets opened lately first, and once only when something is typed', () => {
  const items = [{ kind: 'Sprint', label: 'Sprint · 4033 Export' }, { kind: 'Notes', label: 'Notes' }, { kind: 'Recent', label: 'DEMO-4033 · Export', recent: true }];
  assert.deepEqual(pick(items, ' ').map(i => i.label), ['DEMO-4033 · Export', 'Sprint · 4033 Export', 'Notes']);
  assert.deepEqual(pick(items, 'export').map(i => i.label), ['Sprint · 4033 Export']);
});

test('the breadcrumb links every parent page and marks the current one', () => {
  const html = crumbs([{ label: 'Sprint', href: '#/sprint' }, { label: 'DEMO-1', href: '#/sprint/t/1/next' }], '<Changes>');
  assert.deepEqual([...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)</g)].map(m => m.slice(1)), [['#/sprint', 'Sprint'], ['#/sprint/t/1/next', 'DEMO-1']]);
  assert.match(html, /<span class="title" aria-current="page"[^>]*>&lt;Changes&gt;<\/span>$/);
});

test('detail breadcrumbs retain the list across tabs and restore the history entry on back', () => {
  const list = { label: 'Waiting on me', href: '#/today/waiting' };
  const detailId = 'sprint/t/42';
  const parent = detailParent({ ws: 'today', list }, 'sprint', detailId);
  assert.deepEqual(parent, list);
  assert.deepEqual(detailParent({ detailId, parent }, 'sprint', detailId), list);
  assert.equal(detailParent({ detailId, parent }, 'sprint', 'sprint/t/43'), null);
  assert.equal(detailParent(null, 'sprint', detailId), null);
  assert.deepEqual(detailParent(null, 'sprint', detailId, list), list);
  assert.equal(detailParent({ ws: 'today', list }, 'sprint', detailId, null), null);
  assert.equal(detailParent({ ws: 'today', list }, 'product', 'product/idea/1'), null);
});

test('a copyable breadcrumb is an accessible button with escaped ID text', () => {
  const html = crumbs([], 'repo <a> #42', true);
  assert.match(html, /<button .*aria-current="page".*aria-label="Copy repo &lt;a&gt; #42">repo &lt;a&gt; #42<\/button>/);
});
