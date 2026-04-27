import AsyncStorage from '@react-native-async-storage/async-storage';

export const DEFAULT_BACKEND_URL = 'http://192.168.1.100:3000';

export const STORAGE_KEYS = {
  BACKEND_URL: 'backend_url',
  AUTO_APPLY_ENABLED: 'auto_apply_enabled',
  MIN_SALARY: 'min_salary',
  TARGET_STACK: 'target_stack',
  DIGEST_HOUR: 'digest_hour',
};

export async function getBackendUrl(): Promise<string> {
  const url = await AsyncStorage.getItem(STORAGE_KEYS.BACKEND_URL);
  return url || DEFAULT_BACKEND_URL;
}

export async function saveBackendUrl(url: string): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.BACKEND_URL, url);
}

export async function getAutoApplyEnabled(): Promise<boolean> {
  const val = await AsyncStorage.getItem(STORAGE_KEYS.AUTO_APPLY_ENABLED);
  return val !== 'false'; // default true
}

export async function saveAutoApplyEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.AUTO_APPLY_ENABLED, String(enabled));
}
