import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const file = process.env.HQ_CODEX_EVENT;

if (!file || process.env.HQ_DEMO_CODEX !== '1') throw new Error('Start this session through the Sprint HQ demo.');

const id = process.argv[2] === 'resume' ? process.argv[3] : randomUUID();
const status = state => writeFileSync(file, JSON.stringify({ state, id, at: new Date().toISOString() }));

console.log('Simulated Codex · ' + id + '\n' + (process.argv[2] === 'resume' ? 'Resumed' : process.argv[3]));

function respond() {
  status('working');
  setTimeout(() => {
    status('waiting');
    console.log('Demo turn complete. Type a message or /exit.');
  }, 1200);
}

respond();

const terminal = createInterface({ input: process.stdin });

terminal.on('line', line => line === '/exit' ? terminal.close() : respond());
