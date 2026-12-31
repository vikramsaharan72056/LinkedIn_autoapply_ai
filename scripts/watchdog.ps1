<#
  Watchdog (owner 2026-12-30): the stack died at 21:02 on 2026-12-29 when its console windows were closed, so the
  08:30 session never ran although the laptop was on. A scheduled task runs this every 5 minutes and at logon:
  - no LinkedIn role-runner process  -> start-all.ps1 (it skips anything already running)
  - AutoApply Chrome (9222) not answering -> start-chrome.ps1
  A stamp file stops it from starting twice while the backend is still booting (~2 min).
#>
$repo = Split-Path -Parent $PSScriptRoot
$log = Join-Path $repo 'logs\watchdog.log'
$stamp = Join-Path $repo 'logs\watchdog.stamp'
function Write-Log($m) { Add-Content -Path $log -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m) }

if ((Test-Path $stamp) -and ((Get-Date) - (Get-Item $stamp).LastWriteTime).TotalMinutes -lt 8) { exit 0 }

$runner = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'role-runner\.mjs' -and $_.CommandLine -match '--role linkedin' }
if (-not $runner) {
  Set-Content -Path $stamp -Value (Get-Date)
  Write-Log 'LinkedIn backend not running: starting the stack (start-all.ps1)'
  Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Minimized', '-File', (Join-Path $PSScriptRoot 'start-all.ps1') -WindowStyle Minimized
  exit 0
}

$chromeUp = $false
try { Invoke-RestMethod http://127.0.0.1:9222/json/version -TimeoutSec 5 | Out-Null; $chromeUp = $true } catch {}
if (-not $chromeUp) {
  Set-Content -Path $stamp -Value (Get-Date)
  Write-Log 'AutoApply Chrome (9222) not answering: starting it (start-chrome.ps1)'
  & (Join-Path $PSScriptRoot 'start-chrome.ps1') -Url 'https://www.hirist.tech/' | Out-Null
}
