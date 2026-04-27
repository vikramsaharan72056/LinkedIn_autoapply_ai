import * as Notifications from 'expo-notifications';
import { sendJobNotification } from '../api';

// Map Android package names → platform slugs
const JOB_PACKAGES: Record<string, string> = {
  'com.linkedin.android': 'linkedin',
  'com.naukri.jobs': 'naukri',
  'com.instahire.app': 'instahire',
  'com.indeed.jobsearch': 'indeed',
  'com.glassdoor.android': 'glassdoor',
  'com.cutshort.app': 'cutshort',
  'com.wellfound.app': 'wellfound',
  'com.internshala': 'internshala',
};

const JOB_KEYWORDS = [
  'job', 'position', 'role', 'hiring', 'opportunity', 'engineer',
  'developer', 'opening', 'vacancy', 'apply', 'career', 'recruiter',
  'new job', 'job alert', 'matches your profile',
];

export function isJobNotification(packageName: string, title: string, body: string): boolean {
  if (JOB_PACKAGES[packageName]) return true;
  const combined = (title + ' ' + body).toLowerCase();
  return JOB_KEYWORDS.some((kw) => combined.includes(kw));
}

export function extractJobUrl(text: string): string | undefined {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const matches = text.match(urlRegex);
  return matches?.[0];
}

export function detectPlatformFromPackage(packageName: string): string {
  return JOB_PACKAGES[packageName] || 'other';
}

export async function processIncomingNotification(
  notification: Notifications.Notification,
): Promise<void> {
  const { title = '', body = '' } = notification.request.content;
  // Expo doesn't expose the source packageName directly — the native module fills this
  const packageName: string =
    (notification.request.content.data?.packageName as string) || 'com.unknown';

  if (!isJobNotification(packageName, title, body)) return;

  const url = extractJobUrl(body);
  const platform = detectPlatformFromPackage(packageName);

  try {
    await sendJobNotification({
      platform,
      title,
      text: body,
      url,
      packageName,
      timestamp: Date.now(),
    });
    console.log(`[NotificationListener] Sent job notification to backend: ${title}`);
  } catch (err) {
    console.error('[NotificationListener] Failed to send job notification:', err);
  }
}

// Call this once at app startup
export function setupNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: true,
    }),
  });
}
