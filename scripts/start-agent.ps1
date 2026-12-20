# Started by Sprint HQ inside a new Windows Terminal tab (cwd = chosen folder).
# New session: the prompt comes in a temp file so it never passes through Windows Terminal's own argument parsing.
# Resume: -Resume <session id> reopens that conversation.
# -PermissionMode plan: planning sessions research read-only and ask before writing.
# -Settings <file>: HQ's hook settings for Claude Code (live session state), for new and resumed sessions.
# -McpFile <file>: HQ's MCP server for Codex and Copilot. Claude Code reads the workspace .mcp.json itself.
param(
    [string]$PromptFile,
    [string]$Claude,
    [string]$Codex,
    [string]$Copilot,
    [string]$DemoScript,
    [string]$SessionId,
    [string]$StatusFile,
    [string]$ActivityFile,
    [switch]$History,
    [switch]$Login,
    [string]$Resume,
    [ValidateSet('', 'plan')] [string]$PermissionMode = '',
    [string]$Settings,
    [string]$McpFile
)
function Write-SessionStatus([string]$State, $Code) {
    if ($StatusFile) {
        @{ state = $State; code = $Code; pid = $PID; at = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } |
            ConvertTo-Json -Compress | Set-Content -LiteralPath $StatusFile -Encoding utf8
    }
}
$previous = $env:HQ_CODEX_EVENT
$previousActivity = $env:HQ_CODEX_ACTIVITY
$ErrorActionPreference = 'Stop'
try {
    if ($Login) { & $Codex login; return }
    if ($History) { & $Codex resume; return }
    if ($PromptFile) {
        $prompt = Get-Content -Raw -Encoding utf8 -LiteralPath $PromptFile
        Remove-Item -LiteralPath $PromptFile
    }
    Write-SessionStatus 'open'
    if ($Copilot) {
        $script = @(if ($DemoScript) { $DemoScript })
        $help = (& $Copilot @script --help) -join "`n"
        $flags = $script
        if ($McpFile) { $flags += @('--additional-mcp-config', "@$McpFile") }
        if ($PermissionMode -and $help -match '\s--plan\s') { $flags += '--plan' }
        if ($Resume -and $PromptFile) { & $Copilot @flags --resume $Resume -i $prompt }
        elseif ($Resume) { & $Copilot @flags --resume $Resume }
        else {
            if ($SessionId) { $flags += @($(if ($help -match '\s--session-id\s') { '--session-id' } else { '--resume' }), $SessionId) }
            & $Copilot @flags -i $prompt
        }
    } elseif ($Codex) {
        $env:HQ_CODEX_ACTIVITY = $ActivityFile
        $env:HQ_CODEX_EVENT = [IO.Path]::ChangeExtension($StatusFile, '.event')
        $flags = @()
        if ($DemoScript) { $flags += $DemoScript }
        elseif ((& $Codex --help) -match ' --no-daemon') { $flags += '--no-daemon' }
        if ($PermissionMode) { $flags += @('--sandbox', 'read-only', '--ask-for-approval', 'on-request') }
        if ($McpFile) {
            $server = (Get-Content -Raw -Encoding utf8 -LiteralPath $McpFile | ConvertFrom-Json).mcpServers.'sprint-hq'
            $flags += @('-c', "mcp_servers.sprint-hq.command='$($server.command)'", '-c', "mcp_servers.sprint-hq.args=['$($server.args[0])']",
                '-c', "mcp_servers.sprint-hq.env.HQ_PORT='$($server.env.HQ_PORT)'")
        }
        if ($Resume -and $PromptFile) { & $Codex @flags resume $Resume '--' $prompt }
        elseif ($Resume) { & $Codex @flags resume $Resume }
        else { & $Codex @flags -- $prompt }
    } else {
        $set = @()
        if ($Settings) { $set += @('--settings', $Settings) }
        if ($SessionId) { $set += @('--session-id', $SessionId) }
        if ($PermissionMode) { $set += @('--permission-mode', $PermissionMode) }
        if ($Resume -and $PromptFile) { & $Claude @set --resume $Resume '--' $prompt }
        elseif ($Resume) { & $Claude @set --resume $Resume }
        else { & $Claude @set $prompt }
    }
    Write-SessionStatus 'closed' $LASTEXITCODE
} catch {
    Write-SessionStatus 'failed'
    throw
} finally {
    $env:HQ_CODEX_ACTIVITY = $previousActivity
    $env:HQ_CODEX_EVENT = $previous
    if ($PromptFile) { Remove-Item -LiteralPath $PromptFile -ErrorAction SilentlyContinue }
}
