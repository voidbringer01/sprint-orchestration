import { randomUUID } from 'node:crypto';
import { createEventLog } from './events.mjs';

// Separate from the activity feed. Only fixed categories and a fresh attempt ID cross this boundary.
export function createUsage(dir, enabled = process.env.HQ_USAGE !== '0') {
  const log = createEventLog({ dir });
  let warned = false;
  return (workflow, retry = false) => {
    if (!enabled || !['task', 'workflow', 'agent', 'standup'].includes(workflow)) return;
    const attempt = randomUUID();
    const record = kind => log.append({ kind, workflow, attempt }).catch(() => {
      if (!warned) console.warn('[usage] Could not write local usage events.');
      warned = true;
    });
    record('started');
    if (retry === true) record('retry');
    let ended = false;
    return kind => {
      if (ended || !['completed', 'failed', 'cancelled'].includes(kind)) return;
      ended = true;
      return record(kind);
    };
  };
}
