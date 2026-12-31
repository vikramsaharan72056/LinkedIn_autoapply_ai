<#
.SYNOPSIS
  Starts everything AutoApply needs: Docker (Postgres + Redis), the backend,
  the web UI and the AutoApply Chrome (LinkedIn and Hirist) with its DevTools port.

.DESCRIPTION
  Idempotent: skips what is already running. Put a shortcut to this script in
  shell:startup to have the whole stack up after login.
  Backend and UI run in their own minimised windows so their logs stay visible.
#>
# -Prod (architecture review Phase 1, 2026-12-31): build once and run without the TypeScript watcher, so saving a
# file never restarts anything; deploy with `npm run build` (role-runner then restarts the idle process). Without -Prod
# the watcher runs as before (the Doctor's code fixes rely on it).
param([switch]$Prod)
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot

function Test-Port([int]$port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }

# 1. Docker
$engine = docker version --format '{{.Server.Version}}' 2>$null
if (-not $engine) {
  Write-Host "Starting Docker Desktop..."
  Start-Process "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
  for ($i = 0; $i -lt 36 -and -not $engine; $i++) { Start-Sleep -Seconds 5; $engine = docker version --format '{{.Server.Version}}' 2>$null }
}
if ($engine) {
  Set-Location $repo
  # docker compose up -d 2>$null | Out-Null
  # Phase 1 (2026-12-31): the work queues run inside the backend now, so Redis is no longer started.
  docker compose up -d postgres 2>$null | Out-Null
  Write-Host "Docker: Postgres up"
} else {
  Write-Warning "Docker engine not available; backend will fail to start"
}

# 1b. Local model (Ollama): answers, HR messages and post drafts (owner 2026-12-29: it was not running after a restart).
if (Get-Process ollama -ErrorAction SilentlyContinue) { Write-Host "Ollama already running" } else {
  $ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
  if (-not $ollama) { $ollama = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }
  if (Test-Path $ollama) {
    Start-Process $ollama -ArgumentList 'serve' -WindowStyle Hidden
    Write-Host "Ollama starting"
  } else {
    Write-Warning "Ollama not found; form answers and post drafts will fail"
  }
}

# 2. Backend: one TypeScript build watcher plus two independent processes, LinkedIn + core (port 3000) and the
#    Hirist worker (port 3002). Each process restarts only when its own compiled files change, so editing Hirist
#    code never interrupts a LinkedIn application and vice versa (shared code restarts both).
#    Logs live OUTSIDE backend\ so the build watcher never sees them.
New-Item -ItemType Directory -Force -Path "$repo\logs" | Out-Null
# Phase 1 (2026-12-31): logs go through scripts\log-pipe.mjs: UTF-8, rotated daily, 14 days kept (Tee-Object wrote
# UTF-16 and never rotated; backend.log reached 289 MB). The old Tee-Object lines are kept below as comments.
$pipe = "node '$repo\scripts\log-pipe.mjs'"
$buildWatcher = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'nest' -and $_.CommandLine -match 'build' -and $_.CommandLine -match 'watch' }
if ($Prod) {
  Write-Host "Production mode: one build, no watcher"
  Push-Location "$repo\backend"; npm run build 2>&1 | Out-Null; Pop-Location
} elseif ($buildWatcher) { Write-Host "Build watcher already running" } else {
  # Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; npm run build:watch 2>&1 | Tee-Object -FilePath '$repo\logs\build.log' -Append" -WindowStyle Minimized
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; $pipe '$repo\logs\build.log' -- npm run build:watch" -WindowStyle Minimized
  Write-Host "Build watcher starting (minimised window; log: logs\build.log)"
}
if (Test-Port 3000) { Write-Host "LinkedIn backend already running (port 3000)" } else {
  # Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; npm run start:linkedin 2>&1 | Tee-Object -FilePath '$repo\logs\backend.log' -Append" -WindowStyle Minimized
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; $pipe '$repo\logs\backend.log' -- npm run start:linkedin" -WindowStyle Minimized
  Write-Host "LinkedIn backend starting (minimised window; log: logs\backend.log)"
}
if (Test-Port 3002) { Write-Host "Hirist worker already running (port 3002)" } else {
  # Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; npm run start:hirist 2>&1 | Tee-Object -FilePath '$repo\logs\hirist.log' -Append" -WindowStyle Minimized
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\backend'; $pipe '$repo\logs\hirist.log' -- npm run start:hirist" -WindowStyle Minimized
  Write-Host "Hirist worker starting (minimised window; log: logs\hirist.log)"
}

# 2b. Doctor (port 3010): watches build.log, backend.log and hirist.log, turns errors into incidents and asks a
#     headless Claude Code run to fix code bugs (restricted tools, compiler-verified, one-click revert).
if (Test-Port 3010) { Write-Host "Doctor already running (port 3010)" } else {
  # Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo'; node doctor\doctor.mjs 2>&1 | Tee-Object -FilePath '$repo\logs\doctor.log' -Append" -WindowStyle Minimized
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo'; $pipe '$repo\logs\doctor.log' -- node doctor\doctor.mjs" -WindowStyle Minimized
  Write-Host "Doctor starting (minimised window; page: http://localhost:3010; log: logs\doctor.log)"
}

# 3. Web UI (port 5180; 5173 is used by another project on this PC)
if (Test-Port 5180) { Write-Host "Web UI already running" } else {
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$repo\frontend'; npm run dev" -WindowStyle Minimized
  Write-Host "Web UI starting (minimised window)"
}

# 4. LinkedIn and Hirist both run in the AutoApply Chrome profile (DevTools 9222), each in its own window; log in
#    to linkedin.com and hirist.tech there once. Owner rule 2026-11-10: the LinkedIn Windows app is no longer used
#    (settings.chrome.useLinkedInApp=true brings it back, then start scripts\start-linkedin-app.ps1 as well).
& "$PSScriptRoot\start-chrome.ps1" -Url "https://www.hirist.tech/" | Out-Host

# 5. Wait for the backend and report
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Seconds 4
  try { Invoke-RestMethod http://localhost:3000/settings -TimeoutSec 3 | Out-Null; break } catch {}
}
try {
  $st = Invoke-RestMethod http://localhost:3000/browser/status -TimeoutSec 60
  Write-Host "LinkedIn connected: $($st.connected) ($($st.kind)) logged in: $($st.loggedIn)"
  $ap = Invoke-RestMethod http://localhost:3000/autopilot/status -TimeoutSec 20
  Write-Host "Autopilot enabled: $($ap.enabled) | applied today: $($ap.appliedToday)/$($ap.dailyApplyCap) | ready to apply: $($ap.readyToApply)"
} catch { Write-Warning "Backend not answering yet: $_" }
try {
  $hs = Invoke-RestMethod http://localhost:3002/hirist/status -TimeoutSec 30
  Write-Host "Hirist worker: connected $($hs.connected) logged in: $($hs.loggedIn)"
} catch { Write-Warning "Hirist worker not answering yet: $_" }
Write-Host "Open http://localhost:5180/apply"
