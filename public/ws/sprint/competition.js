import { esc, get, post, STALE } from './core.js';
import { confirm, field } from '../../ui/kit.js';

const money = n => n == null ? 'cost unknown' : '$' + n.toFixed(3);
const action = (id, label) => `<button type="button" class="k-btn" data-action="${id}">${label}</button>`;
const code = text => `<pre>${esc(text)}</pre>`;

function candidate(c, choice) {
  const result = c.result;
  const status = c.blocked || (result ? (result.passed ? 'Passed' : 'Failed') + ' · exit ' + (result.code ?? 'unknown') + ' · ' + result.ms + ' ms' : 'Untested');
  return `<section><h4>Option ${c.label} ${choice === c.label ? '· Selected' : ''}</h4>
    <p>${esc(status)}</p>${c.patch ? code(c.patch) : ''}
    ${choice ? `<p>${esc(c.approach)} · ${money(c.cost)}</p><code>${esc(c.cwd)}</code>`
      : result?.passed ? action(c.label, 'Choose ' + c.label) : ''}</section>`;
}

function comparison(p) {
  const summary = `<p>${esc(p.repo)} · ${esc(p.branch)} · ${esc(p.head.slice(0, 10))} · ${p.running ? money(p.terms.total) + ' reserved' : money(p.cost)}</p>`;
  if (p.running) return summary + '<p>Waiting for both writers…</p>' + action('stop', 'Stop remaining runs');
  const reviewed = p.candidates.every(c => c.patch !== undefined);
  const panels = `<div class="competition-pair">${p.candidates.map(c => candidate(c, p.choice)).join('')}</div>`;
  if (p.choice) return summary + `<p>Decision · ${esc(p.choice)} ${p.reviewSeconds == null ? '' : '· ' + p.reviewSeconds + 's from first review'} · ${esc(p.note)}</p>` +
    panels + (p.applied ? '<p>Applied to the ticket worktree. Review the uncommitted changes.</p>' :
      p.choice === 'neither' ? '' : action('apply', 'Apply ' + p.choice)) + action('new', 'New comparison');
  return summary + (!p.ready ? '<p>Both writers must finish successfully. Check Runs before retrying.</p>' :
    !reviewed ? action('review', 'Open blind review') :
    '<p>Compare correctness, edge cases, complexity and maintenance cost. Inspect both patches before running tests.</p>' + panels + code(p.fixture) +
    (!p.attempted && p.candidates.some(c => !c.blocked) ? action('test', 'Test eligible options') :
      p.attempted && !p.candidates.some(c => c.result) ? '<p>Tests pending or interrupted. Refresh to check.</p>' : '')) +
    action('neither', 'Choose neither');
}

export function mountCompetition(ticket, t) {
  const el = document.createElement('section');
  el.className = 'k-card task-preview';
  ticket.append(el);
  const key = t.key;
  let current, timer;
  const heading = '<h3>Competitive implementation</h3>';
  function setup() {
    const repos = t.repos.filter(r => r.state.worktree);
    el.innerHTML = heading + (repos.length ? '<p>Two Claude Code runs, one approved plan and the same tests. Use a clean ticket worktree.</p>' +
      field('Repository', '<select name="repo">' + repos.map(r => '<option>' + esc(r.name) + '</option>').join('') + '</select>') +
      ['first', 'second'].map((name, i) => field('Approach ' + (i + 1), `<textarea name="${name}" maxlength="1500" rows="2"></textarea>`)).join('') +
      action('preview', 'Preview both runs') : '<p>Create a ticket worktree first.</p>') + (current.id ? action('refresh', 'Back to decision') : '');
  }
  function render(p) {
    clearTimeout(timer);
    current = p;
    if (!p.id) return setup();
    el.innerHTML = heading + comparison(p) + action('refresh', 'Refresh');
    if (p.running) timer = setTimeout(() => { if (el.isConnected) refresh(); }, 4000);
  }
  function error(e) {
    if (e === STALE) return;
    el.querySelector('[role=alert]')?.remove();
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = e.message;
    el.append(message);
  }
  async function refresh() {
    try { render(await get('/api/competition?key=' + encodeURIComponent(key))); } catch (e) { error(e); }
  }
  el.onclick = async e => {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const id = button.dataset.action;
    if (id === 'new') return setup();
    if (id === 'refresh') return refresh();
    const p = current;
    button.disabled = true;
    clearTimeout(timer);
    try {
      let data = { key, id: p.id, action: id };
      let body = '', title = button.textContent;
      if (id === 'preview') {
        data = { key, action: 'start', ...Object.fromEntries([...el.querySelectorAll('[name]')].map(x => [x.name, x.value])) };
        const info = await post('/api/competition/preview', data);
        data.token = info.token;
        const { terms } = info;
        title = 'Start both runs';
        body = `<p>${esc(info.repo)} · ${esc(info.branch)} · ${esc(info.head.slice(0, 10))}</p>
          <p>Claude Code · ${esc(terms.model || 'CLI default')} · ${money(terms.runUsd)} and ${terms.minutes} min each · ${money(terms.total)} combined ceiling.</p>
          <p>Both prompts go to Claude. HQ keeps two separate local clones without installing dependencies. Tests require confirmation. A new run archives the previous decision.</p>
          ${code(info.fixture)}${info.prompts.map((s, i) => '<h4>Prompt ' + (i + 1) + '</h4>' + code(s)).join('')}`;
      } else if (['A', 'B', 'neither'].includes(id)) {
        data = { ...data, action: 'choose', choice: id };
        body = '<p>Save the decision and reveal the approaches. The ticket stays unchanged.</p>' +
          field('Reason (optional)', '<textarea name="note" maxlength="1000"></textarea>');
      } else if (id === 'test') body = code(p.fixture) + '<p>Run trusted code only. Scripts and plugins run with your account permissions in separate clones, with a five-minute limit each. Git isolation provides no OS sandbox.</p>';
      else if (id === 'apply') body = '<p>Apply the reviewed patch to ' + esc(p.branch) + ' as uncommitted changes. No commit or push.</p>' + code(p.candidates.find(c => c.label === p.choice).patch);
      else if (id === 'review') body = '<p>Save both patches locally and start timing the blind review.</p>';
      else body = '<p>Stop unfinished writers. Charges already incurred may still apply.</p>';
      const result = await confirm({ title, body: '<div class="task-preview">' + body + '</div>', confirmLabel: title,
        run: form => post('/api/competition', { ...data, note: form.get('note') }) });
      if (result) render(result);
      else if (p.running) refresh();
    } catch (err) { error(err); } finally { button.disabled = false; }
  };
  refresh();
}
