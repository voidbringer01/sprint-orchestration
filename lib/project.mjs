import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const workspaceDir = () => process.env.HQ_WORKSPACE ?? process.env.HQ_DIR ?? join(APP_DIR, 'workspace');
export const configDir = () => join(workspaceDir(), '.config');

export const KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,9}$/;
const DEFAULTS = { featurePrefix: 'feature/', bugPrefix: 'bugfix/', baseBranch: 'develop' };
// One instance config, written only by lib/runtime/container.mjs: ~20 pure helpers and prompt builders read the key and
// prefixes, and threading them through every signature would change no behaviour.
let key = process.env.HQ_PROJECT_KEY ?? 'PROJ';
let branches = { ...DEFAULTS };
let board = { method: 'scrum', keepDoneDays: 14, wipLimit: 3, reviewLimit: 0 };

export const projectKey = () => key;
export const keyNum = k => String(k ?? '').replace(/^[A-Z][A-Z0-9_]*-/, '');
export const isLocalKey = key => /^L\d+$/.test(keyNum(key));
export const fullKey = n => `${key}-${keyNum(n)}`;
export const branchConfig = () => branches;
export const boardConfig = () => board;
export const isKanban = () => board.method === 'kanban';
export const sprintDir = n => (isKanban() ? 'board' : `sprint-${n}`);

export function setInstance(instance = {}) {
  if (instance.projectKey && KEY_PATTERN.test(instance.projectKey)) key = instance.projectKey;
  branches = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, instance[k] || v]));
  const intOr = (v, d) => (Number.isInteger(v) ? v : d);
  board = { method: instance.method === 'kanban' ? 'kanban' : 'scrum', keepDoneDays: intOr(instance.keepDoneDays, 14), wipLimit: intOr(instance.wipLimit, 3), reviewLimit: intOr(instance.reviewLimit, 0) };
}
