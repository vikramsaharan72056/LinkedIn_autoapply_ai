// The full board app (all screens), switched off 2026-12-28 while the app is cut down to the screenshot feature.
// To bring it back: in App.tsx export this instead, restore the plugins/packages listed in android/LIGHT-MODE.md.
import React, { useEffect, useState } from 'react';
import { NavigationContainer, DarkTheme } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { View } from 'react-native';
import { queryClient } from './src/lib/query';
import { live } from './src/lib/socket';
import { loadConnection } from './src/lib/storage';
import { setupNotifications, registerForPush, notifyLocal, notifyAlert, dismissAlerts } from './src/lib/notifications';
import { AppNavigator } from './src/navigation/AppNavigator';
import { ToastHost, Spinner } from './src/ui';
import { colors } from './src/theme';
import { LiveModals } from './src/screens/LiveModals';
import { ScreenshotWatcher } from './modules/screenshot-watcher';


const navTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, primary: colors.brand, background: colors.bgPrimary, card: colors.bgSecondary, text: colors.textPrimary, border: colors.border, notification: colors.brand },
};

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    (async () => {
      const conn = await loadConnection();
      // The always-on screenshot watcher / PC-question relay: keep its address and token current and restart it
      // if Android stopped it while the app was closed.
      if (ScreenshotWatcher) {
        try {
          ScreenshotWatcher.configure(conn.url, conn.token);
          ScreenshotWatcher.ensureRunning();
        } catch {
          // older native build or a refused background start: the More screen card shows the state
        }
      }
      await live.connect();
      const granted = await setupNotifications();
      if (granted) registerForPush().catch(() => undefined);
      setReady(true);
    })();
    // Mirror the board's spoken/visual alerts with phone notifications while the app runs.
    const offQ = live.onQuestion((q) => q && notifyLocal('question', 'LinkedIn is asking something', `${q.company}: ${q.question}`));
    const offC = live.onConfirm((c) => c && notifyLocal('question', 'Review before submit', `${c.company}: the Easy Apply form is ready for your check`));
    const offLog = live.onLog((d) => {
      if (d.stage === 'post') notifyLocal('post', "Today's LinkedIn post", d.status);
      else if (d.stage === 'command_pending') notifyLocal('command', 'Needs your confirmation', d.status);
      else if (d.stage === 'session_end' || d.stage === 'session_summary') notifyLocal('session', 'Session finished', d.status);
    });
    // The owner alarm (what the PC used to speak): alarm sound + vibration until "I'm here" is pressed.
    const offA = live.onAlert((a) => (a ? notifyAlert(a.kind, a.text) : dismissAlerts()));
    return () => {
      offQ();
      offC();
      offLog();
      offA();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <NavigationContainer theme={navTheme}>
          <StatusBar style="light" />
          {ready ? <AppNavigator /> : <View style={{ flex: 1, backgroundColor: colors.bgPrimary, alignItems: 'center', justifyContent: 'center' }}><Spinner size="large" /></View>}
          <LiveModals />
          <ToastHost />
        </NavigationContainer>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
