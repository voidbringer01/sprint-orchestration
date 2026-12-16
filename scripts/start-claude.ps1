# Started by Sprint HQ inside a new Windows Terminal tab (cwd = chosen folder).
# New session: the prompt comes in a temp file so it never passes through Windows Terminal's own argument parsing.
# Resume: -Resume <session id> reopens that conversation (claude --resume).
# -PermissionMode plan: planning sessions research read-only and ask before writing.
# -Settings <file>: HQ's hook settings (live session state), for new and resumed sessions.
# -Agent copilot: the CLI in -Claude is GitHub Copilot CLI (copilot -i, --plan, --resume); -McpConfig <file> adds HQ's
# MCP server to its session (--additional-mcp-config). -Settings is Claude Code's only and is ignored then.
param(
    [string]$PromptFile,
    [Parameter(Mandatory)] [string]$Claude,
    [string]$Resume,
    [ValidateSet('', 'plan')] [string]$PermissionMode = '',
    [string]$Settings,
    [ValidateSet('claude', 'copilot')] [string]$Agent = 'claude',
    [string]$McpConfig
)
if ($Agent -eq 'copilot') {
    $mcp = if ($McpConfig) { @('--additional-mcp-config', "@$McpConfig") } else { @() }
    if ($Resume) { & $Claude @mcp "--resume=$Resume"; return }
    $prompt = Get-Content -Raw -LiteralPath $PromptFile
    Remove-Item -LiteralPath $PromptFile -ErrorAction SilentlyContinue
    $plan = @(if ($PermissionMode -eq 'plan') { '--plan' })
    & $Claude @mcp @plan -i $prompt
    return
}
$set = if ($Settings) { @('--settings', $Settings) } else { @() }
if ($Resume) { & $Claude @set --resume $Resume; return }
$prompt = Get-Content -Raw -LiteralPath $PromptFile
Remove-Item -LiteralPath $PromptFile -ErrorAction SilentlyContinue
$mode = if ($PermissionMode) { @('--permission-mode', $PermissionMode) } else { @() }
& $Claude @set @mode $prompt
