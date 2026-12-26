import { esc, icon, card, field, toast, chip, button, api, pollTable } from '../ui/kit.js';
import { notifyOn as isNotifyOn, setNotify } from './notify.js';
import { agentIds, agentsOn, choices, codeHostChoice, codeHostIds, codeHostPatch, workspaceFeatures, FEATURES, isOn, valueAt, parseField, showField } from './features.js';
import { modeOf } from './workspaces.js';

const SOURCE = { file: ['Saved, encrypted', 'green'], environment: ['In the Windows environment', 'amber'], null: ['Not set', ''] };

export const INSTANCE = [
  { key: 'name', label: 'Your name', placeholder: 'shown as initials in the top bar' },
  { key: 'method', label: 'How you work', options: [['scrum', 'Scrum: one folder per sprint'], ['kanban', 'Kanban: one continuous board']], help: 'Kanban keeps every ticket on board/README.md; saving creates it.' },
  { key: 'keepDoneDays', label: 'Kanban: keep done tickets for (days)', placeholder: '14', help: 'Older done tickets are hidden from the board and offered for the monthly archive. 0 keeps them all.' },
  { key: 'wipLimit', label: 'Work in progress limit', placeholder: '3', help: 'The Kanban board warns when more of your tickets than this are in progress or in review; with blocked-by links on, no next ticket is suggested at the limit. 0 turns it off.' },
  { key: 'reviewLimit', label: 'Review limit', placeholder: '0', help: 'With the work in progress warning on, the start dialog also warns when this many of your tickets are in review. 0 turns it off.' },
  { key: 'reviewSlots', label: 'Review slots per team', placeholder: '@acme/data: Mon 1, Fri 2; @acme/web: Tue 3', help: 'With reviewer capacity on: how many reviews each CODEOWNERS team can take on each working day. A team not named here has none.' },
  { key: 'projectKey', label: 'Project key', placeholder: 'PROJ', help: 'The prefix of your tickets (PROJ-123). Plans, branches and sessions are matched by it.' },
  { key: 'baseBranch', label: 'Base branch', placeholder: 'develop' },
  { key: 'featurePrefix', label: 'Feature branch prefix', placeholder: 'feature/' },
  { key: 'bugPrefix', label: 'Bug branch prefix', placeholder: 'bugfix/' },
  { key: 'reposRoot', label: 'Repos folder', placeholder: 'C:\\code\\my-project', help: 'The one folder every repo of the project is cloned into.' },
  { key: 'worktreesRoot', label: 'Worktrees folder', placeholder: 'empty: <repos folder>\\_worktrees' },
  { key: 'gitWorkspace', label: 'Bitbucket workspace / GitHub owner', placeholder: 'e.g. my-company', help: 'Pull requests are listed for repos in this workspace (Bitbucket) or of this user or organization (GitHub) only; the clone hint in CLAUDE.md uses it.' },
];

const JOB_FIELDS = [
  ['ci', 'CI job', 'job/my-repo/job/main-pipeline'], ['artifact', 'Artifact job', 'job/my-repo/job/release'], ['artifactParams', 'Artifact parameters', 'BRANCH={branch}, BUMP=patch'],
  ['deploy', 'Deploy job', 'job/my-repo/job/deploy'], ['deployParams', 'Deploy parameters', 'ENV=test'],
];
const byId = new Map(FEATURES.map(f => [f.id, f]));

const optionsOf = (s, x) => [...x.options, ...(s[x.more] ?? []).filter(o => !x.options.some(([v]) => v === o.id)).map(o => [o.id, o.label])];

function fieldHtml(s, f) {
  return f.fields?.map(x => field(x.label, x.type === 'select' ? `<select data-path="${esc(x.path)}" data-type="select">${optionsOf(s, x).map(([v, l]) =>
    `<option value="${esc(v)}" ${(valueAt(s.workspaces, x.path) ?? x.options[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : `<input data-path="${esc(x.path)}" data-type="${x.type}" value="${esc(showField(x.type, valueAt(s.workspaces, x.path)))}"
    placeholder="${esc(x.placeholder ?? '')}" ${x.type === 'number' ? 'inputmode="numeric"' : ''} autocomplete="off">${x.help ? `<span class="s-help">${esc(x.help)}</span>` : ''}`)).join('') ?? '';
}

function secretHtml(s, f) {
  if (!f.secret) return '';
  const [label, tone] = f.id === 'tracker' && s.workspaces.tracker?.needsToken ? ['Save a new token for this tracker', 'amber'] : SOURCE[s.secrets?.[f.secret.name] ?? null];
  return `<div class="s-secret">${field(f.secret.label, `<span class="s-row"><input type="password" data-secret="${esc(f.secret.name)}" placeholder="Paste a new token to replace it" autocomplete="new-password">
    ${button('Save token', { act: 'secret', size: 'sm' })}${button('Test', { act: 'test', size: 'sm' })}</span>`)}
    <div class="s-row">${chip(label, tone)}<span class="s-test k-meta" data-test-result></span></div>${f.secret.help ? `<span class="s-help">${esc(f.secret.help)}</span>` : ''}</div>`;
}

export function codeHostHtml(s) {
  const id = codeHostChoice(s);
  const provider = byId.get(id);
  const options = codeHostIds.map(key => [key, byId.get(key).label]);
  const fields = [{ path: 'codehost.type', type: 'select', label: 'Provider', options }, ...provider.fields];
  const workspaces = { ...s.workspaces, codehost: { type: id } };
  return featureHtml({ ...s, workspaces }, { ...provider, label: 'Code host', text: 'Pull requests, reviews and build results.', fields });
}

function featureHtml(s, f) {
  if (f.id === 'tracker') {
    const provider = s.trackers.find(t => t.id === s.workspaces.tracker?.type) ?? s.trackers[0];
    const options = s.trackers.map(t => [t.id, t.label]);
    f = { ...f, text: provider.text ?? f.text, secret: provider.secret,
      fields: [{ path: 'tracker.type', type: 'select', label: 'Tracker', options }, ...provider.fields] };
  }
  const needs = [f.needs ?? []].flat(), parentOff = needs.length > 0 && !needs.some(id => isOn(s, id));
  const on = isOn(s, f.id);
  return `<div class="s-feat" data-feature="${f.id}">
    <label class="s-head"><input type="checkbox" data-switch ${s.features[f.id] ? 'checked' : ''} ${parentOff ? 'disabled' : ''}>
      <span><strong>${esc(f.label)}</strong><span class="k-meta">${esc(f.text)}${parentOff ? ` Needs ${esc(needs.map(id => byId.get(id).label).join(' or '))}.` : ''}</span></span></label>
    ${(f.fields || f.secret) && on ? `<div class="s-fields">${fieldHtml(s, f)}${secretHtml(s, f)}</div>` : ''}</div>`;
}

function workspaceCard(s) {
  const options = choices.map(([id, label]) => `<option value="${id}" ${modeOf(s) === id ? 'selected' : ''}>${esc(label)}</option>`);
  return card({ title: 'Workspace', meta: 'Choose which workspaces are enabled for this profile. Notes and service settings stay unchanged.',
    body: field('Show', '<select id="set-mode">' + options.join('') + '</select>') });
}

function profileCard(s) {
  return card({ title: 'Profile', meta: 'Switches and fields belong to the profile; tokens are shared by all profiles.', body: `<div class="s-row s-wrap">
    <select id="set-profile" aria-label="Profile">${s.profiles.map(p => `<option value="${esc(p.id)}" ${p.id === s.profile ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    ${button('New profile', { act: 'new-profile', size: 'sm' })}${button('Rename', { act: 'rename-profile', size: 'sm' })}
    ${button('Delete', { act: 'delete-profile', size: 'sm', tone: 'danger', attrs: s.profiles.length < 2 ? 'disabled' : '' })}</div>` });
}

const hasImport = s => Object.values(s.secrets ?? {}).includes('environment');
const importCard = s => hasImport(s) ? card({ title: 'Tokens still in the Windows environment', body: `<p class="k-meta" style="margin:0 0 10px">
  HQ still reads some tokens from your Windows user environment, stored there as plain text. Move them into the DPAPI-encrypted token file
  (workspace\\.config\\secrets.bin). The Bitbucket / Jenkins user and URL move into this profile's fields.</p>${button('Move into the encrypted file', { act: 'import', tone: 'primary', size: 'sm' })}` }) : '';

function instanceFields(s, fields) {
  const i = s.instance ?? {};
  return `<div class="s-fields s-instance">${fields.map(x => field(x.label, `${x.options
      ? `<select data-instance="${x.key}">${x.options.map(([v, l]) => `<option value="${v}" ${(i[x.key] ?? x.options[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
      : `<input data-instance="${x.key}" value="${esc(i[x.key] ?? '')}" placeholder="${esc(x.placeholder ?? '')}" autocomplete="off">`}${x.help ? `<span class="s-help">${esc(x.help)}</span>` : ''}`)).join('')}</div>`;
}

function instanceCard(s) {
  return card({
    title: 'This instance',
    meta: `Workspace: ${esc(s.workspace ?? '')}`,
    action: button('Run setup again', { href: '#/setup', size: 'sm' }),
    body: instanceFields(s, INSTANCE.filter(x => x.key === 'name')),
  });
}

function projectCards(s) {
  const board = ['method', 'keepDoneDays', 'wipLimit', 'reviewLimit', 'reviewSlots', 'projectKey'];
  const boardFields = INSTANCE.filter(x => board.includes(x.key));
  const repoFields = INSTANCE.filter(x => x.key !== 'name' && !board.includes(x.key));
  return card({ title: 'Board', body: instanceFields(s, boardFields) }) +
    card({ title: 'Repositories and branches', body: instanceFields(s, repoFields) }) + card({ title: 'Plans', body: features(s, 'exclusions', 'boundary', 'decisionaudit', 'repodefaults', 'playbooks', 'posttask') });
}

const usesActions = s => s.workspaces.ci?.type === 'actions';
const buildsOn = s => isOn(s, usesActions(s) ? 'github' : 'jenkins');

function buildsCard(s) {
  const provider = fieldHtml(s, { fields: [{ path: 'ci.type', type: 'select', label: 'CI provider',
    options: [['jenkins', 'Jenkins'], ['actions', 'GitHub Actions']] }] });
  const connected = isOn(s, 'github') && s.secrets?.GITHUB_HOST_TOKEN;
  return card({ body: provider + (usesActions(s) ? `<p class="k-meta">
    ${connected ? 'Using the GitHub token' : 'Enable GitHub and save a token'} in <a href="#/settings/services">Settings → Services</a>.
    Grant Actions read access for runs and failed steps. Starting a workflow also requires Actions write access.</p>`
    : features(s, 'jenkins')) });
}

function actionsCard(s, repos) {
  const title = 'GitHub Actions workflows';
  if (!repos?.length) return card({ title, body: repos ? 'No local repositories found.' : 'Loading repositories…' });
  const rows = repos.map(({ folder, workflows = [] }, i) => {
    const j = s.workspaces.actions?.repos?.[folder] ?? {};
    const input = (key, label, placeholder, file = true) => `<input data-job="${key}" aria-label="${label} for ${esc(folder)}"
      ${file ? `list="workflows-${i}"` : ''} value="${esc(j[key] ?? '')}" placeholder="${esc(placeholder)}" autocomplete="off">`;
    const dispatch = kind => input(kind, kind + ' workflow', kind + '.yml') +
      input(kind + 'Params', kind + ' inputs', '{"target":"test"}', false);
    return `<tr data-repo="${esc(folder)}"><td><b>${esc(folder)}</b><datalist id="workflows-${i}">
      ${workflows.map(file => `<option value="${esc(file)}"></option>`).join('')}</datalist></td>
      <td>${input('ci', 'CI workflow', 'All workflows')}</td><td>${dispatch('artifact')}</td><td>${dispatch('deploy')}</td></tr>`;
  });
  return card({ title, flush: true, meta: 'HQ reads the GitHub origin and checks all workflows on the branch head. To narrow CI, choose a local workflow or type its filename. Optional artifact and deploy workflows must support workflow_dispatch on the base branch. Inputs are plain JSON. Use {branch} for the base branch and keep secrets in GitHub.',
    body: `<div class="k-table-box"><table class="k-table s-jobs"><thead><tr><th>Repo</th><th>CI</th><th>Artifact · inputs</th><th>Deploy · inputs</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>` });
}

function jobsCard(s, repos) {
  if (usesActions(s)) return buildsOn(s) ? actionsCard(s, repos) : '';
  if (!isOn(s, 'jenkins')) return '';
  const jobs = s.workspaces.jenkins?.repos ?? {};
  if (!repos) return card({ title: 'Jenkins jobs per repo', body: '<p class="k-meta">Loading repos…</p>' });
  if (!repos.length) return card({ title: 'Jenkins jobs per repo', body: '<p class="k-meta">No repos found in the repos folder yet.</p>' });
  const row = r => {
    const j = jobs[r.folder] ?? {};
    const input = ([k, label, ph]) => `<input data-job="${k}" aria-label="${esc(label)} of ${esc(r.folder)}" value="${esc(j[k] ?? '')}" placeholder="${esc(ph)}" ${k.startsWith('artifact') && j.ciBuildsArtifact ? 'disabled' : ''} autocomplete="off">`;
    return `<tr data-repo="${esc(r.folder)}"><td><b>${esc(r.folder)}</b></td>
      <td>${input(JOB_FIELDS[0])}<label class="s-row k-meta"><input type="checkbox" data-job="multibranch" ${j.multibranch === false ? '' : 'checked'}> one job per branch</label>
        <label class="s-row k-meta"><input type="checkbox" data-job="ciBuildsArtifact" ${j.ciBuildsArtifact ? 'checked' : ''}> CI also builds the artifact</label></td>
      <td>${input(JOB_FIELDS[1])}${input(JOB_FIELDS[2])}</td><td>${input(JOB_FIELDS[3])}${input(JOB_FIELDS[4])}${input(['environment', 'Dedicated deploy environment', 'Dedicated environment, e.g. test'])}
        ${input(['otherDeploys', 'Other dedicated deploy jobs (read only)', 'dev=job/dev;prod=job/prod'])}
        ${input(['releaseOwner', 'Service owner', 'Service owner'])}${input(['smoke', 'Smoke job', 'job/my-repo/job/smoke'])}${input(['smokeParams', 'Smoke parameters', 'ENV=test'])}</td></tr>`;
  };
  return card({ title: 'Jenkins jobs per repo', flush: true,
    meta: 'Job URLs, full or relative to the Jenkins URL. CI = tests on every branch (a multibranch pipeline: one job per branch). Parameters: NAME=value, {branch} becomes the base branch.',
    body: `<div class="k-table-box"><table class="k-table s-jobs"><thead><tr><th>Repo</th><th>CI</th><th>Artifact</th><th>Deploy</th></tr></thead>
      <tbody>${repos.map(row).join('')}</tbody></table></div>` });
}

function hooksCard(s, h) {
  if (!isOn(s, 'claude') || !h?.settings) return '';
  const seen = h.lastAt ? `Last event ${new Date(h.lastAt).toLocaleTimeString()}, ${h.live} session${h.live === 1 ? '' : 's'} with hooks since HQ started.` : 'No hook event since HQ started.';
  return card({ title: 'Live session state for Claude Code',
    meta: 'Claude Code hooks tell HQ at once when a session starts a turn, stops or shows a permission prompt. Without them the state comes from the transcripts, and a tool call quiet for 2 minutes shows as "approval?".',
    action: button(h.installed ? 'Write again' : 'Turn on', { act: 'hooks-install', size: 'sm', tone: h.installed ? '' : 'primary' }),
    body: `<div class="s-row s-wrap">${chip(h.installed ? 'On for sessions HQ starts' : 'Off', h.installed ? 'green' : '')}<span class="k-meta">${esc(seen)}</span></div>
      <p class="k-meta">Sessions HQ starts get these hooks automatically. For sessions you start yourself, add them to <code>~/.claude/settings.json</code>.</p>
      <div class="s-row">${button('Copy', { act: 'hooks-copy', size: 'sm' })}</div><pre class="mono">${esc(JSON.stringify(h.settings, null, 2))}</pre>` });
}

function presetsCard(s, data) {
  if (!agentsOn(s)) return '';
  const title = 'Task presets';
  if (!data) return card({ title, body: '<p class="k-meta">Loading presets…</p>' });
  const state = p => (!p.builtin ? chip('custom', 'blue') : p.edited ? chip('edited', 'amber') : chip('built-in'));
  const row = p => `<tr data-preset="${esc(p.id)}"><td><b>${esc(p.label)}</b><div class="k-meta">${esc(p.when)}</div></td><td>${state(p)}</td>
    <td class="s-row">${button('Edit', { act: 'preset-edit', size: 'sm' })}${p.edited || !p.builtin ? button(p.builtin ? 'Reset to built-in' : 'Delete', { act: 'preset-reset', size: 'sm' }) : ''}</td></tr>`;
  return card({ title, flush: true,
    meta: `The tasks of <b>Start session</b>. An edit is saved as <code>${esc(data.dir)}\\&lt;id&gt;.md</code>; any other &lt;id&gt;.md there is offered as an extra task.`,
    body: `<div class="k-table-box"><table class="k-table"><thead><tr><th>Task</th><th>Text</th><th></th></tr></thead>
      <tbody>${data.presets.map(row).join('')}</tbody></table></div>` });
}

function agentStatus(status, id) {
  const a = status?.agents.find(agent => agent.id === id);
  return `<div class="s-row"><span class="k-meta" title="${esc(a?.cli ?? '')}">${esc(a?.message ?? 'Checking CLI…')}</span>
          ${a?.login ? button('Sign in to Codex', { act: 'agent-login', size: 'sm' }) : ''}</div>`;
}

function codexHooks(s, status) {
  return isOn(s, 'codex') && status?.codexHooks ? `<details><summary>Codex hooks for exact resume and live activity</summary>
        <p class="k-meta">Merge these hooks into <code>~/.codex/hooks.json</code> and review them in Codex before starting a session. HQ records the session ID and turn times. Without hooks, HQ reads them from the Codex session files, a little later.</p>
        <pre class="mono">${esc(JSON.stringify(status.codexHooks, null, 2))}</pre></details>` : '';
}

export function agentsCard(s, status) {
  const agents = agentIds.map(id => byId.get(id));
  const enabled = agents.filter(f => isOn(s, f.id));
  return card({ title: 'Agent sessions', meta: 'Choose a default for new tickets. Returning tickets remember the last agent you started.',
    body: `${enabled.length > 1 ? field('Default agent', `<select data-path="agents.default" data-type="select">
      ${enabled.map(f => `<option value="${f.id}" ${s.workspaces.agents?.default === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>`) : ''}
      ${agents.map(f => {
        return featureHtml(s, f) + (isOn(s, f.id) ? `<div id="status-${f.id}">${agentStatus(status, f.id)}</div>` : '');
      }).join('')}
      <div class="s-row">${button('Check again', { act: 'check-agents', size: 'sm' })}
        <a href="https://developers.openai.com/codex/cli/" target="_blank" rel="noopener">Codex setup</a></div>
      <div id="codex-hooks">${codexHooks(s, status)}</div>
      <p class="k-meta">Every dialog that starts an agent lets you choose one of the agents that are on.</p>` });
}

function projectsCard(data) {
  if (!data) return card({ body: '<p class="k-meta">Loading projects…</p>' });
  const row = p => `<div class="k-list-row"><div class="k-grow"><div class="k-title">${esc(p.name)}</div><div class="k-meta">${esc(p.dir)}</div></div>
    ${p.current ? chip('This project') : button('Open', { href: p.url, size: 'sm' })}
    ${data.isMain && !p.main ? button('Remove', { act: 'project-remove', size: 'sm', attrs: `data-port="${p.port}" aria-label="Remove ${esc(p.name)}"` }) : ''}</div>`;
  return card({ title: 'Projects', flush: true,
    meta: 'Each has its own folder, settings, tokens and board. Today shows what waits in all of them.',
    action: data.isMain ? button('Add project', { act: 'project-add', size: 'sm', tone: 'primary' }) : button('Add or remove in the first project', { href: `${data.mainUrl}#/settings/projects`, size: 'sm' }),
    body: data.projects.map(row).join('') });
}

const themeCard = () => card({ title: 'Appearance', body: `<label class="k-field">Theme, for this browser<select id="set-theme" style="max-width: 240px">
  ${[['dark', 'Dark'], ['light', 'Light']].map(([v, l]) => `<option value="${v}" ${globalThis.document?.documentElement.dataset.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` });
const features = (s, ...ids) => ids.map(id => featureHtml(s, byId.get(id))).join('');
const profile = s => s.profiles.find(p => p.id === s.profile)?.name ?? '';
const sections = [
  { id: 'general', title: 'General', text: 'Profile, name, workspace mode, theme, Notes and Vault',
    render: s => profileCard(s) + workspaceCard(s) + instanceCard(s) + themeCard() + card({ title: 'Shared tools', body: features(s, 'notes', 'vault', 'sharingreview', 'demand', 'examples', 'assumptions', 'slices') }) + card({ title: 'Sprint', body: features(s, 'clarify', 'measure', 'replies', 'unblock', 'wipwarn', 'deadlines', 'reviewcap', 'waits') }) },
  { id: 'projects', title: 'Projects', text: 'Add, open or remove the projects shown together on Today',
    render: (s, data) => `<div id="set-projects">${projectsCard(data.projects)}</div>` },
  { id: 'project', title: 'Project', text: 'Scrum or Kanban, project key, branches and repository folders',
    render: projectCards },
  { id: 'services', title: 'Services', text: 'Issue tracker, wiki, code host and access tokens',
    render: s => importCard(s) + card({ title: 'Connections', meta: 'Turn off a service to stop requests and polling.',
      body: features(s, 'tracker', 'wiki', 'sentry', 'calendar') + codeHostHtml(s) }) },
  { id: 'builds', title: 'Builds', text: 'Jenkins jobs or GitHub Actions workflows',
    render: (s, data) => buildsCard(s) + `<div id="set-jobs">${jobsCard(s, data.repos)}</div>` },
  { id: 'agents', title: 'Agents', text: 'Claude Code, Codex, Copilot, background runs, budgets and live session hooks',
    render: (s, data) => agentsCard(s, data.status) + card({ body: features(s, 'runs', 'runreviews', 'competition', 'delegation', 'workers', 'pipeline', 'mcp', 'findings', 'reminders') }) + `<div id="set-hooks">${hooksCard(s, data.hooks)}</div>` },
  { id: 'presets', title: 'Task presets', text: 'Edit, reset or remove prompts for new sessions',
    render: (s, data) => agentsOn(s) ? presetsCard(s, data.presets) : card({ body: 'Enable an agent in <a href="#/settings/agents">Agents</a> to edit task presets.' }) },
  { id: 'automation', title: 'Automation', text: 'Automatic Git fetch, background checks and startup apps',
    render: (s, data) => card({ body: features(s, 'gitfetch', 'testwarnings', 'taskhistory', 'diffnotes', 'flagreviews', 'releasedrafts') }) +
      card({ title: 'Automatic checks', meta: 'After a failure, checks slow down for up to an hour. Saving a setting or token resets the delay.',
        flush: true, body: `<div id="set-polls">${pollTable(data.polls)}</div>` }) +
      card({ title: 'At startup', meta: 'Choose what the Sprint HQ shortcut opens alongside the app.', body: features(s, 'claudeapp', 'codexapp', 'trackertab') }) },
  { id: 'notifications', title: 'Notifications', text: 'Desktop alerts for waiting sessions, builds and fetches',
    render: () => card({ body: `<label class="s-head"><input type="checkbox" id="set-notify" ${isNotifyOn() ? 'checked' : ''}>
      <span>Show desktop notifications when this tab is in the background. This applies only to this browser.</span></label>` }) },
  { id: 'experimental', title: 'Experimental', text: 'Tools we are trying out. They can change or go away',
    render: s => card({ body: features(s, 'releaseanalysis', 'versionlookup') }) },
  { id: 'advanced', title: 'Advanced', text: 'View the stored fields of this profile',
    render: s => `<section class="k-card s-raw"><strong>Stored profile fields</strong><pre class="mono">${esc(JSON.stringify(s.workspaces ?? {}, null, 2))}</pre></section>` },
];

/** "Connected" only once an automatic check of this page's server got an answer; a saved token alone says nothing about that. */
function serviceStatus(s, label, secret, poll) {
  if (secret !== undefined && !s.secrets?.[secret]) return [`${label} · token missing`, 'amber'];
  if (poll?.enabled && poll.failing) return [`${label} · failing`, 'red'];
  return poll?.enabled && poll.lastAt ? [`${label} · connected`, 'green'] : [secret === undefined ? label : `${label} · token saved`];
}

/** What each settings section is set to now, as [text, tone] chips per section id. */
export function sectionStatus(s, polls = [], notifications = false) {
  const poll = id => polls.find(p => p.id === id), i = s.instance ?? {};
  const tracker = s.trackers?.find(t => t.id === s.workspaces.tracker?.type) ?? s.trackers?.[0], host = byId.get(codeHostChoice(s));
  const on = [
    ...(isOn(s, 'tracker') && tracker ? [serviceStatus(s, tracker.label, s.workspaces.tracker?.needsToken ? '' : tracker.secret?.name, poll('tracker'))] : []),
    ...(isOn(s, host.id) ? [serviceStatus(s, host.label, host.secret.name, poll('prs'))] : []),
    ...['wiki', 'sentry', 'calendar'].flatMap(id => (isOn(s, id) ? [serviceStatus(s, byId.get(id).label, byId.get(id).secret.name)] : [])),
  ];
  const minutes = Number(valueAt(s.workspaces, 'gitfetch.minutes') ?? 15), fetches = isOn(s, 'gitfetch') && minutes > 0 && poll('git')?.enabled !== false;
  const failing = polls.filter(p => p.enabled && p.failing).length;
  const ci = usesActions(s) ? serviceStatus(s, 'GitHub Actions', 'GITHUB_HOST_TOKEN', poll('builds')) : serviceStatus(s, 'Jenkins', 'JENKINS_TOKEN', poll('builds'));
  return {
    general: [[choices.find(([id]) => id === modeOf(s))?.[1] ?? '']],
    project: [[i.method === 'kanban' ? 'Kanban' : 'Scrum'], i.projectKey ? [i.projectKey] : ['No project key', 'amber'], ...(i.baseBranch ? [[i.baseBranch]] : [])],
    services: on.length ? on : [['Nothing turned on']],
    builds: [buildsOn(s) ? ci : ['Off']],
    agents: agentsOn(s) ? agentIds.filter(id => isOn(s, id)).map(id => [byId.get(id).label]) : [['No agent on']],
    automation: [fetches ? [`Git fetch every ${minutes} min`] : ['Git fetch off'], ...(failing ? [[`${failing} check${failing === 1 ? '' : 's'} failing`, 'red']] : [])],
    notifications: [notifications ? ['On in this browser', 'green'] : ['Off in this browser']],
  };
}

function indexPage(el, _params, ctx) {
  const s = ctx.settings;

  const showImport = hasImport(s);
  el.innerHTML = `<div class="k-page s-index">
    <div class="k-page-head"><div><h1>Settings</h1><p>Profile · ${esc(profile(s))}</p></div></div>
    <nav class="k-card flush" aria-label="Settings sections">${sections.map(({ id, title, text }) =>
      `<a class="k-list-row" href="#/settings/${id}"><div class="k-grow"><strong>${esc(title)}</strong><div class="k-meta">${esc(text)}</div></div>
        <span class="s-status" data-status="${id}"></span>
        ${id === 'services' && showImport ? chip('Tokens available to import', 'amber') : ''}${icon('chevron', 16)}</a>`).join('')}</nav>
  </div>`;
  const paint = polls => {
    const status = sectionStatus(s, polls, isNotifyOn());
    for (const box of el.querySelectorAll('[data-status]')) box.innerHTML = (status[box.dataset.status] ?? []).map(([label, tone]) => chip(label, tone)).join('');
  };
  paint([]);
  ctx.api('/api/polls').then(polls => { if (!ctx.stale()) paint(polls); }, () => {});
}

function page(el, section, ctx) {
  let current = ctx.settings;
  const data = { polls: [] };
  const paint = () => {
    if (ctx.stale()) return;
    el.innerHTML = `<div class="k-page s-page s-section">
      <div class="k-page-head"><div><h1>${esc(section.title)}</h1>
        <p>Profile · ${esc(profile(current))}${section.id === 'advanced' ? ' · Read only' : ' · Changes save automatically unless a Save button is shown.'}</p></div></div>
      ${section.render(current, data)}
    </div>`;
  };
  const update = (selector, html) => {
    const box = el.querySelector(selector);
    if (box && !ctx.stale()) box.innerHTML = html;
  };
  const load = async (path, apply, selector) => {
    try {
      const result = await ctx.api(path);
      if (!ctx.stale()) apply(result);
    } catch (e) {
      if (ctx.stale()) return;
      if (selector) update(selector, `<p class="k-meta" role="alert">${esc(e.message)}</p>`);
      else toast(e.message, 'error');
    }
  };
  const checkAgents = () => load('/api/agents', status => {
    data.status = status;
    for (const id of agentIds) update('#status-' + id, agentStatus(status, id));
    update('#codex-hooks', codexHooks(current, status));
  });
  const loadHooks = () => load('/api/hooks', hooks => {
    data.hooks = hooks;
    update('#set-hooks', hooksCard(current, hooks));
  }, '#set-hooks');
  const loadRepos = () => load('/api/settings/repos', ({ repos }) => {
    data.repos = repos;
    update('#set-jobs', jobsCard(current, repos));
  }, '#set-jobs');
  const loadPolls = () => load('/api/polls', polls => {
    data.polls = polls;
    update('#set-polls', pollTable(polls));
  }, '#set-polls');
  const loadProjects = () => load('/api/projects', projects => {
    data.projects = projects;
    update('#set-projects', projectsCard(projects));
  }, '#set-projects');
  const save = async (patch, message, reload = false) => {
    try {
      current = await ctx.saveSettings(patch);
      if (reload) { location.reload(); return; }
      if (message) ctx.toast(message);
      if (ctx.stale()) return;
      paint();
      if (patch.renameProfile) ctx.refreshMenu();
      if (section.id === 'automation') loadPolls();
      if (patch.workspaces?.ci && buildsOn(current)) loadRepos();
      else if (patch.features?.jenkins && !data.repos) loadRepos();
    } catch (e) { toast(e.message, 'error'); paint(); }
  };
  const nameDialog = (title, label, value, run) => ctx.confirm({
    title, confirmLabel: label,
    body: field('Name', `<input name="name" required maxlength="40" value="${esc(value)}" autocomplete="off">`),
    run: async form => { await run(form.get('name')); return null; },
  });

  el.addEventListener('change', async e => {
    const t = e.target;
    if (t.matches('[data-instance]')) { await save({ instance: { [t.dataset.instance]: t.value } }, 'Saved', ['projectKey', 'method'].includes(t.dataset.instance)); return; }
    if (t.matches('[data-job]')) {
      const vendor = usesActions(current) ? 'actions' : 'jenkins';
      if (vendor === 'actions' && t.value.trim()) {
        try {
          if (t.dataset.job.endsWith('Params')) {
            const inputs = JSON.parse(t.value);
            if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) ||
              Object.values(inputs).some(v => !['string', 'boolean', 'number'].includes(typeof v))) throw new Error();
          } else if (!/^[^/\\]+\.ya?ml$/i.test(t.value.trim())) {
            toast('Enter a workflow filename such as ci.yml', 'error'); t.focus(); return;
          }
        } catch { toast('Use a JSON object with string, number or boolean inputs', 'error'); t.focus(); return; }
      }
      const all = structuredClone(current.workspaces[vendor]?.repos ?? {});
      const folder = t.closest('[data-repo]').dataset.repo;
      const j = all[folder] ?? {};
      j[t.dataset.job] = t.type === 'checkbox' ? t.checked : t.value.trim();
      all[folder] = Object.fromEntries(Object.entries(j).filter(([, v]) => v !== ''));
      await save({ workspaces: { [vendor]: { repos: all } } }, `Saved ${folder}`);
      return;
    }
    if (t.id === 'set-theme') { localStorage.setItem('hq-theme', t.value); document.documentElement.dataset.theme = t.value; return; }
    if (t.id === 'set-notify') { t.checked = await setNotify(t.checked); if (!t.checked) toast('Notifications off'); return; }
    if (t.id === 'set-mode') {
      const mode = t.value;
      t.value = modeOf(current);
      ctx.confirm({
        title: 'Change workspace', confirmLabel: 'Apply and reload',
        body: '<p>Enable ' + esc(choices.find(([id]) => id === mode)[1]) + ' for this profile and reload HQ. Unsaved input will be lost. Files and integrations stay unchanged.</p>',
        run: async () => { await save({ features: workspaceFeatures(mode) }, null, true); return null; },
      });
      return;
    }
    if (t.id === 'set-profile') { await save({ profile: t.value }, null, true); return; }
    if (t.matches('[data-switch]')) {
      const f = byId.get(t.closest('[data-feature]').dataset.feature);
      if (codeHostIds.includes(f.id)) {
        await save(codeHostPatch(f.id, t.checked), t.checked ? 'Code host enabled' : 'Code host disabled');
        return;
      }
      await save({ features: { [f.id]: t.checked } }, `${f.label} ${t.checked ? 'on' : 'off'}`, f.group === 'workspace' || agentIds.includes(f.id));
      return;
    }
    if (t.matches('[data-path]')) {
      if (t.dataset.path === 'codehost.type') {
        await save(codeHostPatch(t.value, true), 'Code host saved');
        return;
      }
      const [ws, key] = t.dataset.path.split('.');
      let value;
      try { value = parseField(t.dataset.type, t.value); } catch (x) { toast(x.message, 'error'); t.focus(); return; }
      await save({ workspaces: { [ws]: { [key]: value } } }, 'Saved');
    }
  });

  el.addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const s = current;
    const { hooks, presets } = data;
    if (act === 'check-agents') await checkAgents();
    if (act === 'agent-login') {
      try { await api('/api/agents/login', { body: {} }); toast('Finish sign-in in Terminal, then check again.'); }
      catch (e) { toast(e.message, 'error'); }
    }
    if (act === 'project-add') ctx.confirm({
      title: 'Add project', confirmLabel: 'Add and set up',
      body: `${field('Workspace folder', '<input name="dir" required placeholder="C:\\work\\acme-hq" autocomplete="off">')}
        <p class="k-meta">A new folder, or the workspace of an existing Sprint HQ. HQ starts a second server for it on this computer, keeps its data in that folder and starts it together with this project from now on. The setup wizard opens next for a new folder.</p>`,
      run: async form => { location.href = (await api('/api/projects', { body: { dir: form.get('dir') } })).url; return null; },
    });
    if (act === 'project-remove') {
      const project = data.projects.projects.find(p => p.port === Number(e.target.closest('[data-port]').dataset.port));
      ctx.confirm({
        title: `Remove ${project.name}`, confirmLabel: 'Remove', danger: true,
        body: `<p>Takes the project off the list and stops its server, with any local task it is running. The folder <code>${esc(project.dir)}</code> stays as it is; add it again to bring the project back.</p>`,
        run: async () => { await api('/api/projects/remove', { body: { port: project.port } }); await loadProjects(); await ctx.refreshToday(); return `Removed ${project.name}`; },
      });
    }
    if (act === 'new-profile') nameDialog('New profile', 'Create', '', name => save({ newProfile: name }, null, true));
    if (act === 'rename-profile') nameDialog('Rename profile', 'Rename', s.profiles.find(p => p.id === s.profile)?.name ?? '', name => save({ renameProfile: name }, 'Renamed'));
    if (act === 'delete-profile') ctx.confirm({
      title: 'Delete profile', confirmLabel: 'Delete', danger: true,
      body: `<p>Deletes the profile <strong>${esc(s.profiles.find(p => p.id === s.profile)?.name)}</strong>: its switches and fields. Tokens and data stay.</p>`,
      run: async () => { await save({ deleteProfile: s.profile }, null, true); return null; },
    });
    if (act === 'import') ctx.confirm({
      title: 'Move tokens into the encrypted file', confirmLabel: 'Move',
      body: '<p class="k-meta">Copies BITBUCKET_TOKEN and JENKINS_TOKEN into workspace\\.config\\secrets.bin (DPAPI, your Windows user), BITBUCKET_USER, JENKINS_USER and JENKINS_URL into this profile, then removes all five from your Windows user environment. Values are never shown.</p>',
      run: async () => { const r = await api('/api/settings/import', { body: {} }); current = await ctx.saveSettings({}); paint(); return r.moved.length ? `Moved ${r.moved.join(', ')}.` : 'Nothing left to move.'; },
    });
    if (act === 'hooks-copy') { await navigator.clipboard.writeText(JSON.stringify(hooks.settings, null, 2)); toast('Copied'); }
    if (act === 'hooks-install') ctx.confirm({
      title: 'Turn on live session state', confirmLabel: 'Write',
      body: `<p class="k-meta">Writes <code>${esc(hooks.file)}</code> with this content. HQ passes it to the Claude Code sessions it starts and resumes (<code>--settings</code>); your own Claude settings are not touched.
        Also writes <code>hook.json</code> next to it, with the address and a secret the hook command needs; HQ writes a new secret at every start.</p>
        <pre class="mono">${esc(JSON.stringify(hooks.settings, null, 2))}</pre>`,
      run: async () => { await api('/api/hooks/install', { body: {} }); await loadHooks(); return 'Live session state on for the sessions HQ starts.'; },
    });
    const preset = presets?.presets.find(p => p.id === e.target.closest('[data-preset]')?.dataset.preset);
    const file = preset && `${presets.dir}\\${preset.id}.md`;
    if (act === 'preset-edit') ctx.confirm({
      title: `Edit task preset: ${preset.label}`, confirmLabel: 'Save',
      body: `<p class="k-meta">Writes <code>${esc(file)}</code>. Only sessions started after saving use it. The ticket key and title always come first.</p>
        ${preset.id === 'posttask' ? '<p>Use this prompt after Done. HQ adds the instruction to save Markdown to <code>{{resultPath}}</code>. Running again replaces the previous result.</p>' : ''}
        ${field('Text', `<textarea name="text" class="mono" rows="16" maxlength="8000" required>${esc(preset.text.trimEnd())}</textarea>`)}
        <details><summary>Placeholders</summary><ul class="k-meta">${presets.vars.map(([name, help]) => `<li><code>{{${esc(name)}}}</code> ${esc(help)}</li>`).join('')}</ul></details>`,
      run: async form => { presets.presets = (await api('/api/settings/presets', { body: { id: preset.id, text: form.get('text') } })).presets; paint(); return `Saved ${file}`; },
    });
    if (act === 'preset-reset') ctx.confirm({
      title: preset.builtin ? 'Reset task preset to built-in' : 'Delete task preset', confirmLabel: preset.builtin ? 'Reset' : 'Delete', danger: true,
      body: `<p>Deletes <code>${esc(file)}</code>. ${preset.builtin ? `Sessions started afterwards use the built-in text of <b>${esc(preset.id)}</b>.` : 'The task is no longer offered.'}</p>`,
      run: async () => { presets.presets = (await api('/api/settings/presets/reset', { body: { id: preset.id } })).presets; paint(); return `Deleted ${file}`; },
    });
    const box = e.target.closest('[data-feature]');
    if (act === 'secret') {
      const input = box.querySelector('[data-secret]');
      if (!input.value.trim()) { toast('Paste the token first.', 'error'); return; }
      try { await api('/api/settings/secret', { body: { name: input.dataset.secret, value: input.value.trim() } }); input.value = ''; current = await ctx.saveSettings({}); paint(); toast('Token saved'); }
      catch (x) { toast(x.message, 'error'); }
    }
    if (act === 'test') {
      const out = box.querySelector('[data-test-result]');
      out.textContent = 'Testing…';
      try { const r = await api('/api/settings/test', { body: { feature: box.dataset.feature } }); out.textContent = r.text; out.dataset.ok = r.ok; }
      catch (x) { out.textContent = x.message; out.dataset.ok = false; }
    }
  });
  paint();
  if (section.id === 'agents') {
    checkAgents();
    if (isOn(current, 'claude')) loadHooks();
  }
  if (section.id === 'projects') loadProjects();
  if (section.id === 'builds' && buildsOn(current)) loadRepos();
  if (section.id === 'presets' && agentsOn(current)) {
    load('/api/settings/presets', presets => { data.presets = presets; paint(); }, '.s-section .k-card');
  }
  if (section.id === 'automation') {
    loadPolls();
    const off = ctx.on('today', loadPolls);
    window.addEventListener('hashchange', off, { once: true });
  }
}

export default {
  id: 'settings', title: 'Settings', icon: 'settings',
  context: ctx => 'Profile: ' + profile(ctx.settings),
  menu: () => [{ label: 'Sections', items: [{ label: 'All settings', href: '#/settings' },
    ...sections.map(({ id, title }) => ({ label: title, href: '#/settings/' + id }))] }],
  pages: { index: indexPage, ...Object.fromEntries(sections.map(section => [section.id, (el, _params, ctx) => page(el, section, ctx)])) },
  pageTitles: { index: 'Overview', ...Object.fromEntries(sections.map(({ id, title }) => [id, title])) },
};
