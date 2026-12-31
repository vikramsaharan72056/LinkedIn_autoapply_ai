import React, { useCallback, useEffect, useState } from 'react';
import { AppState, PermissionsAndroid, Platform, Text, View } from 'react-native';
import { Camera, BatteryCharging, Settings as SettingsIcon } from 'lucide-react-native';
import { ScreenshotWatcher, type WatcherStatus } from '../../modules/screenshot-watcher';
import { loadConnection } from '../lib/storage';
import { Button, Card, Muted, Row, Secondary, Toggle, toast } from '../ui';
import { colors, font } from '../theme';

/** Photos permission: Android 13+ asks for images, older versions for storage. "Allow all" is needed (not "limited"). */
async function askPhotos(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const sdk = ScreenshotWatcher?.sdkInt() ?? Number(Platform.Version);
  const perm = sdk >= 33 ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
  const r = await PermissionsAndroid.request(perm);
  if (sdk >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * Owner request 2026-12-28: an always-on service on the phone that (1) sends every new screenshot to the PC, where
 * job postings are applied to and anything else is deleted, with a few seconds to press "Don't send"; and (2) shows
 * what has waited too long for him on the PC (a form question after 2 minutes, alerts and Claude Code after 10).
 */
export const ScreenshotWatcherCard: React.FC = () => {
  const [s, setS] = useState<WatcherStatus | null>(() => ScreenshotWatcher?.status() ?? null);
  const [busy, setBusy] = useState(false);
  const [watchScreens, setWatchScreens] = useState(() => s?.watchScreens ?? true);
  const [relay, setRelay] = useState(() => s?.relay ?? true);
  const refresh = useCallback(() => {
    if (!ScreenshotWatcher) return;
    const st = ScreenshotWatcher.status();
    setS(st);
    setWatchScreens(st.watchScreens);
    setRelay(st.relay);
  }, []);
  useEffect(() => {
    const t = setInterval(refresh, 5000);
    const sub = AppState.addEventListener('change', (a) => a === 'active' && refresh());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [refresh]);

  if (!ScreenshotWatcher) {
    return (
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Job screenshots</Text>
        <Muted>This build of the app has no screenshot watcher. Install the newer APK from the PC.</Muted>
      </Card>
    );
  }
  const W = ScreenshotWatcher;

  const start = async (screens = watchScreens, rel = relay) => {
    setBusy(true);
    try {
      if (screens && !(await askPhotos())) {
        toast.error('Allow access to ALL photos, or new screenshots cannot be seen');
        await W.openAppSettings();
        return;
      }
      const c = await loadConnection();
      await W.start(c.url, c.token, 15, screens, rel);
      toast.success('Running in the background');
      if (!W.status().batteryUnrestricted) await W.askBatteryUnrestricted().catch(() => undefined);
    } catch (e: any) {
      toast.error(String(e?.message || e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const checkUpdate = async () => {
    if (!W.checkUpdate) return toast.error('This build has no update check');
    try {
      toast.success(await W.checkUpdate());
    } catch (e: any) {
      toast.error(String(e?.message || e));
    } finally {
      refresh();
    }
  };
  const stop = async () => {
    await W.stop();
    refresh();
  };
  const on = !!s?.enabled;

  return (
    <Card accent={on ? colors.green : undefined}>
      <Row gap={8}>
        <Camera size={16} color={on ? colors.green : colors.textMuted} />
        <Text style={{ color: colors.textPrimary, fontSize: font.md, fontWeight: '700', flex: 1 }}>Job screenshots + PC questions</Text>
        <Secondary style={{ color: on && s?.running ? colors.green : colors.textMuted }}>{on ? (s?.running ? 'Running' : 'Starting...') : 'Off'}</Secondary>
      </Row>
      <Muted style={{ marginTop: 6 }}>
        Every new screenshot goes to the PC after 15 seconds (press "Don't send" on the notification to stop it). The PC applies to job postings without judging them and deletes anything that is not a job.
      </Muted>
      <View style={{ marginTop: 8 }}>
        <Toggle label="Send new screenshots" value={watchScreens} onChange={(v) => (on ? start(v, relay) : setWatchScreens(v))} />
        <Toggle label="Show PC questions here" hint="Form question unanswered for 2 min; alerts and Claude Code for 10 min" value={relay} onChange={(v) => (on ? start(watchScreens, v) : setRelay(v))} />
      </View>
      {s ? (
        <Muted style={{ marginTop: 6 }}>
          {`${s.sent} sent${s.queued ? `, ${s.queued} waiting for the PC` : ''}${s.lastEvent ? ` · ${s.lastEvent}` : ''}`}
        </Muted>
      ) : null}
      {s?.lastError ? <Secondary style={{ marginTop: 4, color: colors.yellow }}>{s.lastError}</Secondary> : null}
      {on && s && !s.batteryUnrestricted ? (
        <Secondary style={{ marginTop: 4, color: colors.red }}>
          Android reports battery optimisation still on for AutoApply. Tap Battery and choose "Allow" / "Don't optimise". (Vivo's own "background activity" switch is separate and Android cannot see it.)
        </Secondary>
      ) : null}
      {W.fullScreenAllowed && !W.fullScreenAllowed() ? (
        <Secondary style={{ marginTop: 4, color: colors.red }}>
          PC questions cannot open the voice screen over the lock screen yet. Tap "Voice permission" and allow full-screen notifications for AutoApply.
        </Secondary>
      ) : null}
      {s?.lastCrash ? (
        <View style={{ marginTop: 8, padding: 8, borderRadius: 6, backgroundColor: '#3a1111' }}>
          <Text style={{ color: colors.red, fontWeight: '700', marginBottom: 4 }}>The app crashed last time. Read this to Claude:</Text>
          <Text selectable style={{ color: colors.textSecondary, fontSize: 11, fontFamily: 'monospace' }}>{s.lastCrash.slice(0, 700)}</Text>
          <Button title="Clear" variant="secondary" style={{ marginTop: 6, alignSelf: 'flex-start' }} onPress={() => { W.clearCrash?.(); refresh(); }} />
        </View>
      ) : null}
      <Muted style={{ marginTop: 6 }}>{`App version ${s?.installedVersion ?? '?'}${s?.updateStatus ? ` · ${s.updateStatus}` : ''}`}</Muted>
      <Row gap={8} wrap style={{ marginTop: 10 }}>
        {on ? <Button title="Turn off" variant="secondary" onPress={stop} /> : <Button title="Turn on" variant="primary" loading={busy} onPress={() => start()} />}
        <Button title="Battery" variant="secondary" icon={<BatteryCharging size={14} color="#fff" />} onPress={() => W.askBatteryUnrestricted().catch(() => undefined)} />
        <Button title="App settings" variant="secondary" icon={<SettingsIcon size={14} color="#fff" />} onPress={() => W.openAppSettings().catch(() => undefined)} />
        <Button title="Check for update" variant="secondary" onPress={checkUpdate} />
        {W.testVoice ? <Button title="Test voice" variant="secondary" onPress={() => { try { W.testVoice?.(); } catch {} }} /> : null}
        {W.openFullScreenSettings ? <Button title="Voice permission" variant="secondary" onPress={() => W.openFullScreenSettings?.().catch(() => undefined)} /> : null}
      </Row>
    </Card>
  );
};
