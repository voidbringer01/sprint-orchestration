import { createSentry } from './sentry.mjs';

// A release query returns { rows, partial }. Counts are issue totals, never a derived rate.
export const ERRORS_PORT = ['configured', 'check', 'forRelease'];

export function createErrors({ type, ...options } = {}) {
  return type === 'sentry' ? createSentry(options) : null;
}
