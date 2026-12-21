import { esc, get, post, STALE } from './core.js';
import { confirm, field } from '../../ui/kit.js';

const endpoint = '/api/delegation';
const money = n => n == null ? 'cost unknown' : '$' + n.toFixed(3);
const button = (id, label) => `<button type="button" class="k-btn" data-job="${id}">${label}</button>`;
const code = s => '<pre>' + esc(s) + '</pre>';
const input = (name, label, max, value = '') => field(label, `<input name="${name}" maxlength="${max}" value="${esc(value)}">`);
const ready = jobs => jobs.every(j => j.state === 'ready');

function setup(t) {
  const repos = t.repos.filter(r => r.state.worktree);
  if (!repos.length) return '<p>Create a linked ticket worktree first.</p>';
  return '<p>Two independent read-only investigations → two reports → your decision</p>' +
    field('Ticket repository', '<select name="repo">' + repos.map(r => '<option>' + esc(r.name) + '</option>').join('') + '</select>') +
    '<div class="competition-pair">' + ['API', 'UI'].map((role, i) => '<section>' +
      input('role' + i, 'Role', 60, role) + input('input' + i, 'Question or input', 1500) +
      input('output' + i, 'Expected report', 500) + '</section>').join('') + '</div>' +
    button('start', 'Preview research');
}

function report(j) {
  return `<section><h4>${esc(j.role)} · ${esc(j.state)}</h4>
    <p>${esc(j.input)} → ${esc(j.output)}</p>
    ${j.report ? code(j.report) : ''}
    ${j.id ? `<p class="k-meta">${money(j.cost)} · ${esc(j.id)}</p><details><summary>Local folder</summary><code>${esc(j.cwd)}</code></details>` : ''}</section>`;
}

function content(p) {
  const running = p.research.some(j => j.state === 'running');
  const next = p.contract ? '<h4>Approved contract</h4>' + code(p.contract) :
    ready(p.research) ? field('Decision both reports support', '<textarea name="contract" rows="3" maxlength="3000"></textarea>') +
      button('approve', 'Approve contract') : running ? '<p>Waiting for both reports…</p>' :
      '<p>Research incomplete. Check Runs and archive before trying again.</p>';
  return `<p>${esc(p.repo)} · ${esc(p.branch)} · ${esc(p.head.slice(0, 10))} · research limit ${money(p.terms.total)}</p>
    <div class="competition-pair">${p.research.map(report).join('')}</div>${next}` +
    (running ? button('stop', 'Stop active jobs') : button('archive', 'Archive group')) + button('refresh', 'Refresh');
}

function preview(info) {
  const { base, terms, jobs } = info;
  return `<p>${esc(base.repo)} · ${esc(base.branch)} · ${esc(base.head.slice(0, 10))}</p>
    <p>Claude Code · ${esc(terms.model || 'CLI default')} · ${money(terms.runUsd)} and ${terms.minutes} min each · ${money(terms.total)} combined ceiling.</p>
    <p>These prompts go to Claude. HQ retains separate local clones and receipts.</p>` +
    jobs.map(j => '<h4>' + esc(j.role) + '</h4>' + code(j.prompt)).join('');
}

export function mountDelegation(ticket, t) {
  const el = document.createElement('section');
  el.className = 'k-card task-preview';
  ticket.append(el);
  let current, timer;
  const value = name => el.querySelector('[name="' + name + '"]').value;
  function render(p) {
    current = p;
    clearTimeout(timer);
    el.innerHTML = '<h3>Delegated research</h3>' + (p.id ? content(p) : setup(t));
    if (p.research?.some(j => j.state === 'running')) timer = setTimeout(() => { if (el.isConnected) refresh(); }, 4000);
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
    try { render(await get(endpoint + '?key=' + encodeURIComponent(t.key))); } catch (e) { error(e); }
  }
  el.onclick = async e => {
    const target = e.target.closest('[data-job]');
    if (!target) return;
    const action = target.dataset.job;
    if (action === 'refresh') return refresh();
    clearTimeout(timer);
    target.disabled = true;
    try {
      const data = { key: t.key, version: current.version, action };
      let title = target.textContent, body;
      if (action === 'start') {
        data.repo = value('repo');
        data.jobs = [0, 1].map(i => ({ role: value('role' + i), input: value('input' + i), output: value('output' + i), access: 'read' }));
        const info = await post(endpoint + '/preview', data);
        data.token = info.token;
        body = preview(info);
        title = 'Start two read-only jobs';
      } else if (action === 'approve') {
        data.contract = value('contract');
        body = '<p>Record your decision locally. This does not start implementation.</p>' + code(data.contract);
      } else if (action === 'archive') {
        body = '<p>Confirm you checked that all processes have stopped. Retain the receipts, spend and clones. A retry requires a new group.</p>';
        data.checked = true;
      } else body = '<p>Stop active runs. Existing charges still count.</p>';
      const result = await confirm({ title, body: '<div class="task-preview">' + body + '</div>', confirmLabel: title,
        run: () => post(endpoint, data) });
      if (result) render(result);
      else if (action === 'stop') refresh();
    } catch (err) { error(err); } finally { target.disabled = false; }
  };
  refresh();
}
