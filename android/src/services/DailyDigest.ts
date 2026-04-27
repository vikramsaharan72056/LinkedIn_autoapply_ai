import * as Notifications from 'expo-notifications';
import { getStats } from '../api';

export async function scheduleDailyDigest(hour = 9): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();

  await Notifications.scheduleNotificationAsync({
    content: {
      title: '⚡ AutoApply AI',
      body: 'Tap to see your daily application summary',
    },
    trigger: {
      hour,
      minute: 0,
      repeats: true,
    },
  });
}

export async function sendImmediateDigest(): Promise<void> {
  try {
    const stats = await getStats();
    const body =
      stats.total === 0
        ? 'No applications yet. Open the app to get started.'
        : `${stats.last30Days} applied this month • ${stats.responseRate}% response rate • ${stats.byStatus['offer'] ?? 0} offers`;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: '⚡ AutoApply AI — Daily Digest',
        body,
      },
      trigger: null,
    });
  } catch (err) {
    console.error('[DailyDigest] Failed to send digest:', err);
  }
}
