// Agent port: the coding agent HQ starts sessions and background runs with. Settings → Services → Claude sessions → Agent.
// Each agent says how its CLI is called and how to read a background run's answer: { ok, result, error, costUsd }.
// Sessions are started by scripts/start-claude.ps1 (-Agent), background runs by lib/services/headless.mjs.

const usd = n => `$${n.toFixed(2)}`;
const neverStarted = stderr => /^(error: (unknown |unexpected )?(option|argument)|spawn )/i.test(stderr.trim());

/** Claude Code: `claude -p` with read-only tools, its own dollar limit and a JSON answer with the cost. */
const claude = {
  id: 'claude', label: 'Claude Code', cliName: 'Claude Code CLI', command: 'claude', cli: () => process.env.HQ_CLAUDE ?? 'claude',
  headlessArgs: runUsd => ['-p', '--restricted', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
    '--no-session-persistence', '--max-budget-usd', String(runUsd), '--output-format', 'json'],
  /** A run that was killed or crashed counts with its whole limit: its real cost is not known. */
  outcome({ stdout, stderr }, { runUsd }) {
    const failed = (error, costUsd) => ({ ok: false, result: null, error, costUsd });
    let r = null;
    try { r = JSON.parse(stdout.trim().split('\n').at(-1)); } catch { /* it stopped before it started: see stderr */ }
    if (!r) return failed((stderr.trim() || stdout.trim()).slice(-500) || 'Claude ended without an answer.', neverStarted(stderr) ? 0 : runUsd);
    const costUsd = r.total_cost_usd ?? 0;
    if (r.subtype === 'error_max_budget_usd') return failed(`Stopped at the limit of ${usd(runUsd)} per run without an answer.`, costUsd);
    if (r.is_error || !r.result) return failed(r.result || r.errors?.join(' ') || 'Claude ended without an answer.', costUsd);
    return { ok: true, result: r.result, error: null, costUsd };
  },
};

/**
 * GitHub Copilot CLI: `copilot -p` reading the prompt on stdin, with only the view, grep and glob tools (shell and
 * writes denied on top) and no MCP servers; -s prints only the answer. Copilot bills in premium requests, not dollars,
 * so every run counts with its whole limit per run: the day limit then caps the number of runs.
 */
const copilot = {
  id: 'copilot', label: 'GitHub Copilot CLI', cliName: 'GitHub Copilot CLI', command: 'copilot', cli: () => process.env.HQ_COPILOT ?? 'copilot',
  headlessArgs: () => ['-s', '--no-ask-user', '--disable-builtin-mcps', '--deny-tool', 'shell', '--deny-tool', 'write', '--available-tools', 'view', 'grep', 'glob'],
  outcome({ stdout, stderr, code }, { runUsd }) {
    const result = stdout.trim();
    if (code === 0 && result) return { ok: true, result, error: null, costUsd: runUsd };
    return { ok: false, result: null, error: (stderr.trim() || result).slice(-500) || 'Copilot ended without an answer.', costUsd: neverStarted(stderr) ? 0 : runUsd };
  },
};

export const AGENTS = { claude, copilot };

/** The agent the settings pick; Claude Code when none or an unknown one is set. */
export const agentOf = settings => AGENTS[settings?.workspaces?.claude?.agent] ?? claude;

/** Copilot's --additional-mcp-config for an MCP server entry of the workspace .mcp.json (Claude's format). */
export const copilotMcpConfig = (name, entry) => ({ mcpServers: { [name]: { type: 'local', tools: ['*'], ...entry } } });
