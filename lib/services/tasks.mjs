import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { git, normPath } from '../git.mjs';
import { checkout, digest, discover } from './task-commands.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const active = run => run?.state === 'running' || run?.state === 'stopping';
const summary = run => run && ({
  id: run.id, task: run.task, key: run.key, repo: run.repo, state: run.state, started: run.started,
  ended: run.ended, code: run.code, failure: run.error, cursor: run.offset + run.text.length,
});

export function launch(choice, cwd) {
  const env = { npm_config_userconfig: 'NUL', npm_config_update_notifier: 'false' };
  for (const k of ['PATH', 'PATHEXT', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'HOME', 'JAVA_HOME', 'MAVEN_HOME', 'M2_HOME', 'ProgramFiles', 'ProgramFiles(x86)']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return spawn(choice.file, choice.args, {
    cwd, env, windowsHide: true, windowsVerbatimArguments: choice.windowsVerbatimArguments,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function terminate(pid) {
  return new Promise(resolve => execFile(join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
    ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, err => resolve(!err)));
}

// Hold partial lines until a delimiter, so a credential split across pipe reads is still redacted.
export function capture(stream, append, redact) {
  let pending = '', skipping = false;
  stream.setEncoding('utf8').on('data', chunk => {
    const lines = (pending + chunk).split(/\r\n|[\r\n]/);
    pending = lines.pop();
    let text = '';
    for (const line of lines) {
      if (!skipping) text += line + '\n';
      skipping = false;
    }
    if (pending.length > 64 * 1024) {
      if (!skipping) text += '[Oversized line omitted]\n';
      skipping = true;
      pending = '';
    }
    if (text) append(redact(stripVTControlCharacters(text)));
  }).on('end', () => { if (pending && !skipping) append(redact(stripVTControlCharacters(pending))); });
}

export function auditSummary(text) {
  const levels = ['critical', 'high', 'moderate', 'low', 'info'];
  let report;
  try { report = JSON.parse(text); } catch { return null; }
  const counts = report?.metadata?.vulnerabilities;
  if (report?.error || !counts || !levels.every(k => Number.isSafeInteger(counts[k]) && counts[k] >= 0)) return null;
  const totals = levels.map(k => counts[k] + ' ' + k);
  const top = Object.entries(report.vulnerabilities ?? {}).filter(([, v]) => levels.includes(v?.severity))
    .sort((a, b) => levels.indexOf(a[1].severity) - levels.indexOf(b[1].severity))
    .slice(0, 5).map(([name, v]) => name.slice(0, 140) + ' (' + v.severity + ')');
  return [...totals, ...top].join(' · ');
}

// capture delivers whole redacted lines independently of the rolling console tail.
function tapReport() {
  const report = { cases: [], casesIncomplete: false };
  let bytes = 0;
  function read(text) {
    for (const line of text.split(/\r?\n/)) {
      if (line === '[Oversized line omitted]' || line.startsWith('Bail out!')) report.casesIncomplete = true;
      const match = /^(not ok|ok) \d+ - (.+)$/.exec(line);
      if (!match || /\s#\s*(skip|todo)\b/i.test(match[2])) continue;
      const entry = { name: match[2], passed: match[1] === 'ok' };
      if (entry.name.length > 200 || report.cases.length >= 4096 ||
          (bytes += Buffer.byteLength(JSON.stringify(entry)) + 1) > 256 * 1024) {
        report.casesIncomplete = true;
        continue;
      }
      report.cases.push(entry);
    }
  }
  return { read, report };
}

export function tapCases(text) {
  const tap = tapReport();
  tap.read(text);
  return tap.report.cases;
}

export function inconsistentTests(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (r.dirty !== 0 || !r.commandId || !r.environment || r.casesIncomplete || !r.cases || !['failed', 'passed'].includes(r.state)) continue;
    const counts = new Map();
    for (const c of r.cases) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
    for (const c of r.cases) {
      if (counts.get(c.name) !== 1) continue;
      const key = JSON.stringify([r.head, r.environment, r.commandId, c.name]);
      if (!groups.has(key)) groups.set(key, { head: r.head, environment: r.environment, commandId: r.commandId, name: c.name, passes: [], failures: [] });
      const group = groups.get(key);
      (c.passed ? group.passes : group.failures).push(r.started);
    }
  }
  return [...groups.values()].filter(g => g.passes.some(p => g.failures.some(f => p !== f)));
}

function taskHistory(file, enabled) {
  let rows = [];
  if (file) {
    try {
      rows = JSON.parse(readFileSync(file, 'utf8')).filter(r => r && typeof r.head === 'string' && typeof r.id === 'string').slice(0, 200)
        .map(r => active(r) ? { ...r, state: 'interrupted' } : r);
    } catch (e) { if (e.code !== 'ENOENT') console.warn('[tasks] Cannot load task history.'); }
  }
  return {
    record(run) {
      if (!file || !enabled()) return;
      const { id, key, repo, task, head, dirty, started, ended, state, code, audit, environment, cases, casesIncomplete, retryOf, repair, commandId } = run;
      rows = [{ id, key, repo, task, head, dirty, started, ended, state, code, audit, environment, cases, casesIncomplete, retryOf, repair, commandId }, ...rows.filter(r => r.id !== id)].slice(0, 200);
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(rows));
        renameSync(file + '.tmp', file);
      } catch { console.warn('[tasks] Cannot save task history.'); }
    },
    list(key, repo) {
      if (file && enabled()) return rows.filter(r => r.key === key && r.repo === repo);
    },
  };
}

const identity = choice => digest([choice.id, choice.command, choice.script, choice.source]);

function freshness(run, checkout, choices) {
  if (active(run)) return null;
  if (!checkout || !run.head) return 'unknown';
  if (run.head !== checkout.head) return 'stale';
  const choice = choices.find(c => c.id === run.task);
  if (!choice || !run.commandId || identity(choice) !== run.commandId) return 'unknown';
  return run.dirty === 0 && checkout.dirty === 0 ? 'current' : 'unknown';
}

export function requiredResults(required, choices, receipts) {
  if (!receipts || !required?.length) return [];
  return [...new Set(required)].map(task => {
    const result = receipts.find(r => r.task === task);
    if (!choices.some(c => c.id === task)) return { task, state: 'unavailable' };
    if (!result) return { task, state: 'missing' };
    const state = active(result) || result.freshness === 'current' ? result.state : result.freshness;
    return { task, state, head: result.head };
  });
}

export function createTasks({ usage, ticketRepos, repoList, notify, redact, start = launch, kill = terminate,
  repairs = () => [], receiptFile, historyEnabled = () => true,
  timeoutMs = 1800000, tail = 256 * 1024, capacity = 8 * 1024 * 1024 }) {
  const history = taskHistory(receiptFile, historyEnabled);
  const locks = new Map(), latest = new Map(), cleaning = new Set();
  const slot = (t, r) => JSON.stringify([t.key, r.scan.commonDir ?? normPath(r.path)]);
  let closing = false;
  const signal = run => {
    if (run.notice) return;
    run.notice = setTimeout(() => {
      run.notice = null;
      notify({ kind: 'task', key: run.key, id: run.id, cursor: run.offset + run.text.length, state: run.state, first: !run.sent });
      run.sent = true;
    }, 100);
  };
  function append(run, text) {
    run.text += text;
    let size = 0;
    for (const item of latest.values()) size += Buffer.byteLength(item.text);
    for (const item of latest.values()) {
      if (size <= capacity) break;
      if (active(item)) continue;
      size -= Buffer.byteLength(item.text);
      item.offset += item.text.length;
      item.text = '';
    }
    const bytes = Buffer.byteLength(run.text);
    const excess = Math.max(bytes - tail, size - capacity);
    if (excess > 0) {
      const buffer = Buffer.from(run.text);
      let first = Math.min(excess, bytes);
      while (first < bytes && (buffer[first] & 192) === 128) first++;
      const kept = buffer.subarray(first).toString();
      run.offset += run.text.length - kept.length;
      run.text = kept;
    }
    signal(run);
  }
  async function stop(run, reason) {
    if (!active(run) || run.state === 'stopping') return summary(run);
    const child = run.child;
    if (!child.pid || child.exitCode != null || child.signalCode) return summary(run);
    run.error = null;
    run.state = 'stopping';
    run.reason = reason;
    signal(run);
    if (!await kill(child.pid) && active(run)) {
      run.state = 'running';
      run.reason = null;
      run.error = 'Could not stop the process tree. Check the process and retry.';
      signal(run);
    }
    return summary(run);
  }
  function execute(run, choice, cwd) {
    const end = usage?.('task', !!run.retryOf);
    let report = '';
    const tap = run.task === 'test' && historyEnabled() ? tapReport() : null;
    const finish = (code, error) => {
      if (!active(run)) return;
      clearTimeout(run.timer);
      run.state = run.reason ?? (code === 0 ? 'passed' : 'failed');
      end?.(run.state === 'stopped' ? 'cancelled' : run.state === 'passed' ? 'completed' : 'failed');
      run.error = error;
      run.code = code;
      run.ended = Date.now();
      if (run.task === 'test' && !run.reason && historyEnabled()) {
        run.environment = [process.platform, process.arch, process.version, Intl.DateTimeFormat().resolvedOptions().timeZone].join(' ');
        if (tap) Object.assign(run, tap.report);
      }
      if (run.task === 'audit' && !run.reason) {
        run.audit = redact(auditSummary(report) ?? 'No readable audit report. Check the console.');
      }
      history.record(run);
      locks.delete(run.lock);
      run.child = null;
      signal(run);
    };
    try {
      const child = start(choice, cwd);
      run.child = child;
      if (run.task === 'audit') child.stdout.on('data', chunk => {
        if (report.length <= 4 * 1024 * 1024) report += chunk.toString();
      });
      child.once('error', () => finish(null, 'Could not launch task. Check the tool installation.'));
      child.once('close', code => finish(code, null));
      for (const stream of [child.stdout, child.stderr]) capture(stream, text => {
        if (stream === child.stdout) tap?.read(text);
        append(run, text);
      }, redact);
      run.timer = setTimeout(() => stop(run, 'timed out'), timeoutMs);
    } catch { finish(null, 'Could not launch task. Check the tool installation.'); }
    signal(run);
  }
  async function inspect(r, listed) {
    const info = await checkout(r);
    const config = listed.find(row => normPath(row.path) === normPath(r.path));
    return { info, ...discover(info, config?.tasks) };
  }
  async function list(t) {
    const rows = await ticketRepos(t);
    const listed = repoList();
    return { repos: await Promise.all(rows.map(async (r, repo) => {
      const item = { repo, name: r.name, run: summary(latest.get(slot(t, r))) };
      item.receipts = history.list(t.key, r.name);
      if (item.receipts) item.inconsistent = inconsistentTests(item.receipts);
      function assess(info, choices = []) {
        if (!item.receipts) return;
        item.receipts = item.receipts.map(row => ({ ...row, freshness: freshness(row, info, choices) }));
        const config = listed.find(row => normPath(row.path) === normPath(r.path));
        item.required = requiredResults(config?.requiredChecks, choices, item.receipts);
        if (item.run) item.run.freshness = freshness(latest.get(slot(t, r)), info, choices);
      }
      try {
        const { info, choices, issues } = await inspect(r, listed);
        assess(info, choices);
        return { ...item, cwd: info.cwd, branch: info.branch, head: info.head, dirty: info.dirty,
          busy: locks.get(info.lock)?.key, busyTask: locks.get(info.lock)?.task, issues,
          choices: choices.map(({ id, command, script, source, fingerprint }) => ({ id, command: redact(command),
            script: script && redact(script), source, fingerprint })) };
      } catch {
        assess(null);
        return { ...item, issues: [r.state.worktree ? 'Check the linked worktree and ticket branch, then rescan.' : 'Create a ticket worktree first.'], choices: [] };
      }
    })) };
  }
  async function run(t, b) {
    if (Object.keys(b).some(k => !['repo', 'key', 'task', 'sprint', 'fingerprint', 'retryOf', 'repair'].includes(k))) fail(400, 'Unexpected task parameter.');
    if (!Number.isInteger(b.repo)) fail(400, 'Invalid repository.');
    const r = (await ticketRepos(t))[b.repo];
    if (!r) fail(400, 'Unknown repository.');
    const preview = await inspect(r, repoList()).catch(() => fail(409, 'Worktree changed. Refresh the preview.'));
    const { info, choices } = preview;
    const choice = choices.find(c => c.id === b.task && c.fingerprint === b.fingerprint);
    if (!choice) fail(409, 'Task or checkout changed. Review the new preview.');
    const commandId = identity(choice);
    let retry;
    if (b.retryOf || b.repair) {
      const rows = history.list(t.key, r.name) ?? [];
      const repair = repairs(t.key).find(a => a.id === b.repair);
      const failed = rows.find(row => row.id === b.retryOf);
      if (!repair?.ok || !repair.repairOf || repair.repo !== r.name || repair.before !== info.head ||
          repair.branch !== info.branch || rows.some(row => row.repair === b.repair) ||
          !failed || failed.task === 'audit' || failed.state !== 'failed' || failed.head !== info.head ||
          failed.ended > Date.parse(repair.startedAt) || failed.commandId !== commandId ||
          rows.find(row => row.task === failed.task && row.head === info.head)?.id !== failed.id)
        fail(409, 'The repair or failed command changed, or verification was already attempted. Review the task history.');
      retry = { retryOf: failed.id, repair: repair.id };
    }
    if (closing || cleaning.has(info.lock)) fail(409, 'Worktree cleanup or shutdown in progress.');
    const busy = locks.get(info.lock);
    if (busy) fail(409, `${busy.key} is running ${busy.task} in this repository.`);
    const record = { ...retry, commandId, id: randomUUID(), key: t.key, repo: r.name, task: choice.id, cwd: info.cwd, lock: info.lock,
      head: info.head, dirty: info.dirty, state: 'running', started: Date.now(), text: '', offset: 0 };
    locks.set(info.lock, record);
    const key = slot(t, r);
    latest.delete(key);
    latest.set(key, record);
    history.record(record);
    execute(record, choice, info.cwd);
    return summary(record);
  }
  function lookup(t, id) {
    for (const run of latest.values()) if (run.id === id && run.key === t.key) return run;
    fail(404, 'This task is no longer available.');
  }
  function output(t, id, cursor) {
    const item = lookup(t, id);
    const end = item.offset + item.text.length;
    const reset = !Number.isSafeInteger(cursor) || cursor < item.offset || cursor > end;
    return { ...summary(item), reset, truncated: item.offset > 0, text: item.text.slice(reset ? 0 : cursor - item.offset) };
  }
  async function cleanup(path, action) {
    const common = await git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const lock = normPath(realpathSync.native(common.trim()));
    if (locks.has(lock) || cleaning.has(lock)) fail(409, 'Repository has a running task or cleanup.');
    cleaning.add(lock);
    try { return await action(); } finally { cleaning.delete(lock); }
  }
  return {
    list, run, output, cleanup,
    latest: () => [...latest.values()].map(summary),
    busy(worktree) {
      return [...locks.values()].some(r => normPath(r.cwd) === normPath(worktree));
    },
    async cancel(t, b) {
      const item = lookup(t, b.id);
      if (item.repo !== b.repo) fail(409, 'Wrong repository.');
      return stop(item, 'stopped');
    },
    shutdown() {
      closing = true;
      return Promise.all([...locks.values()].map(item => stop(item, 'stopped')));
    },
  };
}
