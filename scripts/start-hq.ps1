# Sprint HQ launcher (the "Sprint HQ" desktop shortcut runs this; scripts\install-shortcut.ps1 creates it).
# Runs the app in THIS window (its log shows here; Ctrl+C or closing the window stops it), then opens the browser with
# the app and, when switched on, the issue tracker, and starts the Claude or Codex desktop app (it comes to the front if open).
param(
    [int]$Port = 4777,
    [switch]$NoCompanions  # only the app: no agent apps, no tracker tab
)
$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'Sprint HQ'
$App = Split-Path $PSScriptRoot -Parent
$Url = "http://127.0.0.1:$Port/"

# Switches of the active profile (Settings page); everything counts as on when they cannot be read.
$Features = $null
try {
    $base = 'file:///' + ($App -replace '\\', '/')
    $Features = node --input-type=module -e "const { loadSettings } = await import('$base/lib/settings.mjs'); const { FEATURE_IDS, isOn } = await import('$base/public/shell/features.js'); const s = loadSettings(); console.log(JSON.stringify({ on: Object.fromEntries(FEATURE_IDS.map(i => [i, isOn(s, i)])), tracker: s.workspaces.tracker?.url ?? null }))" | ConvertFrom-Json
} catch { $Features = $null }
function On([string]$Id) { -not $Features -or $Features.on.$Id -ne $false }

function Test-HQ {
    try { (Invoke-WebRequest "$($Url)api/settings" -TimeoutSec 2 -UseBasicParsing).StatusCode -eq 200 } catch { $false }
}

function Find-Chrome {
    foreach ($key in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe') {
        $p = (Get-ItemProperty $key -ErrorAction SilentlyContinue).'(default)'
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}

# Store-style apps start by their AppID (Start menu entry); a second start just focuses the open window.
function Start-StoreApp([string]$Name, [string]$IdPattern) {
    $entry = Get-StartApps | Where-Object { $_.AppID -like $IdPattern } | Select-Object -First 1
    if (-not $entry) { Write-Host "  $Name not found in the Start menu - skipped" -ForegroundColor Yellow; return }
    Start-Process explorer.exe "shell:AppsFolder\$($entry.AppID)"
    Write-Host "  $Name started" -ForegroundColor DarkGray
}

function Open-Workspace {
    if (-not $NoCompanions -and (On 'claudeapp')) { Start-StoreApp 'Claude' 'Claude_*!*' }
    if (-not $NoCompanions -and (On 'codexapp')) { Start-StoreApp 'Codex' 'OpenAI.Codex_*!App' }
    $chrome = Find-Chrome
    $urls = @($Url) + $(if ($NoCompanions -or -not (On 'trackertab') -or -not $Features.tracker) { @() } else { @($Features.tracker) })
    if ($chrome) { Start-Process $chrome -ArgumentList (@('--new-window') + $urls) }   # one window, one tab each
    else { foreach ($u in $urls) { Start-Process $u } }                                # default browser
    Write-Host "  browser: $($urls -join '  +  ')" -ForegroundColor DarkGray
}

# What still needs you: missing tokens (only for what is switched on). Values are never shown.
function Show-Setup {
    $s = try { Invoke-RestMethod "$($Url)api/settings" -TimeoutSec 10 } catch { $null }
    if (-not $s) { return }
    if (-not $s.instance.onboarded) { Write-Host '  First start: the setup wizard is open in the browser' -ForegroundColor Yellow; return }
    $missing = @(foreach ($f in @(@{ Id = 'bitbucket'; Name = 'BITBUCKET_TOKEN' }, @{ Id = 'jenkins'; Name = 'JENKINS_TOKEN' }, @{ Id = 'tracker'; Name = 'TRACKER_TOKEN' })) { if ((On $f.Id) -and -not $s.secrets.($f.Name)) { $f.Name } })
    if ($missing) { Write-Host "  Not set: $($missing -join ', ') - Settings > Services" -ForegroundColor Yellow }
    if ($s.secrets.PSObject.Properties.Value -contains 'environment') { Write-Host '  Tokens still in the Windows environment - Settings > Move into the encrypted file' -ForegroundColor Yellow }
}

Write-Host "Sprint HQ" -ForegroundColor Cyan

if (Test-HQ) {
    Write-Host "Already running at $Url (another window) - opening the workspace only."
    Open-Workspace
    Start-Sleep -Seconds 4
    return
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host 'Node.js is not on PATH - install it (nodejs.org), then start again.' -ForegroundColor Red
    Read-Host 'Press Enter to close'
    return
}
if (-not (Test-Path (Join-Path $App 'node_modules\marked'))) {
    Write-Host 'First start: npm install ...'
    Push-Location $App; npm install --no-fund --no-audit; Pop-Location
}

$env:PORT = "$Port"
$server = Start-Process node -ArgumentList 'server.mjs' -WorkingDirectory $App -NoNewWindow -PassThru
try {
    $deadline = (Get-Date).AddSeconds(30)
    while (-not (Test-HQ)) {
        if ($server.HasExited) { throw "The app stopped right away (exit code $($server.ExitCode)) - see the messages above." }
        if ((Get-Date) -gt $deadline) { throw "The app did not answer on $Url within 30 s." }
        Start-Sleep -Milliseconds 400
    }
    Open-Workspace
    Show-Setup
    Write-Host ""
    Write-Host "Running at $Url - press Ctrl+C or close this window to stop." -ForegroundColor Green
    Wait-Process -Id $server.Id
}
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Press Enter to close'
}
finally {
    if (-not $server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
    Write-Host 'Sprint HQ stopped.'
}
