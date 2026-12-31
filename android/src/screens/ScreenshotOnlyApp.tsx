import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ScreenshotWatcher } from '../../modules/screenshot-watcher';
import { ScreenshotWatcherCard } from '../components/ScreenshotWatcherCard';
import { loadConnection, saveConnection } from '../lib/storage';
import { Button, Card, Input, Muted, Row, ToastHost, toast } from '../ui';
import { colors, font } from '../theme';

/**
 * Owner request 2026-12-28: a cut-down app with only the screenshot feature while it is being tested. One screen:
 * the PC address and token, the screenshot watcher card, and the update check. Nothing else runs (no live socket,
 * no push registration, no other screens).
 */
export const ScreenshotOnlyApp: React.FC = () => {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    (async () => {
      const c = await loadConnection();
      setUrl(c.url);
      setToken(c.token);
      setLoaded(true);
      try {
        ScreenshotWatcher?.configure(c.url, c.token);
        ScreenshotWatcher?.ensureRunning();
      } catch {
        // the card shows the state
      }
    })();
  }, []);

  const save = async () => {
    setTesting(true);
    try {
      const c = await saveConnection({ url, token });
      ScreenshotWatcher?.configure(c.url, c.token);
      const r = await fetch(`${c.url}/phone/pending`, { headers: { 'x-api-token': c.token } });
      if (r.ok) toast.success('Connected to the PC');
      else if (r.status === 401) toast.error('The PC refused the token');
      else toast.error(`The PC answered ${r.status}`);
    } catch (e: any) {
      toast.error(`PC not reachable: ${String(e?.message || e)}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          <Text style={{ color: colors.textPrimary, fontSize: font.xxl, fontWeight: '800' }}>AutoApply</Text>
          <Muted>Screenshot test mode: only the screenshot feature is switched on.</Muted>
          <Card>
            <Text style={{ color: colors.textPrimary, fontWeight: '700', marginBottom: 6 }}>PC connection</Text>
            {loaded ? (
              <View style={{ gap: 8 }}>
                <Input label="PC address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} />
                <Input label="API token" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
                <Row>
                  <Button title="Save and test" variant="primary" loading={testing} onPress={save} />
                </Row>
              </View>
            ) : (
              <Muted>Loading...</Muted>
            )}
          </Card>
          <ScreenshotWatcherCard />
        </ScrollView>
      </SafeAreaView>
      <ToastHost />
    </SafeAreaProvider>
  );
};
