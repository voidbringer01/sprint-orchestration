// Claude Code hook command: tells Sprint HQ about a session event. Usage: node hq-hook.mjs <workspace folder>
// Prints nothing (SessionStart / UserPromptSubmit output would become Claude's context) and always exits 0 (a Stop hook
// exiting 2 would make Claude keep going). Sends only the fields HQ uses, never the prompt.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

try {
  const { url, secret } = JSON.parse(readFileSync(join(process.argv[2], '.config', 'hook.json'), 'utf8'));
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  const p = JSON.parse(input);
  await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, signal: AbortSignal.timeout(1500),
    body: JSON.stringify({ secret, session_id: p.session_id, hook_event_name: p.hook_event_name, notification_type: p.notification_type, message: p.message, source: p.source }),
  });
} catch { /* HQ is not running, or not set up: the session goes on without it */ }
process.exit(0);
