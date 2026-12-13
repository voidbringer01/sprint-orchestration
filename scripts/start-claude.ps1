# Started by Sprint HQ inside a new Windows Terminal tab (cwd = chosen folder).
# New session: the prompt comes in a temp file so it never passes through Windows Terminal's own argument parsing.
# Resume: -Resume <session id> reopens that conversation (claude --resume).
# -PermissionMode plan: planning sessions research read-only and ask before writing.
# -Settings <file>: HQ's hook settings (live session state), for new and resumed sessions.
param(
    [string]$PromptFile,
    [Parameter(Mandatory)] [string]$Claude,
    [string]$Resume,
    [ValidateSet('', 'plan')] [string]$PermissionMode = '',
    [string]$Settings
)
$set = if ($Settings) { @('--settings', $Settings) } else { @() }
if ($Resume) { & $Claude @set --resume $Resume; return }
$prompt = Get-Content -Raw -LiteralPath $PromptFile
Remove-Item -LiteralPath $PromptFile -ErrorAction SilentlyContinue
$mode = if ($PermissionMode) { @('--permission-mode', $PermissionMode) } else { @() }
& $Claude @set @mode $prompt
