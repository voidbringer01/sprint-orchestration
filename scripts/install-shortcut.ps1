# Creates (or updates) the "Sprint HQ" shortcut on your Desktop. Run once: pwsh -File scripts\install-shortcut.ps1
$App = Split-Path $PSScriptRoot -Parent
$shell = (Get-Command pwsh -ErrorAction SilentlyContinue).Source
if (-not $shell) { $shell = (Get-Command powershell).Source }
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sprint HQ.lnk'

$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath = $shell
# Bypass applies to this one script run only (process scope), so a restrictive execution policy does not block it.
$s.Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$App\scripts\start-hq.ps1`""
$s.WorkingDirectory = $App
$s.IconLocation = "$App\public\favicon.ico,0"
$s.Description = 'Start Sprint HQ (app + browser, optional Claude app and tracker tab). Ctrl+C in its window stops it.'
$s.Save()
Write-Host "Shortcut: $lnk"
