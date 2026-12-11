# Started by Sprint HQ inside a new Windows Terminal tab (cwd = chosen folder).
# New session: the prompt comes in a temp file so it never passes through Windows Terminal's own argument parsing.
# Resume: -Resume <session id> reopens that conversation (claude --resume).
# -PermissionMode plan: planning sessions research read-only and ask before writing.
param(
    [string]$PromptFile,
    [Parameter(Mandatory)] [string]$Claude,
    [string]$Resume,
    [ValidateSet('', 'plan')] [string]$PermissionMode = ''
)
if ($Resume) { & $Claude --resume $Resume; return }
$prompt = Get-Content -Raw -LiteralPath $PromptFile
Remove-Item -LiteralPath $PromptFile -ErrorAction SilentlyContinue
$mode = if ($PermissionMode) { @('--permission-mode', $PermissionMode) } else { @() }
& $Claude @mode $prompt
