import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

/** The PC's Wi-Fi address for a real phone; the Android emulator reaches the PC through 10.0.2.2 (seen as loopback by the backend, so no token is needed there). */
export const DEFAULT_BACKEND_URL = Platform.OS === 'android' && !Device.isDevice ? 'http://10.0.2.2:3000' : 'http://192.168.31.69:3000';

const KEYS = { url: 'aa.backendUrl', token: 'aa.apiToken', prefs: 'aa.prefs' } as const;

let cached: { url: string; token: string } | null = null;

/** SecureStore is native only; on web (react-native-web smoke runs) fall back to AsyncStorage. */
async function secureGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return AsyncStorage.getItem(key);
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return AsyncStorage.getItem(key);
  }
}

async function secureSet(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') return AsyncStorage.setItem(key, value);
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    await AsyncStorage.setItem(key, value);
  }
}

export async function loadConnection(): Promise<{ url: string; token: string }> {
  if (cached) return cached;
  const url = (await AsyncStorage.getItem(KEYS.url)) || DEFAULT_BACKEND_URL;
  const token = (await secureGet(KEYS.token)) || '';
  cached = { url: url.replace(/\/$/, ''), token };
  return cached;
}

export async function saveConnection(next: { url?: string; token?: string }): Promise<{ url: string; token: string }> {
  const cur = await loadConnection();
  const url = (next.url ?? cur.url).trim().replace(/\/$/, '');
  const token = (next.token ?? cur.token).trim();
  await AsyncStorage.setItem(KEYS.url, url);
  await secureSet(KEYS.token, token);
  cached = { url, token };
  return cached;
}

export function connectionSync(): { url: string; token: string } {
  return cached || { url: DEFAULT_BACKEND_URL, token: '' };
}

export interface Prefs {
  showApplied: boolean;
  maxJobs: number;
  notifyQuestions: boolean;
  notifyPosts: boolean;
  notifyCommands: boolean;
  notifySessions: boolean;
  /** The "attention" alarm (owner alerts): alarm sound + long vibration while the app runs. */
  notifyAlerts: boolean;
}

const DEFAULT_PREFS: Prefs = { showApplied: false, maxJobs: 25, notifyQuestions: true, notifyPosts: true, notifyCommands: true, notifySessions: true, notifyAlerts: true };

export async function loadPrefs(): Promise<Prefs> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.prefs);
    return { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export async function savePrefs(p: Partial<Prefs>): Promise<Prefs> {
  const next = { ...(await loadPrefs()), ...p };
  await AsyncStorage.setItem(KEYS.prefs, JSON.stringify(next));
  return next;
}
