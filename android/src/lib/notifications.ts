import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { apiClient } from './api';
import { loadPrefs } from './storage';

let ready = false;
/** Notification ids of live attention alarms, by alert kind, so an acknowledgement can dismiss them. */
const alarmIds = new Map<string, string>();

/**
 * Channels (Android decides sound and vibration per channel, not per notification):
 *  - autoapply: ordinary updates (questions, post ready, pending commands, session summaries);
 *  - attention: the owner alarm that used to be spoken on the PC. Plays assets/alarm.wav on the ALARM
 *    audio stream (loud even when media is muted), vibrates long, shows on the lock screen.
 * Ask for permission once and set the foreground behaviour (show banners while the app is open).
 */
export async function setupNotifications(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('autoapply', { name: 'AutoApply', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 250, 250, 250], lightColor: '#6366f1' });
    await Notifications.setNotificationChannelAsync('attention', {
      name: 'Attention alarm',
      description: 'Owner alerts: sessions, questions from LinkedIn, Claude Desktop needed. Repeats until you press "I\'m here".',
      importance: Notifications.AndroidImportance.MAX,
      sound: 'alarm.wav',
      audioAttributes: { usage: Notifications.AndroidAudioUsage.ALARM, contentType: Notifications.AndroidAudioContentType.SONIFICATION, flags: { enforceAudibility: true, requestHardwareAudioVideoSynchronization: false } },
      vibrationPattern: [0, 600, 300, 600, 300, 1000, 400, 600, 300, 600],
      enableVibrate: true,
      enableLights: true,
      lightColor: '#ef4444',
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      showBadge: true,
    });
  }
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  ready = status === 'granted';
  return ready;
}

/** Local notification right now on the ordinary channel (used for socket events while the app runs). */
export async function notifyLocal(kind: 'question' | 'post' | 'command' | 'session', title: string, body: string): Promise<void> {
  if (!ready || Platform.OS === 'web') return;
  const prefs = await loadPrefs();
  if (kind === 'question' && !prefs.notifyQuestions) return;
  if (kind === 'post' && !prefs.notifyPosts) return;
  if (kind === 'command' && !prefs.notifyCommands) return;
  if (kind === 'session' && !prefs.notifySessions) return;
  await Notifications.scheduleNotificationAsync({ content: { title, body: body.slice(0, 240), data: { kind } }, trigger: Platform.OS === 'android' ? { channelId: 'autoapply' } : null }).catch(() => undefined);
}

/**
 * The attention alarm: one live notification per alert kind (a repeat replaces the previous one), on the
 * alarm channel. Mirrors the backend's spoken repeats while the app is open; Firebase push covers the rest.
 */
export async function notifyAlert(alertKind: string, text: string): Promise<void> {
  if (!ready || Platform.OS === 'web') return;
  const prefs = await loadPrefs();
  if (!prefs.notifyAlerts) return;
  const previous = alarmIds.get(alertKind);
  if (previous) await Notifications.dismissNotificationAsync(previous).catch(() => undefined);
  const id = await Notifications.scheduleNotificationAsync({
    content: { title: 'AutoApply needs you', body: text.slice(0, 240), data: { kind: 'alert', alertKind }, sound: 'alarm.wav', priority: Notifications.AndroidNotificationPriority.MAX, sticky: false, autoDismiss: true },
    trigger: Platform.OS === 'android' ? { channelId: 'attention' } : null,
  }).catch(() => null);
  if (id) alarmIds.set(alertKind, id);
}

/** "I'm here" pressed anywhere (board or phone): take the alarms down. */
export async function dismissAlerts(alertKind?: string): Promise<void> {
  if (Platform.OS === 'web') return;
  const kinds = alertKind ? [alertKind] : Array.from(alarmIds.keys());
  for (const k of kinds) {
    const id = alarmIds.get(k);
    if (id) await Notifications.dismissNotificationAsync(id).catch(() => undefined);
    alarmIds.delete(k);
  }
}

/**
 * Register this phone for push. The standalone APK uses the Firebase device token (needs the owner's
 * google-services.json baked in, see README); without it the call throws and the phone simply relies on the
 * socket while the app is open. Silent either way.
 */
export async function registerForPush(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice || !ready) return null;
  try {
    const device = await Notifications.getDevicePushTokenAsync();
    const token = String(device.data);
    if (!token) return null;
    await apiClient.registerPush(token, Platform.OS, 'fcm').catch(() => undefined);
    return token;
  } catch {
    return null;
  }
}
