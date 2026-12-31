# Light mode (2026-12-28)

The owner asked for the app to be cut down to the screenshot feature only, as light as possible.
Nothing was uninstalled; the rest is switched off and can be restored.

- `App.tsx` exports `src/screens/ScreenshotOnlyApp.tsx` (PC connection, screenshot watcher card, update check).
  The full board app is kept unchanged in `App.full.tsx`.
- Not linked into the APK: `package.json` > `expo.autolinking.exclude` (expo-notifications, expo-dev-client,
  expo-image, expo-linear-gradient, expo-web-browser, expo-linking, expo-splash-screen) and
  `react-native.config.js` (react-native-screens).
- `app.json`: the plugins of expo-notifications, expo-web-browser and expo-splash-screen were removed. Previously:
  `["expo-splash-screen", { "image": "./assets/splash.png", "resizeMode": "contain", "backgroundColor": "#0a0e1a" }]`,
  `["expo-notifications", { "color": "#6366f1", "sounds": ["./assets/alarm.wav"] }]`, `"expo-web-browser"`;
  android.permissions was `["POST_NOTIFICATIONS", "VIBRATE", "INTERNET"]`.
- `scripts/build-apk.ps1` builds arm64-v8a only (every phone since 2017); pass `-Abis arm64-v8a,x86_64` for the emulator.

To restore the full app: point `App.tsx` back at `App.full.tsx`, delete the exclude list and `react-native.config.js`,
put the plugins back, and build with both ABIs if you use the emulator.
