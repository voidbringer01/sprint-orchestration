// What answering a question frees: the tickets downstream of its ticket along the "Blocked by" lines of the plans (pure).
import { keysIn } from './keys.mjs';
import { fullKey } from './project.mjs';

/** "- **Blocked by:** DEMO-12, DEMO-13" at the top of a plan → ['DEMO-12', 'DEMO-13']. */
export const blockedBy = plan => keysIn(Object.entries(plan?.fields ?? {}).find(([k]) => /^blocked by$/i.test(k))?.[1]).map(fullKey);

/** Tickets with plans → for each key, the tickets whose plans say it blocks them. */
export function blockGraph(tickets) {
  const blocks = new Map();
  for (const t of tickets) for (const b of blockedBy(t.plan)) blocks.set(b, [...(blocks.get(b) ?? []), t.key]);
  return blocks;
}

/** The distinct tickets `key` blocks, directly or through others, and each cycle met on the way as [A, B, …, A]. */
export function unblocks(blocks, key) {
  const seen = new Set(), path = [], cycles = [];
  const walk = k => {
    seen.add(k);
    path.push(k);
    for (const next of blocks.get(k) ?? []) {
      const at = path.indexOf(next);
      if (at >= 0) cycles.push([...path.slice(at), next]);
      else if (!seen.has(next)) walk(next);
    }
    path.pop();
  };
  walk(key);
  seen.delete(key);
  return { unblocks: [...seen], cycles };
}
