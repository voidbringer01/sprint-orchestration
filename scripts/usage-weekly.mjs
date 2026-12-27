import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { workspaceDir } from '../lib/project.mjs';
import { createEventLog } from '../lib/runtime/events.mjs';

const args = process.argv.slice(2);
const day = args.find(a => a.startsWith('--day='))?.slice(6);
const dir = join(args.find(a => !a.startsWith('--')) || workspaceDir(), 'events', 'usage');
const now = new Date();
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' });
if (day !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day)) throw new Error('Expected a valid --day=YYYY-MM-DD');
// Include the prior UTC evening, then filter by local date across both DST transitions.
const since = new Date(day ? Date.parse(day) - 86400000 : now - 7 * 86400000).toISOString();
console.log('Sprint HQ usage', day ? day + ' Europe/Budapest' : since + ' through ' + now.toISOString());
if (process.env.HQ_USAGE === '0') console.warn('Recording disabled in this environment.');
try {
  if (!(await stat(dir)).isDirectory()) throw new Error();
  const rows = await createEventLog({ dir }).read({ since, limit: Infinity });
  const counts = [];
  for (const workflow of ['task', 'workflow', 'agent', 'standup']) {
    const events = rows.filter(e => e?.workflow === workflow && e.at >= since && e.at <= now.toISOString() &&
      (!day || (Number.isFinite(Date.parse(e.at)) && calendar.format(new Date(e.at)) === day)));
    const count = kind => events.filter(e => e.kind === kind).length;
    if (events.length) counts.push({ workflow, started: count('started'), retries: count('retry'),
      completed: count('completed'), failed: count('failed'), cancelled: count('cancelled') });
  }
  if (counts.length) console.table(counts);
  else console.log('No recorded events in this window. Activity unknown.');
} catch {
  console.warn('Usage log unavailable. Pass the live HQ workspace directory or set HQ_WORKSPACE. Check recording and read access.');
  process.exitCode = 1;
}
