# AutoApply AI — Android app

The AutoApply board as a native Android app (Expo SDK 58 / React Native 0.88). It talks to the same
backend as the web board on the PC and shows everything the board shows: the Apply page with the
command bar, jobs, assessment panel, HR messages, sessions, today's post, autopilot, email alerts and
the engine log; the HR messages page; Dashboard; Applications and their detail; Analytics; Follow-ups;
Profile; Settings (all nine sections); the Answer bank; the Commands history. Easy Apply questions and
the review-before-submit step pop up on the phone exactly as on the board.

Nothing runs on the phone itself: the LinkedIn automation, Claude Desktop and the engine stay on the
PC. The phone is a remote control that works from the couch or from outside the house.

## Install on your phone

1. On the PC, build the APK once (needs the per-user toolchain from `PLAN.md` P5, already set up):
   `powershell -ExecutionPolicy Bypass -File android\scripts\build-apk.ps1`
   Run it from PowerShell, not Git Bash. It copies the project to `C:\aa2` (Windows path-length limit),
   builds for arm64 in about 4 minutes and puts the APK in `backend/generated/apk/autoapply.apk`, which
   the backend serves. The APK is signed with the Android debug key, which is fine for installing on your
   own phone; Play Protect may ask once whether to install an app from an unknown developer.
2. On the phone (same Wi-Fi as the PC), open `http://<pc-ip>:3000/generated/apk/autoapply.apk` in the
   browser. The board's **Settings → Phone app** card shows the exact address. Allow installs from the
   browser when Android asks, then install. Android 7 or newer, 64-bit phone (every phone since 2017).
3. Open the app → **More → Connection**. Enter the backend address and the **API token** from the same
   Settings card, press **Test**, then **Save**.
4. If the phone cannot reach the PC: allow Node.js through Windows Firewall on private networks (or add
   an inbound rule for TCP 3000). Away from home: install Tailscale on both devices and use the PC's
   Tailscale address.

## Security

The backend only answers requests from other devices when they carry the token (header `x-api-token`,
or `?token=` for images, PDFs and the socket). Requests from the PC itself need nothing, so the web
board and Claude Desktop keep working unchanged. The token is generated on first start and stored in
`backend/data/settings.json` under `security.apiToken`.

## Notifications and the attention alarm

While the app runs it mirrors the board's events as phone notifications (questions, review steps,
today's post, pending commands, session summaries) on the ordinary channel.

The owner alarm (what the PC speaks aloud and repeats until "I'm here") can go to the phone instead:
**Settings → Sessions & owner alerts → Attention alarm goes to** (PC, phone, or both; also on the
board). On the phone it is a notification on the "Attention alarm" channel: `assets/alarm.wav` on the
alarm audio stream (loud even with media muted), long vibration, shown on the lock screen, repeated on
the same schedule as the spoken alert and taken down when "I'm here" is pressed on the phone or the
board. The alarm's volume and sound follow the channel in Android's notification settings for the app.

**With the app open** the alarm arrives over the live socket, nothing else needed.

**With the app closed** the backend must push through Firebase Cloud Messaging (one-time setup,
free, about ten minutes, all on the owner's side):

1. [console.firebase.google.com](https://console.firebase.google.com): add a project, then add an
   Android app with package name `com.autoapply.ai`. Download its `google-services.json` and save it as
   `android/google-services.json` (git-ignored; `app.config.js` picks it up).
2. Project settings → Service accounts → Generate new private key. Save the JSON as
   `backend/data/firebase-service-account.json` (git-ignored; or set `FIREBASE_SERVICE_ACCOUNT` to its
   path). The backend reads it on every send, no restart needed.
3. Rebuild the APK (`android\scripts\build-apk.ps1`) and reinstall it. On start the app registers its
   Firebase device token (`POST /push/register`); the board's Phone app card then shows "Firebase push
   configured" and the **Test the alarm** button rings the phone.

No Expo account is involved: the backend talks to the FCM HTTP v1 API directly with the service account.

## Development

- `npm run typecheck` and `npm run lint` must pass; `npx expo-doctor` should report 20/20.
- `npm run export:web` renders the app through react-native-web into `dist-web/` as a smoke test
  without a device.
- `npx expo start` + the Expo Go app (SDK 58) on the phone gives live reload without a native build.
- `npx expo prebuild --platform android` regenerates the native project; it is ignored by git.

### Toolchain on this PC (set up 16 Oct 2026, no admin needed)

Everything lives under `C:\Users\<you>\android-toolchain`: Temurin JDK 17, the SDK (command-line tools
23.0 with the new `android` CLI, platform-tools, platforms 35-37, build-tools 35-37, NDK 27.1, CMake,
emulator 37.2) and the Gradle 9.4.1 zip. `JAVA_HOME`, `ANDROID_HOME`, `GRADLE_OPTS` and the tool
directories are user environment variables, so open a new terminal after the first setup.

- Emulator: `emulator -avd Pixel_8_API_36` (Pixel 8, Android 16.1 Google APIs x86_64, 4 GB RAM,
  hardware keyboard; boots in about a minute on Windows Hypervisor Platform). `adb devices` then shows
  `emulator-5554`, and `npx expo run:android` installs a debug build straight into it.
- Packages: `android sdk list`, `android sdk install "<package>"`. Downloads through the Java tools are
  very slow on this connection; for anything above ~100 MB fetch the zip with `curl` in parallel ranges
  from `https://dl.google.com/android/repository/...` and let `android sdk install` or a hand-written
  `package.xml` register it (see the memory notes).
- The administrator-only pieces (Android Studio, optional Google USB driver, Windows Hypervisor Platform
  if the emulator ever reports it missing) are in `scripts/admin-setup.ps1`, which re-launches itself
  elevated. Point Android Studio's first-run wizard at the existing SDK folder.
### Installing without downloading: adb and the development build

Once the phone is visible to adb, every build lands on it by itself and the browser download is
never needed again.

- **USB:** on the phone enable Developer options (Settings → About phone → tap Build number seven
  times), then Developer options → USB debugging. Plug in the cable and accept the "Allow USB
  debugging?" prompt (tick "Always allow from this computer"). `npm run phone:devices` lists it.
- **Wi-Fi instead of a cable (Android 11+):** Developer options → Wireless debugging → "Pair device
  with pairing code", then once
  `powershell -ExecutionPolicy Bypass -File scripts\phone-wifi.ps1 -Pair <ip>:<pairing-port> -Code <code>`.
  From then on `npm run phone:wifi` finds the phone's connect port over mDNS (it changes after every
  reboot) and connects; no port to read off the screen. Wireless debugging must stay switched on.
- `scripts/build-apk.ps1` installs on every attached device after building and launches the app
  (`-NoInstall` to skip). `npm run phone:install` installs the last release build by hand.
- **Live reload:** `npm run build:dev` builds and installs the development build once
  (`autoapply-dev.apk`, same package name, replaces the release app). Then `npm run dev` starts Metro
  and the app reloads on every saved file; over USB the script already forwards port 8081 to the
  phone, over Wi-Fi the dev build finds Metro on the LAN. Only native changes (new packages,
  app.json plugins, the sound file) need a build again. Switch back to the release app with
  `npm run build:apk` or `npm run phone:install`.

## Layout

```
App.tsx                      root: query client, navigation, socket, notifications, live modals, toasts
src/lib/api.ts               typed client, one to one with frontend/src/lib/api.ts
src/lib/socket.ts            one socket.io connection, 15 events -> query invalidation and modals
src/lib/storage.ts           backend URL (AsyncStorage) and token (SecureStore), per-screen prefs
src/lib/notifications.ts     permission, local notifications, Expo push registration
src/theme.ts, src/ui/        the board's colours and a small component kit
src/navigation/              tabs: Apply, HR, Dashboard, More (stack with the other screens)
src/components/apply/        the Apply page's cards
src/components/              CommandBar, OutreachBlock (shared with the HR screen)
src/screens/                 one file per page
scripts/build-apk.ps1        release APK build + publish to the backend
PLAN.md                      the plan this was built from, with the parity checklist
```
