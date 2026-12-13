// Calls one tool of HQ's MCP server the way a Claude session in the workspace would: it starts the sprint-hq entry of
// <workspace>/.mcp.json and speaks MCP over stdio. Usage: node scripts/demo/mcp-call.mjs <workspace> <tool> [json arguments]
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [ws, tool, args = '{}'] = process.argv.slice(2);
if (!ws || !tool) {
  console.error('Usage: node scripts/demo/mcp-call.mjs <workspace> <tool> [json arguments]');
  process.exit(2);
}
const entry = JSON.parse(readFileSync(join(ws, '.mcp.json'), 'utf8')).mcpServers?.['sprint-hq'];
if (!entry) {
  console.error(`${join(ws, '.mcp.json')} has no sprint-hq entry: turn MCP on in Settings.`);
  process.exit(2);
}
const child = spawn(entry.command, entry.args ?? [], { env: { ...process.env, ...entry.env }, stdio: ['pipe', 'pipe', 'inherit'] });
const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
let rest = '';
child.stdout.setEncoding('utf8').on('data', chunk => {
  const lines = (rest + chunk).split('\n');
  rest = lines.pop();
  for (const msg of lines.filter(l => l.trim()).map(l => JSON.parse(l))) {
    if (msg.id === 1) {
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/call', params: { name: tool, arguments: JSON.parse(args) } });
    }
    if (msg.id === 2) {
      console.log(msg.result ? msg.result.content.map(c => c.text).join('\n') : `Error ${msg.error?.code}: ${msg.error?.message}`);
      process.exitCode = msg.result && !msg.result.isError ? 0 : 1;
      child.stdin.end();
    }
  }
});
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-call', version: '1.0.0' } } });
