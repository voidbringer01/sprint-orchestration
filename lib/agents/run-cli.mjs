// One background run of an agent CLI: its arguments, the process, and what its output means.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { agentShort } from '../../public/shell/features.js';
import { usd } from '../run-rules.mjs';
import { RUN_PREFIX } from '../sessions.mjs';
import { sessionFlag } from './copilot.mjs';

const ARGS = {
  claude: (a, runUsd, model, flag, write) => ['-p', '--restricted', '--strict-mcp-config', '--tools', ...(write ? ['Read,Grep,Glob,Edit,Write', '--allowedTools', 'Edit,Write'] : ['Read,Grep,Glob']), '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', String(runUsd), ...(model ? ['--model', model] : []), '--output-format', 'stream-json', '--verbose'],
  // Without the user's config there is no sandbox mode for Windows, and then Codex refuses every command, reading too.
  codex: () => ['exec', '--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '-c', 'windows.sandbox="unelevated"', '--skip-git-repo-check', '--json', '-'],
  copilot: (a, runUsd, model, flag) => [flag, RUN_PREFIX + randomUUID().slice(9), '--available-tools', 'view', 'grep', 'glob', '--allow-tool', 'view', 'grep', 'glob',
    '--disable-builtin-mcps', '--no-ask-user', '--no-auto-update', '--silent'],
};
export const argsOf = (a, runUsd, model, flag, write) => [...(a.demo ? [a.demo] : []), ...ARGS[a.id](a, runUsd, model, flag, write)];
export const flagOf = async a => a.id === 'copilot' && !a.demo ? sessionFlag(a.cli) : '--resume';

export function claudeStream(onQuota) {
  let tail = '', result = '', quota;
  function line(text) {
    let record;
    try { record = JSON.parse(text); } catch { return; }
    if (record?.type === 'result') result = text;
    if (record?.type === 'rate_limit_event') {
      const signal = quotaEvent(text);
      if (signal) {
        quota = signal;
        onQuota?.(signal);
      }
    }
  }
  return {
    accept(chunk) {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop();
      for (const item of lines) line(item);
    },
    finish() {
      if (tail) line(tail);
      return { stdout: result, quota };
    },
  };
}

/** Runs the CLI with the prompt on stdin. Anything but an .exe goes through the shell because Node cannot start npm's claude.cmd itself; args are never text from outside. */
export function runCli(cli, args, { cwd, prompt, timeoutMs, onQuota }) {
  const child = /\.exe$/i.test(cli) ? spawn(cli, args, { cwd, windowsHide: true }) : spawn([`"${cli}"`, ...args].join(' '), { cwd, shell: true, windowsHide: true });
  const { promise: done, resolve } = Promise.withResolvers();
  let stdout = '', stderr = '', stopped = null;
  const stream = args.includes('stream-json') ? claudeStream(onQuota) : null;
  const end = () => { clearTimeout(timer); resolve({ stdout, ...stream?.finish(), stderr, stopped, code: child.exitCode }); };
  function kill(reason) {
    if (stopped || child.exitCode != null || !child.pid) return false;
    stopped = reason;
    // child.kill() would end only the shell, or not what the CLI started, and leave the CLI running.
    return new Promise(accept => {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, err => {
        if (err && child.exitCode == null && reason === 'user') {
          stopped = null;
          accept(false);
        } else {
          if (reason === 'timeout') end();
          accept(true);
        }
      });
    });
  }
  const timer = setTimeout(() => kill('timeout'), timeoutMs);
  child.stdout.setEncoding('utf8').on('data', d => { if (stream) stream.accept(d); else stdout += d; });
  child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
  child.stdin.on('error', () => {}); // the CLI ended before it read the prompt
  child.on('error', e => { stderr += e.message; end(); });
  child.on('close', end);
  child.stdin.end(prompt);
  return { done, stop: () => kill('user') };
}

const jsonLines = text => text.split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
/** What Codex and Copilot answered: { result, error }. Neither says what the run cost. */
const ANSWER = {
  codex: ({ stdout }) => {
    const events = jsonLines(stdout);
    const last = type => events.findLast(e => e.type === type);
    const failed = last('turn.failed')?.error ?? (last('turn.completed') ? null : last('error'));
    return { result: events.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text, error: failed?.message };
  },
  copilot: ({ stdout, stderr, code }) => ({ result: stdout.trim(), error: code ? stderr.trim() || stdout.trim() || `Copilot ended with code ${code}.` : null }),
};

/** What the CLI said → { ok, result, error, costUsd }. A run whose real cost is not known counts with its whole limit: killed, crashed, or not Claude Code. */
export function outcome(agent, { stdout, stderr, stopped, code }, { runUsd, timeoutMs }) {
  const failed = (error, costUsd, reported = false) => ({ ok: false, result: null, error, costUsd, ...(!reported && { costUnknown: true }) });
  if (stopped === 'user') return failed('Stopped by you', runUsd);
  if (stopped === 'timeout') return failed(`Stopped after ${Math.round(timeoutMs / 60_000)} minutes without an answer.`, runUsd);
  const neverStarted = /^(error: (unknown |unexpected )?(option|argument) |spawn )/.test(stderr.trim());
  if (ANSWER[agent]) {
    const { result, error } = ANSWER[agent]({ stdout, stderr, code });
    if (result && !error) return { ok: true, result, error: null, costUsd: runUsd };
    return failed((error || stderr.trim()).slice(-500) || `${agentShort(agent)} ended without an answer.`, neverStarted ? 0 : runUsd);
  }
  let r = null;
  try { r = JSON.parse(stdout.trim().split('\n').at(-1)); } catch { /* it stopped before it started: see stderr */ }
  if (!r) return failed((stderr.trim() || stdout.trim()).slice(-500) || 'Claude ended without an answer.', neverStarted ? 0 : runUsd);
  const reported = Number.isFinite(r.total_cost_usd) && r.total_cost_usd >= 0;
  const costUsd = reported ? r.total_cost_usd : runUsd;
  if (r.subtype === 'error_max_budget_usd') return failed(`Stopped at the limit of ${usd(runUsd)} per run without an answer.`, costUsd, reported);
  if (r.is_error || !r.result) return failed(r.result || r.errors?.join(' ') || 'Claude ended without an answer.', costUsd, reported);
  return { ok: true, result: r.result, error: null, costUsd, ...(!reported && { costUnknown: true }) };
}

export function quotaEvent(stdout) {
  for (const line of stdout.trim().split('\n').reverse()) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type !== 'rate_limit_event') continue;
    const info = event.rate_limit_info;
    if (info?.status === 'rejected') {
      const reset = info.resetsAt;
      return { rejected: true, until: Number.isSafeInteger(reset) && reset > 0 && reset < 1e11 ? reset * 1000 : null };
    }
    if (['allowed', 'allowed_warning'].includes(info?.status)) return { rejected: false };
  }
}
