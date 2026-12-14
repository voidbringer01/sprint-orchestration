// Calls one tool of HQ's MCP server the way a Claude session in the workspace would: it starts the sprint-hq entry of
// <workspace>/.mcp.json and speaks MCP over stdio. Usage: node scripts/demo/mcp-call.mjs <workspace> <tool> [json arguments]
// Exit codes: 0 the tool answered, 1 the tool or the server failed, 2 the call itself is wrong.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const stop = (code, text) => { console.error(text); process.exit(code); };
const [ws, tool, args = '{}'] = process.argv.slice(2);
if (!ws || !tool) stop(2, 'Usage: node scripts/demo/mcp-call.mjs <workspace> <tool> [json arguments]');
let input, entry;
try { input = JSON.parse(args); } catch { stop(2, `The arguments are not JSON: ${args}`); }
try { entry = JSON.parse(readFileSync(join(ws, '.mcp.json'), 'utf8').replace(/^﻿/, '')).mcpServers?.['sprint-hq']; } catch { entry = null; }
if (!entry) stop(2, `${join(ws, '.mcp.json')} has no sprint-hq entry: turn MCP on in Settings.`);

const child = spawn(entry.command, entry.args ?? [], { env: { ...process.env, ...entry.env }, stdio: ['pipe', 'pipe', 'inherit'] });
const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
// mcp.mjs gives up on HQ after 30 seconds, so a longer silence means the server itself is stuck.
const timer = setTimeout(() => { child.kill(); stop(1, 'sprint-hq did not answer within 60 seconds.'); }, 60_000);
let answered = false, rest = '';
child.on('error', e => stop(1, `Could not start sprint-hq: ${e.message}`));
child.on('close', code => { clearTimeout(timer); if (!answered) stop(1, `sprint-hq ended (exit code ${code}) before it answered.`); });
child.stdout.setEncoding('utf8').on('data', chunk => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop();
  for (const line of lines.filter(l => l.trim())) {
    let msg;
    try { msg = JSON.parse(line); } catch { stop(1, `sprint-hq wrote something that is not MCP: ${line.slice(0, 200)}`); }
    if (msg.id === 1) {
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/call', params: { name: tool, arguments: input } });
    }
    if (msg.id === 2) {
      answered = true;
      console.log(msg.result ? msg.result.content.map(c => c.text).join('\n') : `Error ${msg.error?.code}: ${msg.error?.message}`);
      process.exitCode = msg.result && !msg.result.isError ? 0 : 1;
      child.stdin.end();
    }
  }
});
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-call', version: '1.0.0' } } });
