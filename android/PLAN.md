# Android app: full parity with the web board

Goal: the Expo app in this folder shows and does everything the React board does, against the same backend,
built and installed on the owner's phone. Written 16 Oct 2026 so the work can run end to end without
further instructions; each phase ends with a check that proves it.

## 0. Facts the plan is built on

- Web app: 9 pages + 5 components, ~5,000 lines, 75 API calls (`frontend/src/lib/api.ts`), 13 socket events
  (Apply page: hunt:status, jobs:scanned, assessment:received, apply:confirm_required, apply:question_required,
  apply:question_answered, post:update, alert:raised, alert:cleared, session:update, email:alerts, apply:status;
  Dashboard: application:update, job:processed). Static files through the API: post card image, review
  screenshot, tailored resume PDF.
- Settings: 9 sections (Job Filters, Platform Sessions, LinkedIn Easy Apply engine, Autopilot, Daily LinkedIn
  post, Sessions & owner alerts, LinkedIn email job alerts, Auto-Apply, Notifications) with ~60 fields, plus the
  Answer bank editor.
- Existing scaffold: Expo 52 / RN 0.76, three screens for an older design; nothing of it maps onto today's
  board except the backend-URL setting and the notification plumbing. It is replaced, not extended.
- Current versions on npm (16 Oct 2026): expo 58.0.x, react-native 0.88, react-query 5.104, socket.io-client
  4.8, lucide-react-native 1.57, react-native-gifted-charts 1.4. Expo Go on the Play Store is SDK 58.
- This PC: Windows 11, non-admin user, winget present, node 24, no Java, no Android SDK, no adb, no Expo
  account configured, 500 GB free on C:, Wi-Fi address 192.168.31.69. Downloads from dl.google.com and
  api.adoptium.net work.
- Backend: NestJS on port 3000, listens on all interfaces, CORS allows localhost origins only (native apps send
  no Origin header, so CORS does not apply to them), no authentication, socket.io on the same port.

## 1. Decisions

- Keep Expo (managed workflow + prebuild), upgrade to SDK 58. TypeScript strict. React Navigation 7:
  bottom tabs (Apply, HR, Dashboard, More) and a native stack under More (Applications, Application detail,
  Analytics, Follow-ups, Profile, Settings, Answer bank, Commands history).
- Data layer = the web app's `api.ts` ported one to one (same names, same types) over axios with the saved
  backend URL and API token; react-query with the same query keys; one socket.io connection shared by the app.
- Theme = the board's CSS tokens ported to `src/theme.ts`; a small UI kit (Card, Badge, Button, Input,
  TextArea, Select, Switch, Modal, Sheet, Toast, Section, Stat, Empty, Spinner) so screens read like the web.
- Charts: react-native-gifted-charts (bar, line, pie) for Dashboard and Analytics.
- Images (post card, review screenshot): expo-image. PDFs (tailored resume): opened in the system viewer.
- Notifications: socket events plus local notifications while the app runs; Expo push (FCM) is optional and
  needs the owner's Firebase project, so it is a documented switch, not a blocker.
- Security: the backend gets an API token (header `x-api-token`) required for requests that do not come from
  localhost; the web board keeps working unchanged; the app stores the token in SecureStore.
- Build: per-user toolchain under C:\Users\vikra (Temurin JDK 17 zip, Android command-line tools, platform
  tools, platform + build tools for the SDK Expo 58 needs), `expo prebuild`, Gradle `assembleRelease`. The APK is
  served by the backend at /generated/apk/autoapply.apk so the phone can download it from the LAN.
- Verification without a phone: tsc + eslint on the app, the app rendered through react-native-web
  (`expo export --platform web`) to catch runtime errors, and a contract script that calls every backend route
  the app uses. Device testing is the owner's part (install the APK, log in with the token).

## 2. Phases

### P1. Toolchain and skeleton
1. Replace package.json with the SDK 58 dependency set; `npm install`; `npx expo install --fix`.
2. `src/theme.ts`, `src/ui/*` kit, `src/lib/api.ts` (ported), `src/lib/socket.ts`, `src/lib/storage.ts`
   (backend URL, token), `src/lib/query.ts`.
3. Navigation shell with placeholder screens; Settings > Connection screen (URL, token, test).
4. Check: `npx tsc --noEmit`, `npx expo export --platform web` succeeds.

### P2. Backend enablers
1. `x-api-token` guard (settings.security.apiToken; generated on first start; printed on the Settings page of
   the board); loopback requests exempt.
2. `POST /push/register` (Expo push tokens) and AlertService -> Expo push when tokens exist.
3. Static route `/generated/apk` for the built APK.
4. Check: curl with and without the token from a non-loopback address.

### P3. Screens (parity, in this order)
1. Apply: alert banner, command bar, connection card, jobs card (scan, capture, hiring, notifications, list,
   select-all, queue for Claude Desktop, skip, open), assessment panel (assessment, resume preview, apply /
   stop / reset, screening answers, PDF, HR message block with connection row), session card, today's post
   card, autopilot card, email alerts card, console, Question modal, Confirm sheet.
2. HR messages: sections, counts, check pending, refresh, per-record block.
3. Dashboard: stats, charts, recent applications.
4. Applications + Application detail (status update, cover letter edit, JD, approve).
5. Analytics; Follow-ups; Profile (resume text, LinkedIn sync form, GitHub sync); Settings (all nine
   sections, every field) + Answer bank editor; Commands history.
6. Check after each screen: tsc, eslint, web export renders the screen without runtime errors.

### P4. Live updates and notifications
1. Socket wiring for all 13 events (query invalidation, question/confirm modals, console).
2. Local notifications for question_required, post_ready, command pending, session end, alert raised.
3. Optional Expo push: documented in README (needs google-services.json from the owner's Firebase project).

### P5. Build and install
1. Install JDK 17 and the Android SDK under the user profile (no admin); set JAVA_HOME / ANDROID_HOME for
   the build shell; accept licenses.
2. `npx expo prebuild --platform android --clean`; `gradlew assembleRelease`.
3. Copy the APK to backend/generated/apk/autoapply.apk; print the download URL and the token.
4. Owner's part: open the URL on the phone (same Wi-Fi), install, enter the URL and token in Settings. If the
   phone cannot reach the PC, allow Node through Windows Firewall when prompted, or install Tailscale on both.

### P6. Final verification
- tsc + eslint clean; web export clean; contract script green; README section with install steps; memory note.

## 3. Parity checklist (ticked as each lands)

- [x] Apply: alerts, command bar, connection, jobs, assessment panel, outreach block, session, post, autopilot,
      email alerts, console, question modal, confirm sheet
- [x] HR messages page
- [x] Dashboard
- [x] Applications + detail
- [x] Analytics
- [x] Follow-ups
- [x] Profile
- [x] Settings (9 sections) + Answer bank
- [x] Commands history
- [x] Socket events (15) + local notifications (Expo push for a closed app needs the owner's Firebase file)
- [x] API token + push registration + APK route on the backend (verified: LAN without token 401, with token 200)
- [x] APK built and served (`backend/generated/apk/autoapply.apk`, 29.7 MB, arm64-v8a, minSdk 24 / target 36,
      debug-signed; `GET /push/connection-info` lists it and the LAN download answers 200 without a token)

Verification done 16 Oct 2026: `npm run typecheck` clean, `npm run lint` clean, `npm run export:web` builds a 4 MB
bundle without errors; backend `tsc` clean; `/push/connection-info` returns the LAN address and token; contract check:
all 27 read routes the app uses answer 200 through `http://192.168.31.69:3000` with the token (401 without it).
Gradle `assembleRelease` succeeded in 3 min 56 s from the short copy at `C:\aa2` (see `scripts/build-apk.ps1` for the
Windows path-length workarounds: short real directory, `C:/aab/cxx` staging, arm64 only, no copied build state).
Device installation is the owner's step (PLAN P5.4).
