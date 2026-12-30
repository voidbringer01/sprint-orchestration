// The demo's stand-in for the GitHub Copilot CLI; it writes only under the demo's folders.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { guideAnswer } from './fake-guide.mjs';
import { standupAnswer } from './fake-standup.mjs';

const sessions = process.env.COPILOT_SESSIONS, args = process.argv.slice(2);
if (process.env.HQ_DEMO_AGENTS !== '1' || !sessions) throw new Error('Start this session through the Sprint HQ demo.');

if (args.includes('--help')) console.log('  --session-id <id>');
else if (args.includes('--silent')) {
  let prompt = '';
  process.stdin.setEncoding('utf8').on('data', d => { prompt += d; }).on('end', () => {
    console.log(standupAnswer(prompt) ?? guideAnswer(prompt) ?? `Simulated Copilot (Sprint HQ demo) read the prompt. It starts: "${prompt.split('\n')[0].slice(0, 160)}"\n\nA real run would answer here.`);
  });
} else interactive();

function interactive() {
  const flag = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const id = flag('--resume') ?? flag('--session-id') ?? randomUUID(), prompt = flag('-i'), folder = join(sessions, id);
  mkdirSync(folder, { recursive: true });
  const line = (type, data) => appendFileSync(join(folder, 'events.jsonl'), JSON.stringify({ type, data, timestamp: new Date().toISOString() }) + '\n');
  let turns = 0;

  console.log('Simulated Copilot · ' + id + '\n' + (prompt ?? 'Resumed'));
  line('session.start', { sessionId: id, context: { cwd: process.cwd() } });

  function respond(text) {
    line('user.message', { content: text });
    turns++;
    setTimeout(() => {
      line('assistant.message', { content: 'Simulated Copilot (Sprint HQ demo) did nothing real.', toolRequests: [] });
      console.log('Demo turn complete. Type a message or /exit.');
    }, 1200);
  }

  if (prompt) respond(prompt);
  const terminal = createInterface({ input: process.stdin });
  terminal.on('line', text => (text === '/exit' ? terminal.close() : respond(text)));
  terminal.on('close', () => line('session.shutdown', { modelMetrics: { 'gpt-5.4': { usage: { inputTokens: 20000 * turns, cacheReadTokens: 15000 * turns, outputTokens: 400 * turns } } } }));
}
