import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const workspaceDir = () => process.env.HQ_WORKSPACE ?? process.env.HQ_DIR ?? join(APP_DIR, 'workspace');
export const configDir = () => join(workspaceDir(), '.config');

export const KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,9}$/;
let key = process.env.HQ_PROJECT_KEY ?? 'PROJ';

export const projectKey = () => key;
export function setProjectKey(next) {
  if (next && KEY_PATTERN.test(next)) key = next;
}
export const keyNum = k => String(k ?? '').replace(/^[A-Z][A-Z0-9_]*-/, '');
export const fullKey = n => `${key}-${keyNum(n)}`;

const DEFAULTS = { featurePrefix: 'feature/', bugPrefix: 'bugfix/', baseBranch: 'develop' };
let branches = { ...DEFAULTS };
export const branchConfig = () => branches;

export function applyInstance(instance = {}) {
  setProjectKey(instance.projectKey);
  branches = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, instance[k] || v]));
}
