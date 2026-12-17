import { isOn } from '../../../public/shell/features.js';

export function handle(req, res, path, ctx) {
  if (req.method !== 'GET' || !path.startsWith('ticket/')) return false;
  if (!isOn(ctx.settings, 'sprint')) return ctx.json(res, 404, { error: 'Development is disabled.' });
  const key = path.slice(7);
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return ctx.json(res, 400, { error: 'Enter a full tracker key.' });
  const sprint = ctx.sprintForKey(key);
  if (!sprint) return ctx.json(res, 404, { error: 'This ticket is not on a local board yet.' });
  ctx.json(res, 200, { sprint, key });
}
