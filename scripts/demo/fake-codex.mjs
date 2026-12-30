// The demo's stand-in for the Codex CLI; it writes only under the demo's folders.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { guideAnswer } from './fake-guide.mjs';
import { standupAnswer } from './fake-standup.mjs';

const file = process.env.HQ_CODEX_EVENT, sessions = process.env.CODEX_SESSIONS, args = process.argv.slice(2);
if (process.env.HQ_DEMO_AGENTS !== '1' || !sessions) throw new Error('Start this session through the Sprint HQ demo.');

if (args[0] === 'exec') {
  let prompt = '';
  process.stdin.setEncoding('utf8').on('data', d => { prompt += d; }).on('end', () => {
    const text = standupAnswer(prompt) ?? guideAnswer(prompt) ?? `Simulated Codex (Sprint HQ demo) read the prompt. It starts: "${prompt.split('\n')[0].slice(0, 160)}"\n\nA real run would answer here.`;
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 0, output_tokens: 80 } }));
  });
} else interactive();

function interactive() {
  const resumed = args.at(-2) === 'resume', id = resumed ? args.at(-1) : randomUUID();
  const at = () => new Date().toISOString();
  const status = state => file && writeFileSync(file, JSON.stringify({ state, id, at: at() }));
  const folder = join(sessions, ...at().slice(0, 10).split('-')), transcript = join(folder, `rollout-${at().slice(0, 19).replaceAll(':', '-')}-${id}.jsonl`);
  mkdirSync(folder, { recursive: true });
  const line = (type, payload) => appendFileSync(transcript, JSON.stringify({ timestamp: at(), type, payload }) + '\n');
  const item = (type, text) => line('event_msg', { type: 'item_completed', item: { type, content: [{ type: 'text', text }] } });
  let turns = 0;

  console.log('Simulated Codex · ' + id + '\n' + (resumed ? 'Resumed' : args.at(-1)));
  line('session_meta', { id, cwd: process.cwd(), originator: 'codex_cli_rs', source: 'cli' });
  line('turn_context', { cwd: process.cwd(), model: 'gpt-6.3-astra' });

  function respond(text) {
    status('working');
    line('event_msg', { type: 'task_started' });
    item('UserMessage', text);
    setTimeout(() => {
      const n = ++turns;
      item('AgentMessage', 'Simulated Codex (Sprint HQ demo) did nothing real.');
      line('event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 20000 * n, cached_input_tokens: 15000 * n, output_tokens: 400 * n, total_tokens: 20400 * n } } });
      line('event_msg', { type: 'task_complete' });
      status('waiting');
      console.log('Demo turn complete. Type a message or /exit.');
    }, 1200);
  }

  if (resumed) status('waiting');
  else respond(args.at(-1));
  const terminal = createInterface({ input: process.stdin });
  terminal.on('line', text => (text === '/exit' ? terminal.close() : respond(text)));
}
