import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, watch, statSync } from 'node:fs';
import { join } from 'node:path';
import { flatPrompt } from '../edit.mjs';
import { normPath } from '../git.mjs';
import { AGENTS, agentIds } from '../../public/shell/features.js';
import { probeCopilot } from './copilot.mjs';
import { probeCodex } from './codex.mjs';
import { findClaude } from './claude.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const read = file => { try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const active = new Set(['opening', 'open', 'working', 'approval', 'waiting']);
const now = () => new Date().toISOString();
const QUICK_EXIT_MS = 15000;

/** What a Codex transcript and the launch that started it have in common when no hook reported the session ID. */
export const promptHash = text => createHash('sha256').update(text.replace(/\r\n/g, '\n').trim()).digest('hex');

export function createAgents({ hq, enabled, defaultAgent, probeClaude = findClaude, codex = probeCodex, copilot = probeCopilot, terminal, httpError, changed }) {
  const dir = join(hq, '.config', 'sessions');
  const records = new Map(), pending = new Map(), finished = new Map();
  let watcher = null;
  const file = id => join(dir, id + '.json');

  const save = r => {
    writeFileSync(file(r.launch), JSON.stringify(r));
    records.set(r.launch, r);
    finished.delete(r.launch);
  };

  function init() {
    mkdirSync(dir, { recursive: true });

    for (const name of readdirSync(dir)) {
      const path = join(dir, name);

      if (name.endsWith('.prompt') && uuid.test(name.slice(0, -7))) {
        try { if (Date.now() - statSync(path).mtimeMs > 120000) rmSync(path, { force: true }); } catch { /* already consumed or locked */ }
      }

      if (!uuid.test(name.slice(0, -5)) || !name.endsWith('.json')) continue;
      const r = read(path);

      if (r && r.launch + '.json' === name && uuid.test(r.attempt) && Object.hasOwn(AGENTS, r.agent)) records.set(r.launch, r);
    }

    if (changed && !watcher) watcher = watch(dir, { persistent: false }, (_, name) => {
      if (name?.endsWith('.status') || name?.endsWith('.event')) changed('sessions', 150);
    }).on('error', e => console.warn('Session watcher:', e.message));
  }

  function snapshot(r) {
    if (finished.has(r.launch)) return finished.get(r.launch);
    const status = read(join(dir, r.attempt + '.status'));
    const event = r.agent === 'codex' && read(join(dir, r.attempt + '.event'));
    let state = status?.state ?? r.state;

    if (state === 'closed' && status.code && Date.parse(status.at) - Date.parse(r.lastAt) < QUICK_EXIT_MS) state = 'failed';

    if (state === 'opening' && Date.now() - Date.parse(r.lastAt) > 30000) state = 'unknown';

    if (state === 'open') {
      try { process.kill(status.pid, 0); } catch { state = 'unknown'; }
    }

    const native = r.agent === 'claude' ? r.launch : r.native || (uuid.test(event?.id) ? event.id : null);

    if (state === 'open' && native && native === event?.id && active.has(event.state)) state = event.state;
    // Give automatic decisions time to finish before asking for attention.
    if (state === 'approval' && Date.now() - Date.parse(event.at) < 5000) state = 'working';
    const lastAt = [r.lastAt, status?.at, event?.at].filter(Boolean).sort().at(-1);

    const row = { id: r.agent === 'claude' ? r.launch : r.agent + ':' + r.launch, native, nativeConfirmed: r.agent === 'codex' && !!native, agent: r.agent, key: r.key,
      title: r.title, cwd: r.cwd, startedAt: r.startedAt, lastAt, state, promptHash: r.promptHash, active: active.has(state),
      live: state === 'approval' || state === 'waiting' || state === 'working', files: [], tokens: { total: 0 }, usage: {}, why: 'started in HQ' };

    if (state === 'closed' || state === 'failed') finished.set(r.launch, row);
    if (r.claim && row.active && Date.parse(r.claim.until) > Date.now()) row.claim = r.claim;

    return row;
  }

  const list = since => records.values().map(snapshot).filter(s => Date.parse(s.lastAt) >= since).toArray();

  function activity(since) {
    return [...records.values()].flatMap(r => {
      if (r.agent !== 'codex') return [];
      const events = read(join(dir, r.launch + '.minutes'));

      if (!events?.minutes?.some(m => m >= Math.floor(since / 60000))) return [];

      return [{ keys: [r.key], minutes: events.minutes, prompts: events.prompts }];
    });
  }

  async function probe(id) {
    if (!agentIds.includes(id)) throw httpError(400, 'Unknown agent.');
    const on = enabled(id);
    const check = { claude: probeClaude, codex, copilot }[id];
    const info = !on ? { message: 'Turned off in Settings.' } : await check();

    return { id, ...AGENTS[id], enabled: on, ready: false, ...info };
  }

  async function options(key) {
    const agents = await Promise.all(agentIds.map(probe));

    const recent = [...records.values()].filter(r => r.key === key && !['failed', 'opening', 'unknown'].includes(snapshot(r).state))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];

    const on = agents.filter(a => a.enabled);
    const preferred = [recent?.agent, defaultAgent()].find(id => on.some(a => a.id === id)) ?? (on.find(a => a.ready) ?? on[0])?.id;

    return { agents, preferred };
  }

  async function requireAgent(id) {
    const a = await probe(id);

    if (!a.ready) throw httpError(409, a.name + ' — ' + a.message);

    return a;
  }

  async function login() {
    const a = await probe('codex');

    if (!a.login) throw httpError(409, a.message);
    await terminal(hq, 'Codex sign-in', ['-Login'], a);

    return { ok: true };
  }

  async function launch(r, a, prompt, resume) {
    const base = join(dir, r.attempt);
    const tmp = base + '.prompt';
    const args = ['-StatusFile', base + '.status'];

    if (a.id === 'codex') args.push('-ActivityFile', join(dir, r.launch + '.minutes'));

    if (resume) args.push('-Resume', r.native);
    if (prompt) {
      writeFileSync(tmp, prompt, { flag: 'wx' });
      setTimeout(() => { try { rmSync(tmp, { force: true }); } catch { /* retry on restart */ } }, 120000).unref();
      args.push('-PromptFile', tmp);

      if (!resume && a.id !== 'codex') args.push('-SessionId', r.launch);
    }

    try {
      save(r);
      await terminal(r.cwd, r.key + ' · ' + a.name + ' · ' + r.title, args, a);
    } catch (e) {
      rmSync(tmp, { force: true });
      save({ ...r, state: 'failed' });
      throw e;
    } finally { changed?.('sessions', 0); }
  }

  function conflict(sessions, cwd, key) {
    const folder = normPath(cwd);

    const owner = records.values().filter(r => r.claim && Date.parse(r.claim.until) > Date.now() && normPath(r.cwd) === folder &&
      (folder !== normPath(hq) || r.key === key)).map(snapshot).find(s => s.claim);
    return owner ?? sessions.find(s => s.cwd && normPath(s.cwd) === folder &&
      (folder !== normPath(hq) || s.key === key || s.keys?.some(k => k.key === key)) &&
      (active.has(s.state) || s.state === 'unknown'));
  }

  async function start({ agent, requestId = randomUUID(), prompt, confirmConflict, claim }, key, cwd, title, sessions, validateTarget) {
    if (uuid.exec(requestId)?.[0] !== requestId) throw httpError(400, 'Invalid request ID.');
    const text = String(prompt ?? '');

    if (text !== prompt || !text.trim() || text.length > 8000 || text.includes('\0')) throw httpError(400, 'Invalid prompt (1–8000 characters).');
    const a = await requireAgent(agent);
    if (validateTarget) await validateTarget();
    const result = { ok: true, folder: cwd, agent, id: requestId };
    const existing = records.get(requestId);

    if (existing) {
      if (existing.agent !== agent || existing.cwd !== cwd || existing.key !== key || snapshot(existing).state === 'failed') throw httpError(409, 'Start a new request for this session.');
      await pending.get(requestId);

      return result;
    }

    const busy = conflict(sessions(), cwd, key);

    if (busy && confirmConflict !== busy.id) throw httpError(409, (AGENTS[busy.agent]?.name ?? 'Another session') + ' may still be using this folder. Check the terminal or confirm sharing.');
    const at = now();
    const r = { launch: requestId, attempt: randomUUID(), agent, key, cwd, title, startedAt: at, lastAt: at, state: 'opening',
      ...(agent === 'copilot' && { native: requestId }), ...(agent === 'codex' && { promptHash: promptHash(prompt) }) };
    if (claim) {
      if (typeof claim !== 'string' || claim.length > 300 || !claim.trim()) throw httpError(400, 'Enter a short list of claimed paths.');
      r.claim = { paths: claim.trim(), until: new Date(Date.now() + 30 * 60_000).toISOString() };
    }
    const job = launch(r, a, prompt, false);
    pending.set(requestId, job);

    try {
      await job;

      return result;
    } finally {
      pending.delete(requestId);
    }
  }

  async function resume(s, confirmUnknown = false, guidance, validateTarget) {
    if (guidance && (s.agent !== 'claude' && !s.native || active.has(s.state))) throw httpError(409, 'Check the exact conversation and close the previous terminal first.');
    if (s.agent === 'copilot' && !s.native) throw httpError(409, 'Start a new Copilot session. HQ has no verified conversation ID.');
    if (!s.cwd || !existsSync(s.cwd)) throw httpError(409, 'Its folder is gone. Start a new session in a valid folder.');

    if (s.state === 'working' || s.active) throw httpError(409, 'That session is already open. Check its terminal.');

    if (s.state === 'unknown' && !confirmUnknown) throw httpError(409, 'HQ cannot tell whether that session is still open. Check its terminal, then confirm.');
    const a = await requireAgent(s.agent);
    if (validateTarget) await validateTarget();

    const native = s.agent === 'claude' ? s.id : s.native;
    const id = s.agent === 'claude' ? s.id : s.id.slice(s.agent.length + 1);
    const record = records.get(id);
    if (!native && s.agent === 'codex') await terminal(s.cwd, 'Codex · history', ['-History'], a);
    else if (!guidance && (!record || s.agent === 'claude')) await terminal(s.cwd, a.name + ' · resumed', ['-Resume', native], a);
    else {
      if (!uuid.test(id) || (record && (record.agent !== s.agent || record.cwd !== s.cwd || snapshot(record).active ||
          (snapshot(record).native ?? native) !== native))) throw httpError(409, 'Session changed. Reload first.');
      const previous = record ?? { launch: id, agent: s.agent, key: s.key, cwd: s.cwd, title: 'Resumed', startedAt: now() };
      await launch({ ...previous, native, attempt: randomUUID(), lastAt: now(), state: 'opening' }, a, guidance, true);
    }

    return { ok: true, cwd: s.cwd };
  }

  /** A session that is not about one ticket (planning, a review, an idea). plan: it starts read-only or asks before it writes. */
  async function open(id, cwd, rawPrompt, title, { plan = false } = {}) {
    const prompt = flatPrompt(rawPrompt);

    if (!prompt || prompt.length > 8000) throw httpError(400, 'Prompt must be 1–8000 characters.');
    const a = await requireAgent(id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, randomUUID() + '.prompt');
    writeFileSync(file, prompt);

    try {
      await terminal(cwd, title, ['-PromptFile', file, ...(plan ? ['-PermissionMode', 'plan'] : [])], a);
    } catch (e) {
      rmSync(file, { force: true });
      throw e;
    }
  }

  return { init, options, list, start, resume, open, probe, requireAgent, login, activity, conflict };
}
