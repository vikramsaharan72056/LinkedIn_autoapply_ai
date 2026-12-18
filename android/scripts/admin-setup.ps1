# One-time steps that need administrator rights for a complete Android environment on this PC:
#   1. Windows Hypervisor Platform (WHPX) so the Android emulator runs hardware-accelerated while Hyper-V
#      (WSL2 / Docker Desktop) is active. Needs a reboot afterwards.
#   2. Android Studio via winget. It is pointed at the existing SDK through the ANDROID_HOME user variable
#      that build-apk.ps1's setup already stored (C:\Users\<you>\android-toolchain\sdk).
#   3. Google USB driver (optional; only for adb over a USB cable; wireless debugging needs no driver).
#
# Run from any PowerShell:  powershell -ExecutionPolicy Bypass -File android\scripts\admin-setup.ps1
# It re-launches itself elevated (one UAC "Yes"), does the work and waits for Enter before closing.
param([switch]$SkipStudio, [switch]$SkipUsbDriver)

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  $args = @('-ExecutionPolicy', 'Bypass', '-NoExit', '-File', "`"$($MyInvocation.MyCommand.Path)`"")
  if ($SkipStudio) { $args += '-SkipStudio' }
  if ($SkipUsbDriver) { $args += '-SkipUsbDriver' }
  Start-Process powershell.exe -Verb RunAs -ArgumentList $args
  return
}

$ErrorActionPreference = 'Continue'
Write-Host "== 1/3 Windows Hypervisor Platform =="
# The emulator's own check is the authority: on this build of Windows 11 it reported WHPX usable while the
# optional-feature list still showed it disabled (Hyper-V is on for WSL2 / Docker).
$emu = Join-Path ([Environment]::GetEnvironmentVariable('ANDROID_HOME', 'User')) 'emulator\emulator.exe'
$accel = if (Test-Path $emu) { (& $emu -accel-check 2>&1) -join ' ' } else { '' }
$f = Get-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform
if ($accel -match 'is installed and usable') { Write-Host "emulator reports acceleration usable; nothing to do" }
elseif ($f.State -eq 'Enabled') { Write-Host "already enabled" }
else {
  $r = Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart
  Write-Host "enabled; restart needed: $($r.RestartNeeded)"
}

if (-not $SkipStudio) {
  Write-Host "== 2/3 Android Studio =="
  if (Get-Command studio64.exe -ErrorAction SilentlyContinue) { Write-Host "already installed" }
  else {
    winget install --id Google.AndroidStudio --exact --accept-source-agreements --accept-package-agreements
    Write-Host "When Android Studio starts the first time, choose 'Custom' setup and set the SDK location to"
    Write-Host "  $([Environment]::GetEnvironmentVariable('ANDROID_HOME', 'User'))"
    Write-Host "so it reuses the packages that are already there."
  }
}

if (-not $SkipUsbDriver) {
  Write-Host "== 3/3 Google USB driver =="
  $sdk = [Environment]::GetEnvironmentVariable('ANDROID_HOME', 'User')
  $inf = Join-Path $sdk 'extras\google\usb_driver\android_winusb.inf'
  if (-not (Test-Path $inf)) {
    $sm = Join-Path $sdk 'cmdline-tools\latest\bin\sdkmanager.bat'
    $env:JAVA_HOME = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')
    $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
    cmd /c "echo y | `"$sm`" --install `"extras;google;usb_driver`""
  }
  if (Test-Path $inf) { pnputil /add-driver $inf /install } else { Write-Host "driver package not downloaded; skip (wireless debugging works without it)" }
}

Write-Host ""
Write-Host "Done. Reboot once if WHPX was just enabled, then check with:  emulator -accel-check"
Read-Host "Press Enter to close"
