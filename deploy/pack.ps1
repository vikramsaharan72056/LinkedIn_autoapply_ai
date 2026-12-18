<#
.SYNOPSIS
  Packs AutoApply on this PC for the Ubuntu server: builds the board, dumps the database and tars the project
  (without node_modules, .git, the Android app and browser profiles). Output: deploy\out\autoapply.tgz
.NOTES
  Stop AutoApply on this PC first (the cut-over step), so nothing changes after the dump.
  Then copy it:  scp deploy\out\autoapply.tgz v@192.168.31.166:~/
#>
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$out = Join-Path $PSScriptRoot 'out'
New-Item -ItemType Directory -Force -Path $out | Out-Null

Write-Host '1/4 Building the board (frontend/dist)'
Push-Location (Join-Path $root 'frontend')
npm run build
if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
Pop-Location

Write-Host '2/4 Building the backend (backend/dist)'
Push-Location (Join-Path $root 'backend')
npx nest build
if ($LASTEXITCODE -ne 0) { throw 'backend build failed' }
Pop-Location

Write-Host '3/4 Dumping the database'
docker exec autoapply-postgres pg_dump -U autoapply -d autoapply -Fc -f /tmp/autoapply.dump
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed (is Docker running?)' }
docker cp autoapply-postgres:/tmp/autoapply.dump (Join-Path $out 'autoapply.dump')
if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }

Write-Host '4/4 Packing'
$tgz = Join-Path $out 'autoapply.tgz'
if (Test-Path $tgz) { Remove-Item $tgz -Force }
$parent = Split-Path $root -Parent
$name = Split-Path $root -Leaf
tar -czf $tgz `
  --exclude=node_modules --exclude=.git --exclude=android --exclude=playwright_session --exclude=test_playwright_session `
  --exclude=__pycache__ --exclude=logs --exclude="$name/deploy/out/autoapply.tgz" `
  -C $parent $name
if ($LASTEXITCODE -ne 0) { throw 'tar failed' }
'{0:N0} MB  {1}' -f ((Get-Item $tgz).Length / 1MB), $tgz | Write-Host
Write-Host 'Next: scp deploy\out\autoapply.tgz v@192.168.31.166:~/'
