// Claude Code hooks → live session state. Sessions post their events to POST /api/hooks through scripts/hq-hook.mjs,
// which reads the URL and a secret from .config/hook.json (fresh at every start, so other local processes can't post).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { noteHook } from '../sessions.mjs';

export function createHooks({ hq, port, claudeOn, httpError }) {
  const secret = randomBytes(32).toString('hex');
  const config = join(hq, '.config');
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

  return { check, receive, writeConfig };
}
