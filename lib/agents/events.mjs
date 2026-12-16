import { readFileSync, writeFileSync } from 'node:fs';

const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const states = new Map([['SessionStart', 'open'], ['UserPromptSubmit', 'working'], ['Stop', 'waiting']]);

// Only SessionStart may bind a launch. A fork or a child turn cannot take it over.
export function recordEvent(path, activity, e) {
  const id = e.session_id;
  const state = states.get(e.hook_event_name);

  if (!state || e.agent_id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return;
  const previous = read(path);

  if (previous ? previous.id !== id : state !== 'open' || !['startup', 'resume'].includes(e.source)) return;
  const at = new Date();
  writeFileSync(path, JSON.stringify({ id, state, at: at.toISOString() }));

  if (state === 'open' || !activity || !/[\\/][a-f0-9-]{36}\.minutes$/i.test(activity)) return;
  const data = read(activity) ?? { minutes: [], prompts: [] };
  const minute = Math.floor(at.getTime() / 60000);

  if (!data.minutes.includes(minute)) data.minutes.push(minute);

  if (state === 'working' && !data.prompts.includes(minute)) data.prompts.push(minute);
  writeFileSync(activity, JSON.stringify(data));
}

export function hookConfig(script) {
  // Quoted executable paths are string expressions in PowerShell. Keep the
  // command name bare and quote just the argument for both Windows shells.
  const node = /^[\w.:/\\-]+$/.test(process.execPath) ? process.execPath : 'node';
  const command = node.replaceAll('\\', '/') + ' "' + script.replaceAll('\\', '/') + '"';

  return { hooks: Object.fromEntries([...states.keys()].map(name => [name, [{ hooks: [{ type: 'command', command }] }]])) };
}
