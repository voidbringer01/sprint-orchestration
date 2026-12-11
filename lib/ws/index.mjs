import * as today from './today/routes.mjs';
import * as sprint from './sprint/routes.mjs';
import * as notes from './notes/routes.mjs';
import { isOn } from '../../public/shell/features.js';

export const WORKSPACES = { sprint, notes };

export const todayFor = (ctx, ms) => today.aggregate(Object.fromEntries(Object.entries(WORKSPACES).filter(([id]) => isOn(ctx.settings, id))), ctx, ms);

export function match(path, workspaces = WORKSPACES) {
  const m = /^\/api\/([a-z]+)\/(.*)$/.exec(path);
  return m && Object.hasOwn(workspaces, m[1]) ? { id: m[1], mod: workspaces[m[1]], subpath: m[2] } : null;
}

export async function dispatch(req, res, path, ctx, workspaces = WORKSPACES) {
  const hit = match(path, workspaces);
  if (!hit) return null;
  if (ctx.settings && !isOn(ctx.settings, hit.id)) { ctx.json(res, 404, { error: `${hit.id} is turned off in Settings.`, disabled: true }); return true; }
  return (await hit.mod.handle(req, res, hit.subpath, { ...ctx, workspace: hit.id })) !== false;
}
