// The demo's stand-in for the Claude Code CLI, started through <root>/fake-claude.cmd; it writes only under the demo's folders.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { guideAnswer } from './fake-guide.mjs';
import { standupAnswer } from './fake-standup.mjs';

const DIR = process.env.HQ_FAKE_CLAUDE_DIR, PROJECTS = process.env.CLAUDE_PROJECTS;
if (!DIR) {
  console.error('fake-claude runs only through the demo\'s fake-claude.cmd (HQ_FAKE_CLAUDE_DIR is not set).');
  process.exit(1);
}
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] ?? ''; };
const configured = () => { try { return JSON.parse(readFileSync(join(DIR, 'claude.json'), 'utf8')); } catch { return {}; } };
const outcome = (prompt, mode) => /\[demo:(\w+)\]/.exec(prompt)?.[1] ?? configured()[mode] ?? 'ok';
const log = entry => appendFileSync(join(DIR, 'calls.jsonl'), JSON.stringify({ at: new Date().toISOString(), cwd: process.cwd(), pid: process.pid, args, ...entry }) + '\n');

/** What a review run is asked for, about the first changed file; `clean`: nothing found, `prose`: not the JSON it was asked for. */
function review(prompt, how) {
  if (how === 'prose') return 'The branch looks fine to me, but I did not follow the format.';
  const file = /^\+\d+ -\d+ (.+)$/m.exec(prompt)?.[1] ?? 'README.md';
  const asked = /^The requirements of the ticket:\n((?:\d+\. .*\n?)+)/m.exec(prompt)?.[1].trim().split('\n') ?? [];
  const checked = asked.length && { requirements: asked.map((_, i) => ({ n: i + 1, status: how === 'clean' ? 'met' : ['met', 'not met', 'cannot tell'][i % 3], file, line: 1, reason: 'Fake answer from the demo.' })),
    not_asked_for: how === 'clean' ? [] : [{ file, line: 1, change: 'Fake change that no requirement asks for.' }] };
  return JSON.stringify(how === 'clean' ? { summary: 'Fake review: nothing to report.', findings: [], ...checked } : { summary: 'Fake review: one bug and one missing test.', findings: [
    { file, line: null, severity: 'minor', category: 'tests', issue: 'No test covers the new version.', suggested_fix: 'Add one consumer test.' },
    { file, line: 1, severity: 'major', category: 'bug', issue: 'The retry limit is read once at start, so a later change is ignored.', suggested_fix: 'Read it on every retry.' }], ...checked });
}
/** What a security review is asked for: one finding with the way to use it, one without. */
function security(prompt, how) {
  if (how === 'prose') return 'I see no way in, but I did not follow the format.';
  if (how === 'clean') return JSON.stringify({ summary: 'Fake security review: nothing an attacker could use.', findings: [] });
  const file = /^\+\d+ -\d+ (.+)$/m.exec(prompt)?.[1] ?? 'README.md';
  return JSON.stringify({ summary: 'Fake security review: one way in, and one part to look at.', findings: [
    { file, line: 1, severity: 'blocker', issue: 'The customer id of the request is not compared with the signed-in customer.', attacker: 'Any signed-in customer.', attack: 'Send the request with the id of another customer.', impact: 'They read the orders of that customer.', suggested_fix: 'Take the id from the session.' },
    { file, line: null, severity: 'minor', issue: 'An error answer may name internal hosts.', attacker: '', attack: '', impact: 'They learn the names of internal services.', suggested_fix: 'Answer with an error code alone.' }] });
}
const description = first => `# ${/^[A-Z][A-Z0-9_]*-\d+: [^.]+/.exec(first)?.[0] ?? 'Demo change'}\n\nFake description from the demo.\n\n## Testing\n\nNot visible in the changes.`;

function headless(prompt) {
  const how = outcome(prompt, 'headless'), model = flag('--model') || 'the default model';
  log({ mode: 'headless', outcome: how, model, prompt });
  const say = (o, code = 0) => { console.log(JSON.stringify({ type: 'result', ...o })); process.exitCode = code; };
  const first = prompt.split('\n').find(l => l.trim())?.trim().slice(0, 160) ?? '';
  if (how === 'budget') say({ is_error: true, subtype: 'error_max_budget_usd', total_cost_usd: 0.52, errors: ['Reached maximum budget ($0.5)'] }, 1);
  else if (how === 'login') say({ is_error: true, subtype: 'success', total_cost_usd: 0, result: 'Not logged in · Please run /login' }, 1);
  else if (how === 'old') { console.error("error: unknown option '--restricted'"); process.exitCode = 1; }
  else if (how === 'crash') { console.error('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory'); process.exitCode = 3; }
  // Ends on its own too: HQ's run limit kills it, but not if HQ stopped first, and a live process locks its worktree.
  else if (how === 'hang') setTimeout(() => process.exit(1), 5 * 60_000);
  else if (flag('--tools')?.split(',').includes('Write')) {
    appendFileSync('demo-change.md', 'Sprint HQ demo change. Review before committing.\n');
    say({ is_error: false, subtype: 'success', total_cost_usd: 0.24, result: 'Updated demo-change.md. Tests were not run.' });
  }
  else say({ is_error: false, subtype: 'success', total_cost_usd: 0.12, num_turns: 3, result: standupAnswer(prompt, how) ?? guideAnswer(prompt, how) ?? (/for security problems, and for nothing else/.test(prompt) ? security(prompt, how) : /^Answer with one JSON object/m.test(prompt) ? review(prompt, how) : /^Answer with the text alone/m.test(prompt) ? description(first) : `Fake Claude (Sprint HQ demo, as ${model}) read the prompt in ${basename(process.cwd())}. It starts: "${first}"\n\nA real run would answer here.${prompt.includes('Suggest how to address it.') ? '\nReply: Thanks for the feedback. I updated the example.\nNot checked: tests.' : ''}`) });
}

const slug = p => p.replace(/[^A-Za-z0-9]/g, '-');
const branchOf = cwd => { try { return execFileSync('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };

function interactive() {
  if (!PROJECTS) { console.error('CLAUDE_PROJECTS is not set.'); process.exit(1); }
  const resumed = flag('--resume'), id = resumed ?? flag('--session-id') ?? randomUUID(), cwd = process.cwd();
  if (!/^[0-9a-f-]{36}$/i.test(id)) { console.error(`Not a session id: ${id}`); process.exit(1); }
  const prompt = resumed ? null : args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).join(' ');
  const folder = join(PROJECTS, slug(cwd)), file = join(folder, `${id}.jsonl`);
  mkdirSync(folder, { recursive: true });
  let hooks = {};
  try { hooks = JSON.parse(readFileSync(flag('--settings'), 'utf8')).hooks ?? {}; } catch { hooks = {}; }
  log({ mode: 'interactive', session: id, prompt, resumed: !!resumed });
  const base = { cwd, gitBranch: branchOf(cwd), sessionId: id, entrypoint: 'cli', version: '2.1.0-demo' };
  let n = 0;
  const line = o => appendFileSync(file, JSON.stringify({ ...base, timestamp: new Date().toISOString(), ...o }) + '\n');
  const user = text => line({ type: 'user', message: { role: 'user', content: text } });
  const assistant = (content, stop = 'end_turn') => line({ type: 'assistant', message: { id: `msg_${randomUUID()}`, role: 'assistant', model: 'claude-opus-5-5',
    stop_reason: stop, content, usage: { input_tokens: 1200, output_tokens: 400 * ++n, cache_creation_input_tokens: 3000, cache_read_input_tokens: 20000 * n } } });
  const hook = (event, extra = {}) => Promise.all((hooks[event] ?? []).flatMap(h => h.hooks ?? []).filter(h => h.type === 'command').map(h => new Promise(done => {
    const child = spawn(h.command, { shell: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    const timer = setTimeout(() => child.kill(), (h.timeout ?? 60) * 1000);
    child.on('error', done).on('close', () => { clearTimeout(timer); done(); });
    child.stdin.end(JSON.stringify({ session_id: id, transcript_path: file, cwd, hook_event_name: event, ...extra }));
  })));
  const input = createInterface({ input: process.stdin }), typed = [];
  let closed = false, waiting = null;
  input.on('line', text => {
    // A Windows console hands Ctrl+Z over as a character, not as the end of input.
    if (text === '\x1a') return input.close();
    if (waiting) { waiting(text); waiting = null; } else typed.push(text);
  });
  input.on('close', () => { closed = true; waiting?.(null); });
  const ask = () => typed.length ? Promise.resolve(typed.shift()) : closed ? Promise.resolve(null) : new Promise(answer => { waiting = answer; });

  async function turn(text) {
    user(text);
    await hook('UserPromptSubmit', { prompt: text });
    console.log(`\n> ${text}\n`);
    if (outcome(text, 'interactive') === 'approval') {
      const command = 'mvn -q verify', toolId = `toolu_${randomUUID()}`;
      assistant([{ type: 'text', text: 'Running the tests.' }, { type: 'tool_use', id: toolId, name: 'Bash', input: { command } }], 'tool_use');
      await hook('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
      console.log(`Fake Claude wants to run: ${command}\nPress Enter to allow it.`);
      const allowed = await ask() !== null;
      line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, is_error: !allowed,
        content: allowed ? '[INFO] BUILD SUCCESS' : 'The user doesn\'t want to proceed with this tool use. The tool use was rejected.' }] } });
      if (!allowed) return line({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
    }
    // Review notes: changes the lines of the first one, so that one note has changed code and another has not.
    const [, ticket] = /^([A-Z]+-\d+): .*Review notes/.exec(text) ?? [];
    const notes = ticket && readFileSync(join(DIR, 'hq', 'context', `${ticket}.md`), 'utf8').split('## Review notes')[1];
    const [, noted, at] = /^### 1\. \S+ `(.+):(\d+)/m.exec(notes ?? '') ?? [];
    if (noted) writeFileSync(noted, readFileSync(noted, 'utf8').split('\n').map((l, i) => (i === at - 1 ? `${l} // changed by the demo agent` : l)).join('\n'));
    const output = /Save the final result as Markdown in (sprint-57\/DEMO-\d+-post-task\.md) relative to /.exec(text)?.[1];
    if (output) writeFileSync(join(DIR, 'hq', output), `# Demo release notes\n\nSimulated output for ${output.split('/')[1].split('-post')[0]}.\n\n- Verify the deployed changes on test.\n- Confirm rollback instructions with the owning team.\n`);
    const reply = noted ? `Changed line ${at} of ${noted} for note 1 and left the other notes` : output ? `Saved simulated output in ${output}` : `Fake Claude (Sprint HQ demo) did nothing real with: "${text.slice(0, 120)}"`;
    assistant([{ type: 'text', text: reply }]);
    console.log(`${reply}\n\nType a message and Enter to go on; Ctrl+Z then Enter (or Ctrl+C) ends the session.`);
    await hook('Stop');
  }

  async function run() {
    console.log(`Fake Claude Code (Sprint HQ demo) · session ${id}${resumed ? ' (resumed)' : ''} · ${cwd}`);
    if (prompt) await turn(prompt);
    else console.log('Type a message and Enter.');
    for (let text; (text = await ask()) !== null;) if (text.trim()) await turn(text.trim());
    await hook('SessionEnd', { reason: 'other' });
    process.exit(0);
  }
  process.on('SIGINT', () => input.close());
  run();
}

if (args.includes('-p')) {
  let prompt = '';
  process.stdin.setEncoding('utf8').on('data', d => { prompt += d; }).on('end', () => headless(prompt));
} else interactive();
