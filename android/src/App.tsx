import React, { useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform, Alert } from 'react-native';
import { AppNavigator } from './navigation/AppNavigator';
import { setupNotificationHandler, processIncomingNotification } from './services/NotificationListener';
import { scheduleDailyDigest } from './services/DailyDigest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from './config';

async function requestNotificationPermissions() {
  if (!Device.isDevice) return;

  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return;

  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') {
    Alert.alert(
      'Notifications Disabled',
      'Enable notifications in system settings to receive job alerts and daily digests.',
    );
  }
}

export default function App() {
  useEffect(() => {
    setupNotificationHandler();
    requestNotificationPermissions();

    // Schedule daily digest at saved hour
    AsyncStorage.getItem(STORAGE_KEYS.DIGEST_HOUR).then((hour) => {
      scheduleDailyDigest(hour ? parseInt(hour, 10) : 9);
    });

    // Listen to incoming notifications (works for Expo push notifications)
    const sub = Notifications.addNotificationReceivedListener((notification) => {
      processIncomingNotification(notification);
    });

    return () => sub.remove();
  }, []);

  return (
    <NavigationContainer
      theme={{
        dark: true,
        colors: {
          primary: '#6366f1',
          background: '#0f0f1a',
          card: '#1a1a2e',
          text: '#ffffff',
          border: '#2a2a3e',
          notification: '#6366f1',
        },
      }}
    >
      <StatusBar style="light" backgroundColor="#0f0f1a" />
      <AppNavigator />
    </NavigationContainer>
  );
}
