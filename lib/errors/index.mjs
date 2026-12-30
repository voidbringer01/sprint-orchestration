import { createSentry } from './sentry.mjs';
import { createGrafana } from './grafana.mjs';

// A release query returns { rows, partial }. Counts are issue totals, never a derived rate.
export const ERRORS_PORT = ['configured', 'check', 'forRelease'];
// Production logs. A period is { from, to } in ms.
// recent(period) → { rows: [{ at, service, version, message, stack }], total, columns }, newest first
// counts([{ service, phrases, exception, all }], period) → per entry [[ms of the day, lines]]
// alerts() → [{ id, at, service, title, text }]; restarts(service) → [{ pod, restarts, reason }] or null when it cannot tell
export const LOGS_PORT = ['configured', 'check', 'recent', 'counts', 'alerts', 'restarts'];

export function createErrors({ type, ...options } = {}) {
  return type === 'sentry' ? createSentry(options) : null;
}

export const createLogs = options => createGrafana(options);
