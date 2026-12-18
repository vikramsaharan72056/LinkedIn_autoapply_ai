<#
.SYNOPSIS
  Registers the AutoApply MCP server in Claude Desktop (Store or classic install).

.DESCRIPTION
  Finds claude_desktop_config.json in the Microsoft Store package location
  (%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude) or the classic
  location (%APPDATA%\Claude), merges an "autoapply" entry into mcpServers and
  leaves everything else untouched. Restart Claude Desktop afterwards.

.PARAMETER ApiUrl
  Backend URL the MCP server talks to (default http://localhost:3000).
#>
param(
  [string]$ApiUrl = 'http://localhost:3000',
  [switch]$Restart
)

$repo = Split-Path -Parent $PSScriptRoot
$serverPath = Join-Path $repo 'backend\mcp-server\server.mjs'
if (-not (Test-Path $serverPath)) { Write-Error "MCP server not found at $serverPath"; exit 1 }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error "node.exe not found on PATH"; exit 1 }

$candidates = @()
Get-ChildItem "$env:LOCALAPPDATA\Packages" -Directory -Filter 'Claude_*' -ErrorAction SilentlyContinue | ForEach-Object {
  $candidates += Join-Path $_.FullName 'LocalCache\Roaming\Claude\claude_desktop_config.json'
}
$candidates += Join-Path $env:APPDATA 'Claude\claude_desktop_config.json'

$configPath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $configPath) {
  # Claude Desktop has never written a config; prefer the Store location if the package exists.
  $configPath = $candidates[0]
  New-Item -ItemType Directory -Force -Path (Split-Path $configPath) | Out-Null
  '{}' | Out-File -Encoding utf8 $configPath
}
Write-Host "Claude Desktop config: $configPath"

$raw = Get-Content $configPath -Raw -ErrorAction SilentlyContinue
if (-not $raw -or $raw.Trim() -eq '') { $raw = '{}' }
$json = $raw | ConvertFrom-Json

if (-not ($json.PSObject.Properties.Name -contains 'mcpServers') -or $null -eq $json.mcpServers) {
  $json | Add-Member -NotePropertyName 'mcpServers' -NotePropertyValue ([pscustomobject]@{}) -Force
}
$entry = [pscustomobject]@{
  command = $node
  args    = @($serverPath)
  env     = [pscustomobject]@{ AUTOAPPLY_API = $ApiUrl }
}
if ($json.mcpServers.PSObject.Properties.Name -contains 'autoapply') {
  $json.mcpServers.autoapply = $entry
} else {
  $json.mcpServers | Add-Member -NotePropertyName 'autoapply' -NotePropertyValue $entry -Force
}

Copy-Item $configPath "$configPath.bak" -Force
($json | ConvertTo-Json -Depth 10) | Out-File -Encoding utf8 $configPath
Write-Host "Registered mcpServers.autoapply -> node $serverPath (backup: $configPath.bak)"

if ($Restart) {
  Get-Process -Name 'claude' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*WindowsApps\Claude_*' -or $_.Path -like '*AnthropicClaude*' } | Stop-Process -Force
  Start-Sleep -Seconds 2
  $pkg = Get-AppxPackage -Name 'Claude' -ErrorAction SilentlyContinue
  if ($pkg) {
    # The package declares several applications (Claude, SshAskpass, SshProxy); launch the main one.
    $appIds = @(($pkg | Get-AppxPackageManifest).Package.Applications.Application.Id)
    $appId = if ($appIds -contains 'Claude') { 'Claude' } else { $appIds[0] }
    Start-Process "explorer.exe" "shell:AppsFolder\$($pkg.PackageFamilyName)!$appId"
  } else {
    Start-Process "$env:LOCALAPPDATA\AnthropicClaude\Claude.exe" -ErrorAction SilentlyContinue
  }
  Write-Host "Claude Desktop restarted."
} else {
  Write-Host "Restart Claude Desktop to load the server, then ask: 'Assess my pending AutoApply jobs'."
}
