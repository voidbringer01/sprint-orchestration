import { esc, card, field, toast, chip, button, api, pollTable } from '../ui/kit.js';
import { notifyOn as isNotifyOn, setNotify } from './notify.js';
import { agentIds, agentsOn, choices, codeHostChoice, codeHostIds, codeHostPatch, workspaceFeatures, FEATURES, GROUPS, isOn, valueAt, parseField, showField } from './features.js';
import { modeOf } from './workspaces.js';

const SOURCE = { file: ['Saved, encrypted', 'green'], environment: ['In the Windows environment', 'amber'], null: ['Not set', ''] };

export const INSTANCE = [
  { key: 'name', label: 'Your name', placeholder: 'shown as initials in the top bar' },
  { key: 'method', label: 'How you work', options: [['scrum', 'Scrum: one folder per sprint'], ['kanban', 'Kanban: one continuous board']], help: 'Kanban keeps every ticket on board/README.md; saving creates it.' },
  { key: 'keepDoneDays', label: 'Kanban: keep done tickets for (days)', placeholder: '14', help: 'Older done tickets are hidden from the board and offered for the monthly archive. 0 keeps them all.' },
  { key: 'wipLimit', label: 'Kanban: work in progress limit', placeholder: '3', help: 'The board warns when more of your tickets than this are in progress or in review. 0 turns it off.' },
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
  const parentOff = f.needs && !isOn(s, f.needs);
  const on = isOn(s, f.id);
  return `<div class="s-feat" data-feature="${f.id}">
    <label class="s-head"><input type="checkbox" data-switch ${s.features[f.id] ? 'checked' : ''} ${parentOff ? 'disabled' : ''}>
      <span><strong>${esc(f.label)}</strong><span class="k-meta">${esc(f.text)}${parentOff ? ` Needs ${esc(byId.get(f.needs).label)}.` : ''}</span></span></label>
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

const importCard = s => Object.values(s.secrets ?? {}).includes('environment') ? card({ title: 'Tokens still in the Windows environment', body: `<p class="k-meta" style="margin:0 0 10px">
  HQ still reads some tokens from your Windows user environment, stored there as plain text. Move them into the DPAPI-encrypted token file
  (workspace\\.config\\secrets.bin). The Bitbucket / Jenkins user and URL move into this profile's fields.</p>${button('Move into the encrypted file', { act: 'import', tone: 'primary', size: 'sm' })}` }) : '';

function instanceCard(s) {
  const i = s.instance ?? {};
  return card({ title: 'This instance', meta: `Workspace: ${esc(s.workspace ?? '')} — plans, notes, settings and tokens live there (git-ignored by the app).`,
    action: button('Run setup again', { href: '#/setup', size: 'sm' }),
    body: `<div class="s-fields">${INSTANCE.map(x => field(x.label, `${x.options
      ? `<select data-instance="${x.key}">${x.options.map(([v, l]) => `<option value="${v}" ${(i[x.key] ?? x.options[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
      : `<input data-instance="${x.key}" value="${esc(i[x.key] ?? '')}" placeholder="${esc(x.placeholder ?? '')}" autocomplete="off">`}${x.help ? `<span class="s-help">${esc(x.help)}</span>` : ''}`)).join('')}</div>` });
}

function jobsCard(s, repos) {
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
      <td>${input(JOB_FIELDS[1])}${input(JOB_FIELDS[2])}</td><td>${input(JOB_FIELDS[3])}${input(JOB_FIELDS[4])}</td></tr>`;
  };
  return card({ title: 'Jenkins jobs per repo', flush: true,
    meta: 'Job URLs, full or relative to the Jenkins URL. CI = tests on every branch (a multibranch pipeline: one job per branch). Parameters: NAME=value, {branch} becomes the base branch.',
    body: `<div class="k-table-box"><table class="k-table s-jobs"><thead><tr><th>Repo</th><th>CI</th><th>Artifact</th><th>Deploy</th></tr></thead>
      <tbody>${repos.map(row).join('')}</tbody></table></div>` });
}

function hooksCard(s, h) {
  if (!isOn(s, 'claude') || !h?.settings) return '';
  const seen = h.lastAt ? `Last event ${new Date(h.lastAt).toLocaleTimeString()}, ${h.live} session${h.live === 1 ? '' : 's'} with hooks since HQ started.` : 'No hook event since HQ started.';
  return card({ title: 'Live session state',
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

export function agentsCard(s, status) {
  const agents = agentIds.map(id => byId.get(id));
  const enabled = agents.filter(f => isOn(s, f.id));
  return card({ title: 'Agent sessions', meta: 'Choose a default for new tickets. Returning tickets remember the last agent you started.',
    body: `${enabled.length > 1 ? field('Default agent', `<select data-path="agents.default" data-type="select">
      ${enabled.map(f => `<option value="${f.id}" ${s.workspaces.agents?.default === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>`) : ''}
      ${agents.map(f => {
        const a = status?.agents.find(a => a.id === f.id);
        return featureHtml(s, f) + (isOn(s, f.id) ? `<div class="s-row"><span class="k-meta" title="${esc(a?.cli ?? '')}">${esc(a?.message ?? 'Checking CLI…')}</span>
          ${a?.login ? button('Sign in to Codex', { act: 'agent-login', size: 'sm' }) : ''}</div>` : '');
      }).join('')}
      <div class="s-row">${button('Check again', { act: 'check-agents', size: 'sm' })}
        <a href="https://developers.openai.com/codex/cli/" target="_blank" rel="noopener">Codex setup</a></div>
      ${isOn(s, 'codex') && status?.codexHooks ? `<details><summary>Codex hooks for exact resume and live activity</summary>
        <p class="k-meta">Merge these hooks into <code>~/.codex/hooks.json</code> and review them in Codex before starting a session. HQ records the session ID and turn times. Without hooks, use Open Codex history.</p>
        <pre class="mono">${esc(JSON.stringify(status.codexHooks, null, 2))}</pre></details>` : ''}
      <p class="k-meta">Planning, paired PR reviews, background runs and usage estimates require Claude Code.</p>` });
}

async function page(el, _params, ctx) {
  let current = ctx.settings;
  let status;
  const checkAgents = () => ctx.api('/api/agents').then(r => { status = r; paint(); }, e => toast(e.message, 'error'));
  checkAgents();
  let repos = null, polls = [], hooks = null, presets = null;
  ctx.api('/api/settings/repos').then(r => { repos = r.repos; paint(); }, () => { repos = []; paint(); });
  const loadHooks = () => ctx.api('/api/hooks').then(h => { hooks = h; paint(); }, () => {});
  loadHooks();
  if (agentsOn(current)) ctx.api('/api/settings/presets').then(r => { presets = r; paint(); }, e => toast(e.message, 'error'));
  const paint = () => {
    const s = current;
    el.innerHTML = `<div class="k-page s-page">
      <div class="k-page-head"><div><h1>Settings</h1><p>Stored in workspace\\.config\\settings.json, git-ignored. Changes save at once.</p></div></div>
      ${workspaceCard(s)}${instanceCard(s)}${profileCard(s)}${importCard(s)}
      ${agentsCard(s, status)}
      ${GROUPS.map(g => card({ title: g.title, meta: esc(g.text), body: (g.id === 'service' ? codeHostHtml(s) : '') +
        FEATURES.filter(f => f.group === g.id && !['product', 'sprint', ...agentIds, ...codeHostIds].includes(f.id)).map(f => featureHtml(s, f)).join('') })).join('')}
      ${card({ title: 'Automatic checks', meta: 'What HQ asks for by itself while a page is open. After a failure it waits longer, up to an hour; saving a setting or token ends that.', flush: true, body: `<div id="set-polls">${pollTable(polls)}</div>` })}
      ${hooksCard(s, hooks)}${jobsCard(s, repos)}
      ${presetsCard(s, presets)}
      ${card({ title: 'Appearance', body: `<label class="k-field">Theme, for this browser<select id="set-theme" style="max-width: 240px">
        ${[['dark', 'Dark'], ['light', 'Light']].map(([v, l]) => `<option value="${v}" ${document.documentElement.dataset.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` })}
      ${card({ title: 'Notifications', body: `<label class="s-head"><input type="checkbox" id="set-notify" ${isNotifyOn() ? 'checked' : ''}>
        <span>Desktop notifications while this tab is in the background (waiting sessions, build results, finished fetches). This browser only.</span></label>` })}
      <details class="k-card s-raw"><summary>All fields of this profile as stored</summary><pre class="mono">${esc(JSON.stringify(s.workspaces ?? {}, null, 2))}</pre></details>
    </div>`;
  };
  const loadPolls = async () => {
    polls = await ctx.api('/api/polls').catch(() => polls);
    const box = el.querySelector('#set-polls');
    if (box && !ctx.stale()) box.innerHTML = pollTable(polls);
  };
  const off = ctx.on('today', () => { if (ctx.stale()) off(); else loadPolls(); });
  const save = async (patch, message, reload = false) => {
    try {
      current = await ctx.saveSettings(patch);
      if (reload) { location.reload(); return; }
      if (message) toast(message);
      paint();
      loadPolls();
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
      const all = structuredClone(current.workspaces.jenkins?.repos ?? {});
      const folder = t.closest('[data-repo]').dataset.repo;
      const j = all[folder] ?? {};
      j[t.dataset.job] = t.type === 'checkbox' ? t.checked : t.value.trim();
      all[folder] = Object.fromEntries(Object.entries(j).filter(([, v]) => v !== ''));
      await save({ workspaces: { jenkins: { repos: all } } }, `Saved ${folder}`);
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
    if (act === 'check-agents') await checkAgents();
    if (act === 'agent-login') {
      try { await api('/api/agents/login', { body: {} }); toast('Finish sign-in in Terminal, then check again.'); }
      catch (e) { toast(e.message, 'error'); }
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
      body: `<p class="k-meta">Writes <code>${esc(hooks.file)}</code> with this content. HQ passes it to the Claude sessions it starts and resumes (<code>--settings</code>); your own Claude settings are not touched.
        Also writes <code>hook.json</code> next to it, with the address and a secret the hook command needs; HQ writes a new secret at every start.</p>
        <pre class="mono">${esc(JSON.stringify(hooks.settings, null, 2))}</pre>`,
      run: async () => { await api('/api/hooks/install', { body: {} }); await loadHooks(); return 'Live session state on for the sessions HQ starts.'; },
    });
    const preset = presets?.presets.find(p => p.id === e.target.closest('[data-preset]')?.dataset.preset);
    const file = preset && `${presets.dir}\\${preset.id}.md`;
    if (act === 'preset-edit') ctx.confirm({
      title: `Edit task preset: ${preset.label}`, confirmLabel: 'Save',
      body: `<p class="k-meta">Writes <code>${esc(file)}</code>. Only sessions started after saving use it. The ticket key and title always come first.</p>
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
  loadPolls();
}

export default { id: 'settings', title: 'Settings', icon: 'settings',
  context: ctx => `Profile: ${ctx.settings.profiles?.find(p => p.id === ctx.settings.profile)?.name ?? ''}`,
  menu: () => [], pages: { general: page }, pageTitles: { general: 'Settings' } };
