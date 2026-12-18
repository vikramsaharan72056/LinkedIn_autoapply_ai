# Connects adb to the phone over Wi-Fi (Android 11+ "Wireless debugging") without typing the port.
#
#   powershell -ExecutionPolicy Bypass -File android\scripts\phone-wifi.ps1                  # connect (phone already paired)
#   powershell -ExecutionPolicy Bypass -File android\scripts\phone-wifi.ps1 -Pair 192.168.31.146:45957 -Code 724351
#
# Pairing is one-time: on the phone open Developer options > Wireless debugging > "Pair device with pairing
# code" and pass the IP:port and the 6-digit code from that dialog. Afterwards the phone advertises its
# connect port over mDNS (it changes after every reboot), which this script discovers and connects to.
param(
  [string]$Pair,
  [string]$Code,
  [string]$Toolchain = "$env:USERPROFILE\android-toolchain"
)
$adb = "$Toolchain\sdk\platform-tools\adb.exe"
if ($Pair) {
  if (-not $Code) { throw "-Code <6 digits> is needed with -Pair" }
  & $adb pair $Pair $Code
  if ($LASTEXITCODE -ne 0) { throw "pairing failed" }
}
$services = (& $adb mdns services 2>&1 | Out-String) -split "`n" | Where-Object { $_ -match '_adb-tls-connect' }
if (-not $services) {
  Write-Host "No wireless-debugging phone advertised on this network. Is Wireless debugging on and the phone on the same Wi-Fi?"
  exit 1
}
foreach ($svc in $services) {
  if ($svc -match '(\d+\.\d+\.\d+\.\d+):(\d+)') {
    $ep = "$($Matches[1]):$($Matches[2])"
    Write-Host "[adb] connect $ep"
    & $adb connect $ep
  }
}
& $adb devices -l | Select-Object -Skip 1 | Where-Object { $_.Trim() }
