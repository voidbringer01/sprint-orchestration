# Started by Sprint HQ inside a new Windows Terminal tab (cwd = chosen folder).
# New session: the prompt comes in a temp file so it never passes through Windows Terminal's own argument parsing.
# Resume: -Resume <session id> reopens that conversation (claude --resume).
# -PermissionMode plan: planning sessions research read-only and ask before writing.
# -Settings <file>: HQ's hook settings (live session state), for new and resumed sessions.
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
    [string]$Settings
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
        & $Copilot -i $prompt
    } elseif ($Codex) {
        $env:HQ_CODEX_ACTIVITY = $ActivityFile
        $env:HQ_CODEX_EVENT = [IO.Path]::ChangeExtension($StatusFile, '.event')
        $flags = @()
        if ($DemoScript) { $flags += $DemoScript }
        elseif ((& $Codex --help) -match ' --no-daemon') { $flags += '--no-daemon' }
        if ($Resume) { & $Codex @flags resume $Resume }
        else { & $Codex @flags -- $prompt }
    } else {
        $set = @()
        if ($Settings) { $set += @('--settings', $Settings) }
        if ($SessionId) { $set += @('--session-id', $SessionId) }
        if ($PermissionMode) { $set += @('--permission-mode', $PermissionMode) }
        if ($Resume) { & $Claude @set --resume $Resume }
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
