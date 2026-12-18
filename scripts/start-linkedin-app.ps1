<#
.SYNOPSIS
  Starts the LinkedIn for Windows app (Microsoft Store) with a DevTools port so
  AutoApply can attach to it, exactly like it attaches to Chrome.

.DESCRIPTION
  The LinkedIn app is a WinUI shell around WebView2 (Edge's embedded engine).
  WebView2 reads extra browser arguments for a specific executable from
    HKCU\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments\LinkedIn.exe
  so only LinkedIn.exe gets a debugging port; no other WebView2 app is affected.
  The override must exist before the app starts, so a running app is restarted.

.PARAMETER Port
  DevTools port (default 9333). The backend tries 9333 (LinkedIn app) then 9222 (Chrome).

.PARAMETER Remove
  Remove the registry override and exit (the app goes back to normal on next start).
#>
param(
  [int]$Port = 9333,
  [switch]$Remove,
  [switch]$NoRestart,
  # Kill and relaunch even if the port answers (DevTools can wedge while HTTP still responds).
  [switch]$Force,
  # 'User'    writes HKCU\Software\Policies (needs that key to be writable; on managed PCs it is not).
  # 'Machine' writes HKLM\SOFTWARE\Policies (needs an elevated PowerShell). Cleanest, affects only LinkedIn.exe.
  # 'UserEnv' sets the per-user environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS (no admin), but
  #           EVERY WebView2 app you start afterwards (Outlook, Teams, widgets...) will also try to open the
  #           port; the first one wins. Use only if you cannot elevate.
  [ValidateSet('User', 'Machine', 'UserEnv')][string]$Scope = 'User'
)

$exe = 'LinkedIn.exe'
$userKey = 'HKCU:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$machineKey = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
$regKey = if ($Scope -eq 'Machine') { $machineKey } else { $userKey }

function Test-Admin {
  (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if ($Remove) {
  foreach ($k in @($userKey, $machineKey)) {
    if (Test-Path $k) { Remove-ItemProperty -Path $k -Name $exe -ErrorAction SilentlyContinue }
  }
  [Environment]::SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $null, 'User')
  Write-Host "Removed WebView2 debugging override for $exe. Restart the LinkedIn app to apply."
  exit 0
}

$pkg = Get-AppxPackage -Name '7EE7776C.LinkedInforWindows' -ErrorAction SilentlyContinue
if (-not $pkg) {
  Write-Error "LinkedIn for Windows (Microsoft Store) is not installed. Use scripts/start-chrome.ps1 instead."
  exit 1
}
$appId = ($pkg | Get-AppxPackageManifest).Package.Applications.Application.Id
$aumid = "$($pkg.PackageFamilyName)!$appId"

$args = "--remote-debugging-port=$Port --remote-allow-origins=*"
$existing = (Get-ItemProperty -Path $userKey -Name $exe -ErrorAction SilentlyContinue).$exe
if (-not $existing) { $existing = (Get-ItemProperty -Path $machineKey -Name $exe -ErrorAction SilentlyContinue).$exe }

if ($existing -eq $args) {
  Write-Host "WebView2 override already present for ${exe}: $args"
} elseif ($Scope -eq 'UserEnv') {
  [Environment]::SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $args, 'User')
  Write-Warning "Set user environment variable WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$args. This applies to every WebView2 app started from now on. Remove with -Remove."
} else {
  if ($Scope -eq 'Machine' -and -not (Test-Admin)) {
    Write-Error "-Scope Machine needs an elevated PowerShell (Run as administrator)."
    exit 4
  }
  try {
    New-Item -Path $regKey -Force -ErrorAction Stop | Out-Null
    Set-ItemProperty -Path $regKey -Name $exe -Value $args -Type String -ErrorAction Stop
    Write-Host "WebView2 override set for ${exe} in ${regKey}: $args"
  } catch {
    Write-Warning "Could not write $regKey ($($_.Exception.Message.Split("`n")[0]))."
    if ($Scope -eq 'User') {
      Write-Host ""
      Write-Host "HKCU\Software\Policies is locked on this machine. Run ONE of these once, from an elevated PowerShell:"
      Write-Host "   .\scripts\start-linkedin-app.ps1 -Scope Machine"
      Write-Host "or grant yourself write access to the user policy key:"
      Write-Host "   .\scripts\start-linkedin-app.ps1 -Scope User   (after fixing the ACL)"
      Write-Host "Alternatively keep using Chrome: .\scripts\start-chrome.ps1"
    }
    exit 4
  }
}

$running = Get-Process -Name 'LinkedIn' -ErrorAction SilentlyContinue
$portOpen = $false
try { Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 | Out-Null; $portOpen = $true } catch {}

if ($running -and $portOpen -and -not $Force) {
  Write-Host "LinkedIn app is already running with DevTools on port $Port."
  exit 0
}
if ($running) {
  if ($NoRestart) {
    Write-Host "LinkedIn app is running without DevTools. Close it and run this script again (or omit -NoRestart)."
    exit 2
  }
  Write-Host "Restarting the LinkedIn app$(if ($Force) { ' (forced)' })..."
  $running | Stop-Process -Force
  Start-Sleep -Seconds 2
  # Its WebView2 children keep the port and the wedged websocket alive; kill them too.
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'LinkedIn' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

Write-Host "Launching LinkedIn app ($aumid)..."
Start-Process "explorer.exe" "shell:AppsFolder\$aumid"
# The WebView2 (and therefore the DevTools port) only starts once the window is shown.
Start-Sleep -Seconds 4
try { (New-Object -ComObject WScript.Shell).AppActivate('LinkedIn') | Out-Null } catch {}

$ok = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 1
  try {
    $v = Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 2
    Write-Host "DevTools ready on port ${Port}: $($v.Browser)"
    $ok = $true
    break
  } catch {}
}
if (-not $ok) {
  Write-Warning "The app started but DevTools did not answer on port $Port. Check http://127.0.0.1:$Port/json/version after a few seconds."
  exit 3
}
Write-Host "Open Jobs in the LinkedIn app, then use the AutoApply UI (it connects to port $Port automatically)."
