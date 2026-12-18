<#
.SYNOPSIS
  Runs the same checks as CI locally: backend typecheck + unit tests, board typecheck + build, tracked-file hygiene.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/check.ps1
  powershell -ExecutionPolicy Bypass -File scripts/check.ps1 -SkipBuild
#>
param([switch]$SkipBuild, [switch]$SkipTests)
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$failed = @()
function Step($name, $dir, $cmd) {
  Write-Host "`n== $name" -ForegroundColor Cyan
  Push-Location (Join-Path $repo $dir)
  try { & cmd /c $cmd; if ($LASTEXITCODE -ne 0) { $script:failed += $name } } finally { Pop-Location }
}
Step 'backend typecheck' 'backend' 'npx tsc -p tsconfig.build.json --noEmit'
if (-not $SkipTests) { Step 'backend unit tests' 'backend' 'npx jest --ci --forceExit --silent' }
Step 'board typecheck' 'frontend' 'npx tsc -b --noEmit'
if (-not $SkipBuild) { Step 'board build' 'frontend' 'npx vite build' }

Write-Host "`n== tracked-file hygiene" -ForegroundColor Cyan
Push-Location $repo
$bad = git ls-files | Select-String -Pattern '^(backend/\.env$|backend/data/|backend/sessions/|screenshots/|jobsearch/|logs/)'
Pop-Location
if ($bad) { Write-Host "These paths must stay untracked:"; $bad | ForEach-Object { Write-Host "  $_" }; $failed += 'hygiene' } else { Write-Host 'ok' }

Write-Host ''
if ($failed.Count) { Write-Host ("FAILED: " + ($failed -join ', ')) -ForegroundColor Red; exit 1 }
Write-Host 'All checks passed' -ForegroundColor Green
