import { join } from 'node:path';
import { damaged, readJson, writeJson } from './json-file.mjs';
import { DEFAULT_TRACKER, TRACKERS, trackerTokenName } from './tracker/index.mjs';
import { FEATURE_IDS, enabled, budgetSteps } from '../public/shell/features.js';
import { configDir, KEY_PATTERN } from './project.mjs';
import { parseSlots } from './capacity.mjs';

export const settingsFile = () => process.env.HQ_SETTINGS ?? join(configDir(), 'settings.json');

export const INSTANCE_FIELDS = {
  name: v => String(v).trim().slice(0, 60),
  projectKey: v => {
    const k = String(v).trim().toUpperCase();
    if (!KEY_PATTERN.test(k)) throw bad('Project key: 1–10 capital letters or digits, starting with a letter (e.g. PROJ).');
    return k;
  },
  baseBranch: v => branchName(v, 'Base branch'),
  featurePrefix: v => branchName(v, 'Feature branch prefix'),
  bugPrefix: v => branchName(v, 'Bug branch prefix'),
  reposRoot: v => folder(v, 'Repos folder'),
  worktreesRoot: v => folder(v, 'Worktrees folder'),
  gitWorkspace: v => {
    const w = String(v).trim();
    if (w && !/^[\w.-]{1,100}$/.test(w)) throw bad('Git workspace: letters, digits, dot, dash or underscore.');
    return w;
  },
  method: v => {
    const m = String(v).trim() || 'scrum';
    if (!['scrum', 'kanban'].includes(m)) throw bad('Method: scrum or kanban.');
    return m;
  },
  keepDoneDays: v => {
    const d = String(v).trim() === '' ? 14 : Number(v);
    if (!Number.isInteger(d) || d < 0 || d > 365) throw bad('Keep done tickets: a whole number of days, 0–365 (0 keeps them all).');
    return d;
  },
  wipLimit: v => {
    const n = String(v).trim() === '' ? 3 : Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 50) throw bad('Work in progress limit: a whole number, 0–50 (0 turns it off).');
    return n;
  },
  reviewLimit: v => {
    const n = String(v).trim() === '' ? 0 : Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 50) throw bad('Review limit: a whole number, 0–50 (0 turns it off).');
    return n;
  },
  reviewSlots: v => {
    const s = String(v).trim();
    try { parseSlots(s); } catch (e) { throw bad(e.message); }
    return s;
  },
  onboarded: v => v === true,
};

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = message => Object.assign(new Error(message), { status: 400 });
const branchName = (v, label) => {
  const b = String(v).trim();
  if (b && !/^[\w./-]{1,60}$/.test(b)) throw bad(`${label}: letters, digits and . / - _ only.`);
  return b;
};
const folder = (v, label) => {
  const p = String(v).trim();
  if (p && !/^([a-z]:[\\/]|\/)/i.test(p)) throw bad(`${label} must be an absolute path.`);
  return p.replace(/[\\/]+$/, '');
};

function readFile(file) {
  const raw = readJson(file, {});
  if (!isObject(raw)) throw damaged(file);
  const instance = isObject(raw.instance) ? raw.instance : {};
  if (isObject(raw.profiles) && Object.keys(raw.profiles).length) {
    return { instance, profile: raw.profiles[raw.profile] ? raw.profile : Object.keys(raw.profiles)[0], profiles: raw.profiles };
  }
  return { instance, profile: 'default', profiles: { default: { name: 'Default', features: {}, workspaces: {} } } };
}

const features = raw => Object.fromEntries(FEATURE_IDS.map(id => [id, enabled(raw, id)]));

function effective(f) {
  const p = f.profiles[f.profile];
  return {
    instance: f.instance,
    workspaces: isObject(p.workspaces) ? p.workspaces : {},
    features: features(p.features),
    profile: f.profile,
    profiles: Object.entries(f.profiles).map(([id, x]) => ({ id, name: x.name ?? id })),
  };
}

const lastRead = new Map(); // file -> its settings when they last could be read

/** A file that cannot be read while HQ runs, e.g. half saved by an editor, must not bring back the default switches and budgets. */
export function loadSettings(file = settingsFile()) {
  try {
    const s = effective(readFile(file));
    lastRead.set(file, s);
    return s;
  } catch (e) {
    if (lastRead.has(file)) return lastRead.get(file);
    throw e;
  }
}

export function mergeSettings(current, patch) {
  const next = { ...current, workspaces: { ...current.workspaces }, features: { ...current.features } };
  if (patch.workspaces !== undefined) {
    if (!isObject(patch.workspaces)) throw bad('workspaces must be an object.');
    for (const [id, value] of Object.entries(patch.workspaces)) {
      if (!/^[a-z]+$/.test(id) || !isObject(value)) throw bad(`workspaces.${id} must be an object.`);
      if (id === 'budgets') for (const limits of Object.values(value)) {
        if (limits === null) continue;
        if (!isObject(limits) || Object.entries(limits).some(([key, n]) =>
          (key !== 'ticketUsd' && !Object.hasOwn(budgetSteps, key)) || !Number.isFinite(n) || n < 0))
          throw bad('Use a non-negative dollar amount for each ticket or step limit.');
      }
      next.workspaces[id] = Object.fromEntries(Object.entries({ ...next.workspaces[id], ...value }).filter(([, v]) => v !== null));
    }
  }
  if (patch.features !== undefined) {
    if (!isObject(patch.features)) throw bad('features must be an object.');
    for (const [id, on] of Object.entries(patch.features)) {
      if (!FEATURE_IDS.includes(id) || typeof on !== 'boolean') throw bad(`features.${id} must be a known feature set to true or false.`);
      next.features[id] = on;
    }
  }
  return next;
}

export function mergeInstance(current, patch) {
  if (!isObject(patch)) throw bad('instance must be an object.');
  const next = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (!INSTANCE_FIELDS[k]) throw bad(`instance.${k} is not a setting.`);
    next[k] = INSTANCE_FIELDS[k](v ?? '');
  }
  return next;
}

const profileName = name => {
  const n = String(name ?? '').trim();
  if (!n || n.length > 40) throw bad('A profile needs a name of 1–40 characters.');
  return n;
};

function applyProfileOps(f, patch) {
  if (patch.profile !== undefined) {
    if (!f.profiles[patch.profile]) throw bad(`No profile "${patch.profile}".`);
    f.profile = patch.profile;
  }
  if (patch.newProfile !== undefined) {
    const name = profileName(patch.newProfile);
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'profile';
    let id = base;
    for (let i = 2; f.profiles[id]; i++) id = `${base}-${i}`;
    f.profiles[id] = { ...structuredClone(f.profiles[f.profile]), name };
    f.profile = id;
  }
  if (patch.renameProfile !== undefined) f.profiles[f.profile].name = profileName(patch.renameProfile);
  if (patch.deleteProfile !== undefined) {
    if (!f.profiles[patch.deleteProfile]) throw bad(`No profile "${patch.deleteProfile}".`);
    if (Object.keys(f.profiles).length === 1) throw bad('The last profile cannot be deleted.');
    delete f.profiles[patch.deleteProfile];
    if (f.profile === patch.deleteProfile) f.profile = Object.keys(f.profiles)[0];
  }
}

export function trackerTokenSaved(name) {
  const tracker = loadSettings().workspaces.tracker;
  if (tracker?.needsToken && trackerTokenName(tracker.type) === name) saveSettings({}, undefined, name);
}

export function saveSettings(patch, file = settingsFile(), savedToken = null) {
  const f = readFile(file);
  if (patch.instance !== undefined) f.instance = mergeInstance(f.instance, patch.instance);
  applyProfileOps(f, patch);
  const active = f.profiles[f.profile];
  const next = mergeSettings({ workspaces: isObject(active.workspaces) ? active.workspaces : {}, features: isObject(active.features) ? active.features : {} }, patch);
  const api = next.workspaces.github?.api;
  if (api && (typeof api !== 'string' || !/^https:\/\/[^/?#@\\\s]+(?:\/api\/v3)?\/?$/i.test(api) || !URL.canParse(api))) throw bad('Enter an HTTPS GitHub API URL, e.g. https://github.example.com/api/v3.');
  const tracker = next.workspaces.tracker;
  if (tracker && (active.workspaces?.tracker?.type ?? DEFAULT_TRACKER) !== (tracker.type ?? DEFAULT_TRACKER)) {
    tracker.needsToken = true;
    for (const field of ['url', 'user', 'board', 'access']) if (!Object.hasOwn(patch.workspaces.tracker, field)) delete tracker[field];
  }
  if (tracker) {
    if (tracker.url !== active.workspaces?.tracker?.url && !Object.hasOwn(patch.workspaces.tracker, 'access')) delete tracker.access;
    const error = tracker.url && TRACKERS[tracker.type ?? DEFAULT_TRACKER]?.validateUrl?.(tracker.url);
    if (error) throw bad(error);
    if (active.workspaces?.tracker?.needsToken) tracker.needsToken = true;
    if (savedToken === trackerTokenName(tracker.type)) delete tracker.needsToken;
  }
  f.profiles[f.profile] = { name: active.name ?? f.profile, features: next.features, workspaces: next.workspaces };
  writeJson(file, f);
  return effective(f);
}
