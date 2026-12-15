// Optional trusted Codex hook. Persist only the HQ launch's root session ID and activity.
import { recordEvent } from '../lib/agents/events.mjs';
import { readFileSync } from 'node:fs';

const path = process.env.HQ_CODEX_EVENT;

if (path && /[\\/][a-f0-9-]{36}\.event$/i.test(path)) {
  try {
    recordEvent(path, process.env.HQ_CODEX_ACTIVITY, JSON.parse(readFileSync(0, 'utf8')));
  } catch { /* telemetry must never block a session */ }
}
