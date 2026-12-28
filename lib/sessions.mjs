// Session transcripts of the agents, read-only: Claude Code (~/.claude/projects/<cwd-slug>/<session>.jsonl),
// Codex (~/.codex/sessions/<y>/<m>/<d>/rollout-<time>-<session>.jsonl) and Copilot (~/.copilot/session-state/<session>/events.jsonl).
import { readdirSync, statSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { keysIn, leadingKey } from './keys.mjs';
import { usdOf } from './prices.mjs';

export const ROOTS = {
  claude: process.env.CLAUDE_PROJECTS ?? join(homedir(), '.claude', 'projects'),
  codex: process.env.CODEX_SESSIONS ?? join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions'),
  copilot: process.env.COPILOT_SESSIONS ?? join(homedir(), '.copilot', 'session-state'),
};
/** Copilot cannot run without saving a session: HQ gives its background runs IDs with this prefix, and no list shows them. */
export const RUN_PREFIX = '00000000-';

const folders = dir => { try { return readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; } };
const jsonlIn = dir => { try { return readdirSync(dir).filter(f => f.endsWith('.jsonl')); } catch { return []; } };
const FILES = {
  claude: root => folders(root).flatMap(d => jsonlIn(join(root, d)).map(f => ({ path: join(root, d, f), id: f.slice(0, -6), sub: join(root, d, f.slice(0, -6), 'subagents') }))),
  codex: root => folders(root).flatMap(y => folders(join(root, y)).flatMap(m => folders(join(root, y, m)).flatMap(d =>
    jsonlIn(join(root, y, m, d)).map(f => ({ path: join(root, y, m, d, f), id: f.slice(-42, -6) }))))),
  copilot: root => folders(root).filter(id => !id.startsWith(RUN_PREFIX)).map(id => ({ path: join(root, id, 'events.jsonl'), id })),
};
const filesOf = agents => agents.flatMap(agent => FILES[agent](ROOTS[agent]).map(f => ({ ...f, agent })));
const cache = new Map(); // file -> { mtimeMs, size, session }
const norm = p => String(p ?? '').replace(/[\\/]+/g, '/').toLowerCase(); // also folds JSON-escaped "\\\\"

const BUILD = /BUILD (SUCCESS|FAILURE|SUCCESSFUL|FAILED)\b/g; // Maven, Gradle
const resultText = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : '');

const TEXT_MAX = 65536, TEXT_TAIL = 1 << 20;
const turnText = o => {
  if (o.isSidechain || o.isMeta || o.isCompactSummary || (o.type !== 'user' && o.type !== 'assistant')) return '';
  const text = resultText(o.message?.content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  return text.startsWith('<') ? '' : text;
};
// Appending builds a rope; trimming only past twice the limit keeps the copies linear in the transcript.
function addText(state, text) {
  if (!text) return;
  state.text += '\n' + text;
  if (state.text.length > 2 * TEXT_MAX) state.text = state.text.slice(-TEXT_MAX);
}

function tailText(path, end, agent) {
  const state = { ...newParse('', agent), text: '' };
  feed(state, readLines(path, Math.max(0, end - TEXT_TAIL), end).text);
  return state.text;
}

const newParse = (id, agent = 'claude') => ({
  agent,
  text: null, // the conversation, kept only once a search asked for this session
  s: { agent, id, parent: null, title: null, cwd: null, gitBranch: null, entrypoint: null, firstPrompt: null, lastPrompt: null,
    lastText: null, startedAt: null, lastAt: null, files: new Set(), turn: null, pendingTool: null, lastBuild: null, usage: {}, models: new Set(),
    minutes: new Set(), prompts: new Set() }, // whole minutes since 1970: when the transcript has a line, when you typed a prompt
  pending: new Map(), // tool_use id -> tool name
  messages: new Set(), // assistant message ids already counted: each content block repeats the message's usage
  commands: new Map(), // tool_use id -> shell command
});
const summary = ({ s, pending }) => ({ ...s, files: [...s.files], models: [...s.models], pendingTool: s.turn === 'tool' ? [...pending.values()].at(-1) : null });

/**
 * One transcript → summary. Pure; `text` is the whole .jsonl file.
 * turn: 'ended' (last turn finished, or was interrupted) | 'tool' (a tool call has no result yet) | 'running'.
 */
export const parseSession = (text, id, agent) => summary(feed(newParse(id, agent), text));

/** Adds transcript lines to a parse; transcripts only grow, so a big live one is read once, then by its new lines. */
function feed(state, text) {
  const { s } = state;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; } // a line can be half-written while the session runs
    if (!o) continue;
    const minute = Math.floor(Date.parse(o.timestamp) / 60_000);
    if (o.timestamp) {
      s.minutes.add(minute);
      if (!s.startedAt || o.timestamp < s.startedAt) s.startedAt = o.timestamp;
      if (!s.lastAt || o.timestamp > s.lastAt) s.lastAt = o.timestamp;
    }
    LINE[state.agent](state, o, minute);
  }
  return state;
}

function claudeLine(state, o, minute) {
  const { s, pending, commands, messages } = state;
  const u = o.type === 'assistant' && o.message?.usage;
  if (u && o.timestamp && !messages.has(o.message.id)) {
    if (o.message.id) messages.add(o.message.id);
    if (o.message.model && !o.message.model.startsWith('<')) s.models.add(o.message.model); // <synthetic>: lines Claude Code writes itself
    const tokens = {
      input: u.input_tokens ?? 0, output: u.output_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0,
    };
    addUsage(s.usage, new Date(o.timestamp).toLocaleDateString('sv-SE'), {
      ...tokens, usd: usdOf(o.message.model, { ...tokens, cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens ?? 0 }),
    });
  }
  if (o.isSidechain) return; // subagent traffic
  if (state.text != null) addText(state, turnText(o));
  if (o.cwd) s.cwd = o.cwd;
  if (o.gitBranch) s.gitBranch = o.gitBranch;
  if (o.entrypoint) s.entrypoint = o.entrypoint;
  if (o.type === 'custom-title' && o.customTitle) s.title = o.customTitle;
  if (o.type === 'user' && !o.isMeta) {
    const c = o.message?.content;
    const results = Array.isArray(c) ? c.filter(b => b.type === 'tool_result') : [];
    for (const r of results) {
      pending.delete(r.tool_use_id);
      noteBuild(s, resultText(r.content), o.timestamp, commands.get(r.tool_use_id));
    }
    const raw = typeof c === 'string' ? c : !results.length ? resultText(c) : '';
    const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim(); // app-injected context
    if (text.trim() && !text.trimStart().startsWith('<')) { s.firstPrompt ??= text; s.lastPrompt = text; if (o.timestamp && !o.isCompactSummary) s.prompts.add(minute); }
    s.turn = pending.size ? 'tool' : 'running';
    if (/\[Request interrupted by user/.test(resultText(c))) { pending.clear(); s.turn = 'ended'; }
  }
  if (o.type === 'assistant') {
    for (const b of o.message?.content ?? []) {
      if (b.type === 'text' && b.text?.trim()) s.lastText = b.text;
      if (b.type !== 'tool_use') continue;
      pending.set(b.id, b.name);
      if (typeof b.input?.command === 'string') commands.set(b.id, b.input.command);
      const fp = b.input?.file_path ?? b.input?.notebook_path;
      if (fp) s.files.add(fp);
      // Shell commands that work in a ticket worktree by absolute path (e.g. git -C …\_worktrees\PROJ-4094-api).
      if (typeof b.input?.command === 'string')
        addPaths(s, b.input.command);
    }
    s.turn = o.message?.stop_reason === 'end_turn' ? 'ended' : pending.size ? 'tool' : 'running';
  }
}

function addPaths(s, command) {
  for (const m of command.matchAll(/[A-Za-z]:[\\/][^\s"'`;|&<>]*[A-Z][A-Z0-9_]*-L?\d+[^\s"'`;|&<>]*/g)) s.files.add(m[0]);
}

function noteBuild(s, output, at, command) {
  const m = [...output.matchAll(BUILD)].at(-1); // last one = the reactor summary
  if (m) s.lastBuild = { ok: m[1].startsWith('SUCCESS'), at: at ?? null, command: command ?? null };
}

function addPrompt(state, raw, minute) {
  const { s } = state, text = String(raw ?? '').trim();
  s.turn = 'running';
  if (!text || text.startsWith('<')) return;
  s.firstPrompt ??= text;
  s.lastPrompt = text;
  s.prompts.add(minute);
  if (state.text != null) addText(state, text);
}

function addReply(state, text) {
  if (!text?.trim()) return;
  state.s.lastText = text;
  if (state.text != null) addText(state, text);
}

function endTurn({ s, pending }) {
  pending.clear();
  s.turn = 'ended';
}

const dayOf = o => new Date(o.timestamp).toLocaleDateString('sv-SE');

function codexLine(state, o, minute) {
  const { s, pending } = state, p = o.payload ?? {};
  // A fork repeats the first lines of the session it came from.
  if (o.type === 'session_meta' && !s.cwd) {
    s.cwd = p.cwd;
    s.gitBranch = p.git?.branch ?? null;
    s.parent = p.parent_thread_id ?? null;
    s.entrypoint = /desktop/i.test(p.originator) ? 'desktop' : typeof p.source === 'string' ? p.source : null;
  }
  if (o.type === 'turn_context') {
    if (p.model) s.models.add(state.model = p.model);
    if (p.cwd) s.cwd = p.cwd;
  }
  if (o.type === 'response_item') {
    if (/^(function|custom_tool)_call$/.test(p.type)) { pending.set(p.call_id, p.name); s.turn = 'tool'; }
    if (/^(function|custom_tool)_call_output$/.test(p.type)) { pending.delete(p.call_id); s.turn = pending.size ? 'tool' : 'running'; }
  }
  if (o.type !== 'event_msg') return;
  const item = p.item ?? {}, text = item.content?.map?.(c => c.text ?? '').join('\n');
  if (p.type === 'user_message') addPrompt(state, p.message, minute);
  if (item.type === 'UserMessage') addPrompt(state, text, minute);
  if (p.type === 'agent_message') addReply(state, p.message);
  if (item.type === 'AgentMessage') addReply(state, text);
  if (item.type === 'FileChange') for (const f of Object.keys(item.changes ?? {})) s.files.add(f);
  if (item.type === 'CommandExecution') {
    const command = [item.command ?? []].flat().at(-1) ?? '';
    addPaths(s, command);
    noteBuild(s, item.aggregated_output ?? '', o.timestamp, command);
  }
  if (p.type === 'task_started') s.turn = 'running';
  if (p.type === 'task_complete' || p.type === 'turn_aborted') endTurn(state);
  const total = p.type === 'token_count' && p.info?.total_token_usage;
  if (total) {
    // Each line has the total so far, and the same total can come twice.
    const last = total.total_tokens >= (state.total?.total_tokens ?? 0) ? state.total : null;
    const since = k => (total[k] ?? 0) - (last?.[k] ?? 0);
    const cacheRead = since('cached_input_tokens'), cacheWrite = since('cache_write_input_tokens');
    const tokens = { input: since('input_tokens') - cacheRead - cacheWrite, output: since('output_tokens'), cacheWrite, cacheRead };
    state.total = total;
    if (total.total_tokens !== last?.total_tokens) addUsage(s.usage, dayOf(o), { ...tokens, usd: usdOf(state.model, tokens) });
  }
}

function copilotLine(state, o, minute) {
  const { s, pending, commands } = state, d = o.data ?? {};
  if (o.type === 'session.start' || o.type === 'session.resume') {
    s.cwd = d.context?.cwd ?? s.cwd;
    s.gitBranch = d.context?.branch ?? s.gitBranch;
  }
  if (o.type === 'session.title_changed' && d.title) s.title = d.title;
  if (o.type === 'session.shutdown') {
    for (const [model, { usage: u = {} }] of Object.entries(d.modelMetrics ?? {})) {
      s.models.add(model);
      const cacheRead = u.cacheReadTokens ?? 0, cacheWrite = u.cacheWriteTokens ?? 0;
      const tokens = { input: Math.max(0, (u.inputTokens ?? 0) - cacheRead - cacheWrite), output: u.outputTokens ?? 0, cacheWrite, cacheRead };
      addUsage(s.usage, dayOf(o), { ...tokens, usd: usdOf(model, tokens) });
    }
  }
  if (o.agentId || d.parentToolCallId) return; // subagent traffic
  if (o.type === 'user.message') addPrompt(state, d.content, minute);
  if (o.type === 'assistant.message') {
    addReply(state, d.content);
    if (!d.toolRequests?.length) endTurn(state);
  }
  if (o.type === 'tool.execution_start') {
    pending.set(d.toolCallId, d.toolName);
    s.turn = 'tool';
    const { command, path } = d.arguments ?? {};
    if (typeof command === 'string') { commands.set(d.toolCallId, command); addPaths(s, command); }
    if (typeof path === 'string' && /^(edit|create)$/.test(d.toolName)) s.files.add(path);
  }
  if (o.type === 'tool.execution_complete') {
    pending.delete(d.toolCallId);
    s.turn = pending.size ? 'tool' : 'running';
    noteBuild(s, String(d.result?.content ?? ''), o.timestamp, commands.get(d.toolCallId));
  }
  if (o.type === 'abort' || o.type === 'session.error') endTurn(state);
}

const LINE = { claude: claudeLine, codex: codexLine, copilot: copilotLine };

const USAGE_KEYS = ['input', 'output', 'cacheWrite', 'cacheRead'];
/** Adds token counts to `into[day]`; into = { 'YYYY-MM-DD': { input, output, cacheWrite, cacheRead, usd? } }, usd ≈ at API list prices. */
export function addUsage(into, day, u) {
  const d = (into[day] ??= { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
  for (const k of USAGE_KEYS) d[k] += u[k] ?? 0;
  if (u.usd) d.usd = (d.usd ?? 0) + u.usd;
  return into;
}
/** Per-day usage summed over several sessions / subagents, days >= sinceDay only (YYYY-MM-DD, or '' for all). */
export function sumUsage(list, sinceDay = '') {
  const out = {};
  for (const usage of list) for (const [day, u] of Object.entries(usage ?? {})) if (day >= sinceDay) addUsage(out, day, u);
  return out;
}
/** One total over all days, plus `total` = every token the model read or wrote, and `usd` ≈ what they cost. */
export function usageTotal(usage) {
  const t = Object.values(usage ?? {}).reduce((a, u) => addUsage(a, 'all', u), {}).all ?? { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  return { ...t, total: USAGE_KEYS.reduce((a, k) => a + t[k], 0), usd: t.usd ?? 0 };
}

const subCache = new Map(); // subagent transcript -> { mtimeMs, size, usage }
/** Token usage of a session's subagents (<project>/<session id>/subagents/**.jsonl); they bill to the session. */
function subagentUsage(dir) {
  let files;
  try { files = readdirSync(dir, { recursive: true }).filter(f => String(f).endsWith('.jsonl')); } catch { return []; }
  return files.map(f => {
    const p = join(dir, String(f));
    let st;
    try { st = statSync(p); } catch { return {}; }
    const c = subCache.get(p);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.usage;
    if (warming) return c?.usage ?? {};
    const usage = feed(newParse(''), readFileSync(p, 'utf8')).s.usage;
    subCache.set(p, { mtimeMs: st.mtimeMs, size: st.size, usage });
    return usage;
  });
}

/** Whole lines of `path` from byte `from` on (a line still being written waits for the next read). */
function readLines(path, from, size) {
  const buf = Buffer.alloc(size - from);
  const fd = openSync(path, 'r');
  try { readSync(fd, buf, 0, buf.length, from); } finally { closeSync(fd); }
  let end = buf.lastIndexOf(0x0a) + 1;
  try { JSON.parse(buf.subarray(end).toString('utf8')); end = buf.length; } catch { /* unfinished line: next time */ }
  return { text: buf.subarray(0, end).toString('utf8'), next: from + end };
}

const QUIET_MS = 2 * 60_000;      // no transcript write for this long = not working right now
const WAITING_MS = 12 * 3600_000; // a finished turn older than this is just done, not waiting
const LIVE_MS = 30 * 60_000;      // a turn a hook started may stay quiet this long (a long build); after that it may have died without SessionEnd

const hooks = new Map();

function hookToState({ hook_event_name: event, notification_type: type, message }) {
  if (event === 'Stop') return 'waiting';
  if (event === 'UserPromptSubmit') return 'working';
  if (event === 'SessionEnd') return 'idle';
  if (event !== 'Notification') return null;
  if (type === 'permission_prompt' || type === 'elicitation_dialog' || (!type && /permission/i.test(message))) return 'approval';
  if (type === 'idle_prompt' || (!type && /waiting for your input/i.test(message))) return 'waiting';
  return null;
}

/** A Claude Code hook event → the session's live state, or null when the event says nothing about it. */
export function noteHook(p, at = Date.now()) {
  if (!/^[\w-]{1,64}$/.test(p?.session_id ?? '') || typeof p.hook_event_name !== 'string') return null;
  const state = hookToState(p);
  if (!state) return null;
  for (const [id, h] of hooks) if (at - h.at > WAITING_MS) hooks.delete(id);
  hooks.set(p.session_id, { state, at, event: p.hook_event_name, message: typeof p.message === 'string' ? p.message.slice(0, 300) : null });
  return state;
}
export const hookState = id => hooks.get(id);

/**
 * The state a hook event decides, or null when the transcript decides. A turn a hook started stays 'working' through
 * quiet tool calls for up to LIVE_MS. A permission prompt counts for QUIET_MS only: no hook fires when it is answered.
 */
export function liveState(s, now = Date.now(), hook = hooks.get(s.id)) {
  if (!hook) return null;
  const lastAt = Date.parse(s.lastAt);
  if (hook.state === 'working') {
    const turnOpen = hook.at >= lastAt || s.turn !== 'ended';
    return turnOpen && now - Math.max(hook.at, lastAt) < LIVE_MS ? 'working' : null;
  }
  if (hook.at < lastAt) return null;
  return now - hook.at < (hook.state === 'approval' ? QUIET_MS : WAITING_MS) ? hook.state : null;
}

/**
 * 'working' | 'waiting' (turn finished: your move) | 'approval' (a permission prompt) | 'idle'.
 * liveState decides when it can; otherwise 'approval' is inferred from a tool call quiet for 2+ min.
 */
export function sessionState(s, now = Date.now(), hook = hooks.get(s.id)) {
  const live = liveState(s, now, hook);
  if (live) return live;
  const quiet = now - Date.parse(s.lastAt);
  if (!(quiet < WAITING_MS)) return 'idle';
  if (s.turn === 'ended') return 'waiting';
  // Codex tool calls can run silently. Only the launch's permission hook can signal approval.
  if (s.agent === 'codex' && s.turn === 'tool') return quiet < LIVE_MS ? 'working' : 'idle';
  if (quiet < QUIET_MS) return 'working';
  return s.turn === 'tool' ? 'approval' : 'idle';
}

/**
 * Ticket keys a session works on, with the reason. Mentions alone don't count (planning sessions mention
 * every ticket); title, branch, cwd, and files touched outside the HQ folder do.
 */
export function sessionKeys(s, hqDir) {
  const hq = norm(hqDir);
  const keys = new Map();
  const add = (nums, why) => { for (const k of nums) if (!keys.has(k)) keys.set(k, why); };
  add(keysIn(s.title), 'title');
  // Sessions started from the app open with "<PROJECT>-<key>: …" (a prompt that only mentions a key doesn't count).
  add([leadingKey(s.firstPrompt)].filter(Boolean), 'prompt');
  add(keysIn(s.gitBranch), 'branch');
  if (!norm(s.cwd).startsWith(hq)) add(keysIn(s.cwd), 'folder');
  for (const f of s.files) if (!norm(f).startsWith(hq)) add(keysIn(f), 'edits');
  return keys;
}

/** Sessions whose transcript changed since `sinceMs`, parsed once per file version. */
export function listSessions(sinceMs, { includeText = false, deadline = Infinity, agents = Object.keys(ROOTS) } = {}) {
  const out = [];
  for (const { agent, path: p, id, sub } of filesOf(agents)) {
    if (Date.now() >= deadline) return out;
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.mtimeMs < sinceMs) continue;
    let c = cache.get(p);
    if (warming && !c) continue;
    if (!warming && (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size)) {
      if (!c || st.size < c.offset) c = { offset: 0, parse: newParse(id, agent) }; // new, or rewritten shorter
      const { text, next } = readLines(p, c.offset, st.size);
      feed(c.parse, text);
      c = { ...c, mtimeMs: st.mtimeMs, size: st.size, offset: next, session: summary(c.parse) };
      cache.set(p, c);
    }
    if (includeText) {
      const { title, lastAt, parent } = c.session;
      const text = () => { const now = cache.get(p) ?? c; return (now.parse.text ??= tailText(p, now.offset, agent)).slice(-TEXT_MAX); };
      if (!parent && Date.parse(lastAt) >= sinceMs) out.push({ agent, id, title, lastAt, text });
      continue;
    }
    // Listing every session's subagents folder on each call cost seconds; redo it when the transcript moves, or after a minute.
    if (sub && (warming || c.usageOf !== st.mtimeMs || Date.now() - c.usageAt > 60_000)) {
      c.session.usage = sumUsage([c.parse.s.usage, ...subagentUsage(sub)]);
      Object.assign(c, { usageOf: warming ? null : st.mtimeMs, usageAt: Date.now() });
    }
    if (c.session.lastAt && Date.parse(c.session.lastAt) >= sinceMs) out.push(c.session);
  }
  return billToParents(out);
}

/** A Codex subagent has a transcript of its own: its tokens count for the session that started it. */
function billToParents(list) {
  const children = Map.groupBy(list.filter(s => s.parent), s => s.parent);
  if (!children.size) return list;
  const all = s => [s.usage, ...(children.get(s.id) ?? []).flatMap(all)];
  return list.filter(s => !s.parent).map(s => (children.has(s.id) ? { ...s, usage: sumUsage(all(s)) } : s));
}

const CHUNK = 4 << 20;
const tick = () => new Promise(r => setImmediate(r));
let warming = null;

/** Reads `path` from byte c.offset to `size` in chunks, yielding between them; same rules as readLines. */
async function feedAsync(c, path, size) {
  const fh = await open(path, 'r');
  try {
    let want = CHUNK;
    while (c.offset < size) {
      const buf = Buffer.alloc(Math.min(want, size - c.offset));
      const { bytesRead } = await fh.read(buf, 0, buf.length, c.offset);
      const part = buf.subarray(0, bytesRead);
      let end = part.lastIndexOf(0x0a) + 1;
      if (c.offset + bytesRead >= size) { try { JSON.parse(part.subarray(end).toString('utf8')); end = part.length; } catch { /* unfinished line: next time */ } }
      if (!end) { if (c.offset + bytesRead >= size) break; want *= 2; continue; }
      feed(c.parse, part.subarray(0, end).toString('utf8'));
      c.offset += end;
      want = CHUNK;
      await tick();
    }
  } finally { await fh.close(); }
}

async function subagentUsageAsync(dir) {
  let files;
  try { files = (await readdir(dir, { recursive: true })).filter(f => String(f).endsWith('.jsonl')); } catch { return; }
  for (const f of files) {
    const p = join(dir, String(f));
    let st;
    try { st = await stat(p); } catch { continue; }
    const c = subCache.get(p);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) continue;
    const parse = { offset: 0, parse: newParse('') };
    await feedAsync(parse, p, st.size);
    subCache.set(p, { mtimeMs: st.mtimeMs, size: st.size, usage: parse.parse.s.usage });
  }
}

/**
 * Reads every transcript changed since `sinceMs` without blocking the server (1 GB takes ~20 s of parsing).
 * Until it finishes, listSessions answers from what is already read instead of reading synchronously.
 */
export function warmSessions(sinceMs, agents = Object.keys(ROOTS)) {
  return warming ??= (async () => {
    for (const { agent, path: p, id, sub } of filesOf(agents)) {
      let st;
      try { st = await stat(p); } catch { continue; }
      if (st.mtimeMs < sinceMs || cache.has(p)) continue;
      const c = { offset: 0, parse: newParse(id, agent) };
      await feedAsync(c, p, st.size);
      cache.set(p, { ...c, mtimeMs: st.mtimeMs, size: st.size, session: summary(c.parse) });
      if (sub) await subagentUsageAsync(sub);
    }
  })().finally(() => { warming = null; });
}
