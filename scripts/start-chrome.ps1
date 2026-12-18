<#
.SYNOPSIS
  Starts Google Chrome with remote debugging so AutoApply can attach to it.

.DESCRIPTION
  Chrome 136+ refuses --remote-debugging-port on the default profile, so this
  uses a dedicated profile folder (%LOCALAPPDATA%\AutoApplyChrome). Log in to
  LinkedIn once in this window; the session persists between runs.

.PARAMETER Port
  DevTools port. Must match settings.chrome.cdpUrl in the app (default 9222).
#>
param(
  [int]$Port = 9222,
  [string]$ProfileDir = "$env:LOCALAPPDATA\AutoApplyChrome",
  [string]$Url = "https://www.linkedin.com/jobs/"
)

$candidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$chrome = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) {
  Write-Error "chrome.exe not found. Install Google Chrome or edit this script."
  exit 1
}

New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

# Is something already listening on the port?
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  Write-Host "Port $Port is already in use. If that is a previous AutoApply Chrome, you are good to go."
  exit 0
}

Write-Host "Starting Chrome with remote debugging on port $Port (profile: $ProfileDir)"
# Detached: Chrome must outlive the shell (or tool) that ran this script.
Start-Process -FilePath $chrome -ArgumentList @(
  "--remote-debugging-port=$Port",
  "--remote-allow-origins=*",
  "--user-data-dir=$ProfileDir",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-features=TranslateUI",
  # LinkedIn and Hirist work in their own windows of this Chrome at the same time: a window in the background
  # must keep rendering (lazy lists, timers) or scans and applications stall.
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  $Url
)

Start-Sleep -Seconds 4
try {
  $v = Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 5
  Write-Host "DevTools ready: $($v.Browser)"
  Write-Host "Log in to the site in that window once (LinkedIn or Hirist; the profile keeps the session), then use the AutoApply UI."
} catch {
  Write-Warning "Chrome started but DevTools did not answer yet. Give it a few seconds and check http://127.0.0.1:$Port/json/version"
}
