import { esc, card, field, button, api, toast } from '../ui/kit.js';

import { githubTokenHelp, githubUrl } from './features.js';

const STEPS = [
  { title: 'Project', text: 'Who you are and how the project names tickets and branches.', fields: [
    ['instance.name', 'Your name', 'Ada Lovelace'],
    ['instance.method', 'How you work', '', 'Scrum: one folder per sprint. Kanban: one continuous board, board/README.md.', false, 'select', [['scrum', 'Scrum (sprints)'], ['kanban', 'Kanban (one board)']]],
    ['instance.projectKey', 'Project key', 'PROJ', 'The prefix of your tickets: PROJ-123.', true],
    ['instance.baseBranch', 'Base branch', 'develop'],
    ['instance.featurePrefix', 'Feature branch prefix', 'feature/'],
    ['instance.bugPrefix', 'Bug branch prefix', 'bugfix/'],
  ] },
  { title: 'Repos', text: 'Where the code lives. Every repo of the project is a folder in one root.', fields: [
    ['instance.reposRoot', 'Repos folder', 'C:\\code\\my-project', 'Must exist. Sprint HQ finds the git repos in it.', true],
    ['instance.worktreesRoot', 'Worktrees folder', 'empty: <repos folder>\\_worktrees'],
    ['instance.gitWorkspace', 'Bitbucket workspace', 'my-company', 'Optional: the workspace in bitbucket.org/<workspace>/<repo>.'],
    ['bitbucket.user', 'Bitbucket account email', 'you@example.com', 'Optional, with the token below: pull requests and build results.'],
    ['bitbucket.token', 'Bitbucket API token', '', 'Atlassian API token with scopes, app Bitbucket: read:repository, read:pullrequest, and write:pullrequest to approve or decline.', false, 'password'],
  ] },
  { title: 'Issue tracker', text: 'Tickets, sprint status and comments. Optional: leave the URL empty to skip.', fields: [
    ['tracker.type', 'Tracker', '', '', false, 'select'],
    ['tracker.url', 'URL', 'https://tracker.example.com'],
    ['tracker.user', 'Account email', 'you@example.com', 'Jira Cloud: your Atlassian account. Empty for a Jira Data Center personal access token or a tracker that needs only a token.'],
    ['tracker.token', 'API token', '', 'Jira Cloud: id.atlassian.com → Security → API tokens.', false, 'password'],
    ['tracker.board', 'Board id', 'empty: the project\'s first scrum or Kanban board', 'Jira: the number in the board URL (…/boards/42).'],
  ] },
  { title: 'Jenkins', text: 'Build results and jobs. Optional: leave the URL empty to skip. The jobs of each repo are set later in Settings.', fields: [
    ['jenkins.url', 'URL', 'https://jenkins.example.com'],
    ['jenkins.user', 'User ID', 'the /user/<id>/ part of your Jenkins profile URL'],
    ['jenkins.token', 'API token', '', 'Jenkins → your name → Security → API Token.', false, 'password'],
  ] },
  { title: 'Workspace', text: 'Sprint HQ keeps everything it writes in one workspace folder inside the app, which git ignores.' },
];

const get = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
const set = (o, path, v) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((x, k) => (x[k] ??= {}), o)[last] = v; };

function initial(s) {
  const i = s.instance ?? {}, w = s.workspaces ?? {};
  return {
    instance: { method: 'scrum', baseBranch: 'develop', featurePrefix: 'feature/', bugPrefix: 'bugfix/', ...i },
    tracker: { type: 'jira', ...w.tracker }, jenkins: { ...w.jenkins }, bitbucket: { ...w.bitbucket },
    gitInit: true,
  };
}

async function page(el, _params, ctx) {
  const s = ctx.settings;
  const data = initial(s);
  let step = 0;

  const input = ([path, label, ph, help, required, type, options]) => {
    if (data.tracker.type === 'github') {
      if (path === 'tracker.user' || path === 'tracker.board') return '';
      if (path === 'tracker.url') { label = 'Repository URL'; ph = githubUrl; }
      if (path === 'tracker.token') { label = 'GitHub token'; help = githubTokenHelp; }
    }
    const v = get(data, path) ?? '';
    const control = type === 'select'
      ? `<select data-p="${path}">${(options?.map(([id, l]) => ({ id, label: l })) ?? s.trackers ?? [{ id: 'jira', label: 'Jira' }]).map(t => `<option value="${esc(t.id)}" ${t.id === v ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>`
      : `<input data-p="${path}" type="${type === 'password' ? 'password' : 'text'}" value="${esc(v)}" placeholder="${esc(ph ?? '')}" ${required ? 'required' : ''} autocomplete="${type === 'password' ? 'new-password' : 'off'}">`;
    return field(`${label}${required ? ' *' : ''}`, `${control}${help ? `<span class="s-help">${esc(help)}</span>` : ''}`);
  };

  const summary = () => `<p class="k-meta">Folder: <code>${esc(s.workspace ?? 'workspace')}</code></p>
    <ul class="k-meta">
      <li><code>CLAUDE.md</code>, <code>REPOS.md</code> and <code>templates/</code> for ${esc(data.instance.projectKey || 'your project')} (existing files are kept)</li>
      <li><code>${data.instance.method === 'kanban' ? 'board/' : 'sprint-&lt;N&gt;/'}</code> plans, <code>notes/</code>, <code>reviews/</code></li>
      <li><code>.config/</code>: settings and DPAPI-encrypted tokens, git-ignored inside the workspace too</li></ul>
    <label class="s-head"><input type="checkbox" data-p="gitInit" ${data.gitInit ? 'checked' : ''}>
      <span><strong>Track the workspace with git</strong><span class="k-meta">Plan history, standup "then → now" and Commit plans need it. Local only: nothing is pushed.</span></span></label>`;

  const paint = () => {
    const st = STEPS[step];
    el.innerHTML = `<div class="k-page s-page">
      <div class="k-page-head"><div><h1>Set up Sprint HQ</h1><p>Step ${step + 1} of ${STEPS.length}: ${esc(st.title)}. You can change all of it later in Settings.</p></div></div>
      <nav class="k-seg" aria-label="Setup steps">${STEPS.map((x, i) => `<button type="button" data-step="${i}" aria-pressed="${i === step}">${i + 1}. ${esc(x.title)}</button>`).join('')}</nav>
      <form id="setup-form" novalidate>${card({ title: st.title, meta: esc(st.text), body: `<div class="s-fields">${st.fields ? st.fields.map(input).join('') : summary()}</div>` })}
      <div class="k-row">${step ? button('Back', { act: 'back' }) : ''}<span class="grow"></span>
        ${step < STEPS.length - 1 ? button('Next', { act: 'next', tone: 'primary' }) : button('Create workspace', { act: 'finish', tone: 'primary' })}</div></form></div>`;
    el.querySelector('input:not([type=checkbox]), select')?.focus();
  };

  const collect = () => el.querySelectorAll('[data-p]').forEach(x => set(data, x.dataset.p, x.type === 'checkbox' ? x.checked : x.value.trim()));
  const missing = () => (STEPS[step].fields ?? []).filter(f => f[4] && !get(data, f[0])).map(f => f[1]);

  el.addEventListener('change', e => {
    if (e.target.dataset.p !== 'tracker.type') return;
    data.tracker = { type: e.target.value };
    paint();
  });

  el.addEventListener('click', async e => {
    const to = e.target.closest('[data-step]')?.dataset.step;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (to == null && !act) return;
    e.preventDefault();
    collect();
    if (to != null) { step = Number(to); paint(); return; }
    if (act === 'back') { step--; paint(); return; }
    const need = missing();
    if (need.length) { toast(`Fill in: ${need.join(', ')}`, 'error'); return; }
    if (act === 'next') { step++; paint(); return; }
    if (act === 'finish') {
      const unset = STEPS.flatMap((x, i) => (x.fields ?? []).filter(f => f[4] && !get(data, f[0])).map(f => ({ i, label: f[1] })));
      if (unset.length) { step = unset[0].i; paint(); toast(`Fill in: ${unset.map(u => u.label).join(', ')}`, 'error'); return; }
      try {
        const r = await api('/api/settings/setup', { body: data });
        toast(`Workspace ready${r.seeded.created.length ? `: created ${r.seeded.created.length} files` : ''}`);
        location.hash = '#/sprint';
        location.reload();
      } catch (x) { toast(x.message, 'error'); }
    }
  });
  el.addEventListener('submit', e => e.preventDefault());
  paint();
}

export default { id: 'setup', title: 'Setup', icon: 'settings', menu: () => [], pages: { start: page }, pageTitles: { start: 'Set up Sprint HQ' } };
