# Builds the AutoApply Android app (release APK, debug-signed for personal installs) with the
# per-user toolchain under C:\Users\<you>\android-toolchain and publishes it to the backend's
# download folder, so the phone can fetch it from http://<pc-ip>:3000/generated/apk/autoapply.apk.
#
#   powershell -ExecutionPolicy Bypass -File android\scripts\build-apk.ps1
#   powershell -ExecutionPolicy Bypass -File android\scripts\build-apk.ps1 -SkipPrebuild   # native project already generated
#   powershell -ExecutionPolicy Bypass -File android\scripts\build-apk.ps1 -Variant debug  # development build (live reload from Metro)
#
# When a phone (or the emulator) is attached through adb (USB debugging or wireless debugging), the APK is
# installed on it straight away and the app is launched; -NoInstall skips that.
param(
  [switch]$SkipPrebuild,
  [ValidateSet('release', 'debug')] [string]$Variant = 'release',
  [switch]$NoInstall,
  [string]$Abis = 'arm64-v8a',   # light mode: phones only; add ,x86_64 for the emulator
  [string]$Toolchain = "$env:USERPROFILE\android-toolchain"
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # android/
$repo = Split-Path -Parent $root

$jdk = Get-ChildItem "$Toolchain\jdk" -Directory | Where-Object { $_.Name -like 'jdk-17*' } | Select-Object -First 1
if (-not $jdk) { throw "JDK 17 not found under $Toolchain\jdk. See android/PLAN.md P5." }
$env:JAVA_HOME = $jdk.FullName
$env:ANDROID_HOME = "$Toolchain\sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Set-Location $root
if (-not $SkipPrebuild) {
  Write-Host "[prebuild] generating the native project..."
  npx expo prebuild --platform android --clean --no-install
  if ($LASTEXITCODE -ne 0) { throw "expo prebuild failed" }
}
# .properties files treat backslashes as escapes, so the SDK path must use forward slashes.
"sdk.dir=$($env:ANDROID_HOME -replace '\\','/')" | Out-File -FilePath "$root\android\local.properties" -Encoding ascii
# The Gradle wrapper's download from services.gradle.org times out under Java on this network; point it at the
# copy fetched with curl when that copy exists.
$gradleZip = "$Toolchain\gradle-9.4.1-bin.zip"
if (Test-Path $gradleZip) {
  $props = "$root\android\gradle\wrapper\gradle-wrapper.properties"
  (Get-Content $props) -replace '^distributionUrl=.*', ('distributionUrl=file\:///' + ($gradleZip -replace '\\','/' -replace ':','\:')) | Set-Content $props -Encoding ascii
}
$env:JAVA_TOOL_OPTIONS = '-Djava.net.preferIPv4Stack=true'

# Windows keeps a 260-character path limit for ninja. A junction does not help (Node and Kotlin resolve the real
# path and then see two drive roots), so the project is copied to a short real directory (C:\aa2) and built there.
# The C++ objects are staged in C:\aab. Two ABIs are built: arm64-v8a (every phone since 2017) and x86_64 (the
# emulator, natively). No 32-bit ABI. Native libraries are extracted on install (useLegacyPackaging in app.json):
# a packed arm64-only APK crashed at start with "couldn't find DSO to load: libreactnative.so" on 16 Oct 2026.
# Gradle files are written without a byte-order mark: Groovy fails on a BOM ("Unexpected character: '?'").
$noBom = New-Object System.Text.UTF8Encoding $false
$appGradle = "$root\android\app\build.gradle"
$g = [System.IO.File]::ReadAllText($appGradle).TrimStart([char]0xFEFF)
if ($g -notmatch 'buildStagingDirectory') {
  $g = $g -replace "android \{`n", "android {`n    externalNativeBuild { cmake { buildStagingDirectory 'C:/aab/cxx' } }`n"
}
# Every build gets a higher versionCode (minutes since 2026-01-01 UTC) so the phone's hourly update check
# (AppUpdater, owner request 2026-12-28) sees it as newer; version.json next to the APK tells the phone.
$versionCode = [int][math]::Floor(([DateTime]::UtcNow - [DateTime]::new(2026, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)).TotalMinutes)
$versionName = (Get-Date -Format 'yyyy.MM.dd.HHmm')
$g = $g -replace '(?m)^(\s*)versionCode\s+\d+', "`${1}versionCode $versionCode"
$g = $g -replace '(?m)^(\s*)versionName\s+"[^"]*"', "`${1}versionName `"$versionName`""
[System.IO.File]::WriteAllText($appGradle, $g, $noBom)
Write-Host "[version] $versionName (code $versionCode)"
$gp = "$root\android\gradle.properties"
$t = [System.IO.File]::ReadAllText($gp).TrimStart([char]0xFEFF)
if ($t -match '(?m)^reactNativeArchitectures=') { $t = $t -replace '(?m)^reactNativeArchitectures=.*$', "reactNativeArchitectures=$Abis" } else { $t += "`nreactNativeArchitectures=$Abis`n" }
[System.IO.File]::WriteAllText($gp, $t, $noBom)

# Copy the project (node_modules included, build outputs excluded) to the short directory. Plain copy, no deletes.
# Run this script from PowerShell, not Git Bash: MSYS rewrites robocopy's /E switch into a drive path.
$short = 'C:\aa2'
New-Item -ItemType Directory -Force -Path $short | Out-Null
Write-Host "[copy] $root -> $short"
robocopy $root $short /E /XD "$root\android\.gradle" "$root\android\build" "$root\android\app\build" "$root\android\app\.cxx" "$root\.expo" "$root\dist-web" /NFL /NDL /NJH /NP /LOG:"$short\copy.log" | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy failed with exit code $LASTEXITCODE" }
# Build outputs carry absolute paths (autolinking.json, CMake caches). Anything copied over from the D: tree, or left
# in the staging dir by an earlier run, would be taken as up to date and keep pointing at the long paths.
$stale = @("$short\android\.gradle", "$short\android\build", "$short\android\app\build", "$short\android\app\.cxx", 'C:\aab\cxx')
$stale += Get-ChildItem "$short\node_modules\*\android\build", "$short\node_modules\@*\*\android\build", "$short\node_modules\*\android\.cxx", "$short\node_modules\@*\*\android\.cxx" -Directory -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
foreach ($d in $stale) { if (Test-Path $d) { Remove-Item -Recurse -Force -LiteralPath $d } }
"sdk.dir=$($env:ANDROID_HOME -replace '\\','/')" | Out-File -FilePath "$short\android\local.properties" -Encoding ascii

Set-Location "$short\android"
$task = if ($Variant -eq 'debug') { 'assembleDebug' } else { 'assembleRelease' }
Write-Host "[gradle] $task (the first run downloads dependencies; 5-10 minutes)..."
& cmd.exe /c "$short\android\gradlew.bat $task --no-daemon > $short\gradle-build.log 2>&1"
if ($LASTEXITCODE -ne 0) { throw "gradle build failed; see $short\gradle-build.log" }

$apk = "$short\android\app\build\outputs\apk\$Variant\app-$Variant.apk"
$dest = "$repo\backend\generated\apk"
$name = if ($Variant -eq 'debug') { 'autoapply-dev.apk' } else { 'autoapply.apk' }
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item $apk "$dest\$name" -Force
$size = [math]::Round((Get-Item "$dest\$name").Length / 1MB, 1)
if ($Variant -eq 'release') {
  $json = @{ versionCode = $versionCode; versionName = $versionName; file = $name; size = (Get-Item "$dest\$name").Length; builtAt = (Get-Date).ToString('o') } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText("$dest\version.json", $json, $noBom)
}
Write-Host "[done] $dest\$name ($size MB)"

# Install over adb when a phone or emulator is attached (USB debugging, wireless debugging or the emulator).
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
$attached = @(& $adb devices 2>$null | Select-String -Pattern '^\S+\s+device$' | ForEach-Object { ($_.Line -split '\s+')[0] })
if ($NoInstall -or -not $attached.Count) {
  Write-Host "No device attached through adb (or -NoInstall). On the phone (same Wi-Fi): open http://<pc-ip>:3000/generated/apk/$name and install; then enter the URL and the API token from the board's Settings page."
} else {
  foreach ($serial in $attached) {
    Write-Host "[adb] installing on $serial..."
    & $adb -s $serial install -r "$dest\$name" | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Host "[adb] install failed on $serial (uninstall the old app if the signature changed)"; continue }
    if ($Variant -eq 'debug') {
      # The development build loads its JavaScript from Metro on the PC; over USB that is localhost:8081 on the phone.
      & $adb -s $serial reverse tcp:8081 tcp:8081 | Out-Null
    }
    & $adb -s $serial shell am start -n com.autoapply.ai/.MainActivity | Out-Null
    Write-Host "[adb] installed and launched on $serial"
  }
  if ($Variant -eq 'debug') { Write-Host "Now run 'npm run dev' in android\ (Metro); the app reloads on every save. Native changes (new packages, app.json plugins) need this script again." }
}

