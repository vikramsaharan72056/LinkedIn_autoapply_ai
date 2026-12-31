import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export interface WatcherStatus {
  enabled: boolean;
  running: boolean;
  queued: number;
  sent: number;
  delaySec: number;
  watchScreens: boolean;
  relay: boolean;
  lastEvent: string;
  lastError: string;
  batteryUnrestricted: boolean;
  installedVersion?: number;
  updateStatus?: string;
  lastCrash?: string;
}

interface NativeWatcher {
  start(baseUrl: string, token: string, delaySec: number, watchScreens: boolean, relay: boolean): Promise<boolean>;
  configure(baseUrl: string, token: string): void;
  stop(): Promise<boolean>;
  ensureRunning(): boolean;
  status(): WatcherStatus;
  askBatteryUnrestricted(): Promise<boolean>;
  openAppSettings(): Promise<boolean>;
  sdkInt(): number;
  checkUpdate?(): Promise<string>;
  clearCrash?(): void;
  fullScreenAllowed?(): boolean;
  openFullScreenSettings?(): Promise<boolean>;
  testVoice?(): boolean;
}

/** Null on web and in builds made before the module existed (the card then explains that a new APK is needed). */
export const ScreenshotWatcher: NativeWatcher | null = Platform.OS === 'android' ? requireOptionalNativeModule<NativeWatcher>('ScreenshotWatcher') : null;
