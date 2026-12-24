import { FEATURE_IDS, agentsOn, isOn } from './features.js';
import { parseHash } from './router.js';

const DEVELOPMENT = ['today', 'sprint', 'agents'];
export const modeOf = s => isOn(s, 'product') ? (isOn(s, 'sprint') ? 'both' : 'product') : (isOn(s, 'sprint') ? 'development' : 'shared');
export const home = mode => mode === 'product' ? '#/product' : '#/today';
export const projectStorage = s => 'hq:' + JSON.stringify([s.workspace, s.instance?.projectKey, s.profile]);

export function navigation(settings, storage) {
  const prefix = projectStorage(settings);
  const mode = modeOf(settings);
  const both = mode === 'both';
  let active = both ? storage.getItem(prefix + ':active') : mode;
  if (both && active !== 'product') active = 'development';
  const allowed = id => id === 'today' ? active !== 'product' : id === 'sprint' ? active === 'development'
    : id === 'agents' ? active === 'development' && agentsOn(settings)
    : id === 'product' ? active === 'product' : !FEATURE_IDS.includes(id) || isOn(settings, id);
  function resume(target = active) {
    if (!both) return home(active);
    const hash = storage.getItem(prefix + ':' + target);
    const { ws, redirect } = parseHash(hash);
    return (target === 'product' ? ws === 'product' : DEVELOPMENT.includes(ws)) ? redirect ?? hash : home(target);
  }
  function enter(hash) {
    const { ws, redirect } = parseHash(hash);
    if (redirect) return false;
    const target = ws === 'product' ? 'product' : DEVELOPMENT.includes(ws) ? 'development' : null;
    if (both && target) active = target;
    if (!allowed(ws)) return false;
    if (both && target) {
      storage.setItem(prefix + ':active', active);
      storage.setItem(prefix + ':' + active, hash);
    }
    return true;
  }
  return { both, allowed, resume, enter, get active() { return active; } };
}
