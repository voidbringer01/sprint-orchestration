// Claude Code hooks → live session state. Sessions post their events to POST /api/hooks through scripts/hq-hook.mjs,
// which reads the URL and a secret from .config/hook.json (fresh at every start, so other local processes can't post).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { noteHook } from '../sessions.mjs';

const EVENTS = { SessionStart: 'startup|resume', UserPromptSubmit: null, Notification: null, Stop: null, SessionEnd: null };
const slash = p => p.replace(/\\/g, '/');

export function createHooks({ hq, app, port, claudeOn, httpError }) {
  const secret = randomBytes(32).toString('hex');
  const config = join(hq, '.config');
  const file = join(config, 'claude-hooks.json');
  const script = join(app, 'scripts', 'hq-hook.mjs');
  const command = () => `node "${slash(script)}" "${slash(hq)}"`;
  const settings = () => ({ hooks: Object.fromEntries(Object.entries(EVENTS).map(([event, matcher]) =>
    [event, [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: command(), timeout: 5 }] }]])) });
  const seen = new Set();
  let lastAt = null;

  function writeConfig() {
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'hook.json'), JSON.stringify({ url: `http://127.0.0.1:${port}/api/hooks`, secret }, null, 2));
  }

  function check(given) {
    const a = Buffer.from(String(given ?? '')), b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function receive(body) {
    if (!claudeOn()) return { configured: false };
    if (!check(body.secret)) throw httpError(403, 'Wrong hook secret.');
    const state = noteHook(body);
    if (state) { seen.add(body.session_id); lastAt = new Date().toISOString(); }
    return { ok: true, state };
  }

  const status = () => (claudeOn()
    ? { installed: existsSync(file), file, settings: settings(), command: command(), lastAt, live: seen.size }
    : { configured: false });

  function install() {
    if (!claudeOn()) throw httpError(409, 'Claude sessions are turned off in Settings.');
    // The command runs in Git Bash or PowerShell; these characters mean something inside double quotes in one of them.
    if (/["$`%]/.test(script + hq)) throw httpError(409, `A hook command can't quote " $ \` or % in a path: ${slash(script)}, ${slash(hq)}`);
    writeConfig();
    writeFileSync(file, JSON.stringify(settings(), null, 2));
    return { file };
  }

  return { check, receive, writeConfig, status, install, file };
}
