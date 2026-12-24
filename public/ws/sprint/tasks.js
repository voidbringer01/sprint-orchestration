import { get, post, esc, STALE, toast } from './core.js';
import { confirm, button, chip, field } from '../../ui/kit.js';

const titles = { test: 'Test', lint: 'Lint', build: 'Build', audit: 'Dependency audit' };
const active = r => r?.state === 'running' || r?.state === 'stopping';
const warning = status => status === 'stale' ? ' · revision changed, rerun' : status === 'unknown' ? ' · unverified changes, check worktree' : '';
const label = r => `${titles[r.task]} · ${r.state}${r.code == null ? '' : ' · exit ' + r.code}`;
const elapsed = r => Math.floor(((r.ended ?? Date.now()) - r.started) / 1000) + 's';

function preview(row, choice) {
  return `<div class="task-preview">
    ${choice.id === 'audit' ? '<p>npm sends dependency information to the configured registry. No fixes will be applied.</p>' : ''}
    <p class="k-meta">${esc(choice.source)} · ${esc(row.branch)} · ${row.dirty ? row.dirty + ' uncommitted changes' : 'clean worktree'}</p>
    <code>${esc(row.cwd)}</code><pre>${esc(choice.command)}</pre>
    ${choice.script ? `<pre>${esc(choice.script)}</pre>` : ''}
    <p>Run only trusted code. Scripts, hooks and plugins can change files and use your account's permissions.</p>
    <p class="k-meta">No interactive input. Stop watch tasks manually or use a one-shot script in REPOS.md. Time limit 30 minutes.</p>
  </div>`;
}

export async function runDialog(key, row) {
  const done = confirm({
    title: 'Run task · ' + row.name, confirmLabel: 'Run',
    body: (row.retry ? '<p>Repeat the original failed local command once. A local result cannot verify remote CI.</p>' : '') + field('Local task', `<select name="task">${row.choices.map(c => `<option value="${c.id}">${titles[c.id]}</option>`).join('')}</select>`) +
      `<div id="task-preview">${preview(row, row.choices[0])}</div>`,
    run: async form => {
      const { id, fingerprint } = row.choices.find(c => c.id === form.get('task'));
      await post('/api/tasks/run', { key, repo: row.repo, task: id, fingerprint, ...row.retry });
      return true;
    },
  });
  const box = document.querySelector('#task-preview');
  box.closest('form').elements.task.onchange = e => {
    box.innerHTML = preview(row, row.choices.find(c => c.id === e.target.value));
  };
  return done;
}

export function stopDialog(key, run) {
  return confirm({
    title: 'Stop local task?', confirmLabel: 'Stop', danger: true,
    body: `<p>Stop ${esc(run.task)} in ${esc(run.repo)} for ${esc(key)}, including its child processes?</p>`,
    run: async () => {
      const result = await post('/api/tasks/stop', { key, repo: run.repo, id: run.id, sprint: null });
      if (result.failure) throw new Error(result.failure);
      return true;
    },
  });
}

let current;
export function taskEvent(event) {
  if (current?.root.isConnected) current.receive(event);
}

export function mountTasks(root, key) {
  const previous = current?.key === key ? current.panels : new Map();
  const panels = new Map();
  const view = { root, key, panels, receive };
  current = view;
  let loading = false, pending = false;
  const here = () => current === view && root.isConnected;
  const report = e => { if (here() && e !== STALE) toast(e.message, 'error'); };

  function draw(p, result) {
    const { box, row } = p;
    const output = box.querySelector('pre');
    const follow = output.scrollHeight - output.clientHeight - output.scrollTop < 24;
    if (result.reset) output.textContent = '';
    if (result.text) output.append(document.createTextNode(result.text));
    if (result.truncated && output.textContent.length > 262144) output.textContent = output.textContent.slice(-262144);
    if (follow) output.scrollTop = output.scrollHeight;
    p.scroll = output.scrollTop;
    box.querySelector('.task-note').textContent = result.failure || (result.truncated ? 'Earlier output truncated' : '');
    const caution = warning(row.run.freshness);
    box.querySelector('.task-state').textContent = label(result) + caution;
    box.querySelector('time').textContent = elapsed(result);
    const stop = box.querySelector('button');
    stop.hidden = !active(result);
    stop.disabled = result.state === 'stopping';
    const slot = root.querySelector(`[data-task-repo="${row.repo}"]`);
    slot.querySelector('button').disabled = active(result) || !row.choices.length || !!row.busy && row.busy !== key;
    slot.querySelector('.task-result').innerHTML = chip(label(result) + caution, result.state === 'failed' ? 'red' : result.state === 'passed' && !caution ? 'green' : '');
    p.run = result;
  }

  async function read(p) {
    if (p.reading) { p.again = true; return; }
    p.reading = true;
    try {
      do {
        p.again = false;
        const data = await get(`/api/tasks/output?key=${key}&id=${p.run.id}&cursor=${p.cursor}`);
        if (!here() || panels.get(data.id) !== p) return;
        p.cursor = data.cursor;
        draw(p, data);
      } while (p.again);
    } catch (e) { report(e); } finally { p.reading = false; }
  }

  function panel(row) {
    const run = row.run;
    const old = panels.get(run.id) ?? previous.get(run.id);
    const box = old?.box ?? document.createElement('details');
    if (!old) {
      box.className = 'k-card task-log';
      box.open = true;
      box.innerHTML = `<summary><strong>${esc(row.name)}</strong> · <span class="task-state"></span> · <time></time></summary>
        <div class="k-row">${button('Stop', { size: 'sm', tone: 'danger' })}<span class="task-note k-meta"></span>
          <span class="spacer"></span>${button('Jump to latest', { size: 'sm' })}</div>
        <pre tabindex="0" aria-label="Local task output"></pre>`;
    }
    const p = { row, box, run, cursor: old?.cursor ?? 0 };
    const [stop, jump] = box.querySelectorAll('button');
    stop.onclick = async () => { if (await stopDialog(key, run)) read(p); };
    const log = box.querySelector('pre');
    log.onscroll = () => { if (here()) p.scroll = log.scrollTop; };
    p.scroll = old?.scroll ?? 0;
    jump.onclick = () => { log.scrollTop = log.scrollHeight; };
    panels.set(run.id, p);
    return box;
  }

  function history(rows) {
    if (!rows?.length) return '';
    return `<details class="k-meta"><summary>Task history · ${esc(rows[0].state)}</summary>${rows.map(r =>
      `<div>${esc(new Date(r.started).toLocaleString())} · ${esc(r.task)} · ${esc(r.state)} · ${esc(r.head.slice(0, 9))}${r.dirty ? ' + local changes' : ''}${r.code == null ? '' : ' · exit ' + esc(String(r.code))}${warning(r.freshness)}${r.casesIncomplete ? ' · Partial TAP report. Excluded from evidence and retry comparisons.' : ''}${r.repair ? ' · repair recheck ' + esc(r.repair.slice(-8)) + (r.state === 'failed' ? ' · stop and investigate' : '') : ''}</div>`).join('')}</details>`;
  }

  async function refresh() {
    if (loading) { pending = true; return; }
    loading = true;
    try {
      const { repos } = await get('/api/tasks?key=' + key);
      if (!here()) return;
      const logs = [];
      for (const row of repos) {
        const slot = root.querySelector(`[data-task-repo="${row.repo}"]`);
        if (!slot) continue;
        const busy = row.busy && row.busy !== key;
        const hint = busy ? row.busyTask + ' running on ' + row.busy : row.issues.join(' ') || (!row.choices.length ? 'No tasks found. Check REPOS.md.' : '');
        slot.innerHTML = button('Run task', { size: 'sm', attrs: busy || !row.choices.length || active(row.run) ? 'disabled' : '' }) +
          `<span class="task-result"></span>${hint ? `<div class="k-meta">${esc(hint)}</div>` : ''}`;
        if (row.required?.length) slot.insertAdjacentHTML('beforeend', '<div class="k-meta">Required checks ' +
          row.required.map(c => chip(c.task + ' · ' + c.state + (c.head ? ' · ' + c.head.slice(0, 9) : ''), c.state === 'passed' ? 'green' : 'attn')).join(' ') + '</div>');
        if (row.receipts?.length) slot.insertAdjacentHTML('beforeend', history(row.receipts));
        const audit = row.receipts?.find(r => r.audit);
        if (row.inconsistent?.length) slot.insertAdjacentHTML('beforeend', `<details><summary>Inconsistent tests · ${row.inconsistent.length}</summary>
          ${row.inconsistent.map(g => `<p>${esc(g.name)} · ${esc(g.head.slice(0, 9))} · ${esc(g.environment)} · command ${esc(g.commandId.slice(0, 9))}<br>
            Failed ${g.failures.length} · passed ${g.passes.length} · last failure ${esc(new Date(g.failures[0]).toLocaleString())}</p>`).join('')}</details>`);
        if (audit) slot.insertAdjacentHTML('beforeend', `<p class="k-meta">Dependency audit · ${esc(new Date(audit.started).toLocaleString())}${warning(audit.freshness)}<br>${esc(audit.audit)}</p>`);
        slot.querySelector('button').onclick = async () => { await runDialog(key, row); if (here()) refresh(); };
        if (row.run) logs.push(panel(row));
      }
      for (const id of panels.keys()) if (!repos.some(r => r.run?.id === id)) panels.delete(id);
      root.querySelector('.task-logs').replaceChildren(...logs);
      for (const p of panels.values()) {
        p.box.querySelector('pre').scrollTop = p.scroll;
        read(p);
      }
    } catch (e) { report(e); } finally {
      loading = false;
      if (pending && here()) { pending = false; refresh(); }
    }
  }

  function receive(event) {
    if (!event.id) { refresh(); return; }
    const p = panels.get(event.id);
    if (p && active(event)) read(p);
    else if (event.key === key || event.first || !active(event)) refresh();
  }
  let ticks = 0;
  const timer = setInterval(() => {
    if (!here()) { clearInterval(timer); if (current === view) current = null; return; }
    ticks++;
    for (const p of panels.values()) if (active(p.run)) {
      p.box.querySelector('time').textContent = elapsed(p.run);
      if (ticks % 10 === 0) read(p);
    }
  }, 1000);
  refresh();
}
