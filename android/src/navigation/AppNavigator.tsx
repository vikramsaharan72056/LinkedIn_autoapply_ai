import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, LayoutGrid, MessageSquare, Zap } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, font } from '../theme';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import { ApplyScreen } from '../screens/ApplyScreen';
import { OutreachScreen } from '../screens/OutreachScreen';
import { DashboardScreen } from '../screens/DashboardScreen';
import { MoreScreen } from '../screens/MoreScreen';
import { ApplicationsScreen } from '../screens/ApplicationsScreen';
import { ApplicationDetailScreen } from '../screens/ApplicationDetailScreen';
import { AnalyticsScreen } from '../screens/AnalyticsScreen';
import { FollowUpsScreen } from '../screens/FollowUpsScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { AnswerBankScreen } from '../screens/AnswerBankScreen';
import { CommandsScreen } from '../screens/CommandsScreen';
import { ConnectionScreen } from '../screens/ConnectionScreen';

export type MoreStackParams = {
  MoreHome: undefined;
  Applications: undefined;
  ApplicationDetail: { id: string };
  Analytics: undefined;
  FollowUps: undefined;
  Profile: undefined;
  Settings: undefined;
  AnswerBank: undefined;
  Commands: undefined;
  Connection: undefined;
};

export type TabParams = {
  Apply: undefined;
  HR: undefined;
  Dashboard: undefined;
  More: undefined;
};

const Tab = createBottomTabNavigator<TabParams>();
const Stack = createNativeStackNavigator<MoreStackParams>();

const stackScreenOptions = {
  headerStyle: { backgroundColor: colors.bgSecondary },
  headerTintColor: colors.textPrimary,
  headerTitleStyle: { fontWeight: '700' as const, fontSize: font.lg },
  contentStyle: { backgroundColor: colors.bgPrimary },
};

function MoreStack() {
  return (
    <Stack.Navigator screenOptions={stackScreenOptions}>
      <Stack.Screen name="MoreHome" component={MoreScreen} options={{ title: 'More' }} />
      <Stack.Screen name="Applications" component={ApplicationsScreen} options={{ title: 'Applications' }} />
      <Stack.Screen name="ApplicationDetail" component={ApplicationDetailScreen} options={{ title: 'Application' }} />
      <Stack.Screen name="Analytics" component={AnalyticsScreen} options={{ title: 'Analytics' }} />
      <Stack.Screen name="FollowUps" component={FollowUpsScreen} options={{ title: 'Follow-ups' }} />
      <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
      <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Settings' }} />
      <Stack.Screen name="AnswerBank" component={AnswerBankScreen} options={{ title: 'Answer bank' }} />
      <Stack.Screen name="Commands" component={CommandsScreen} options={{ title: 'Commands' }} />
      <Stack.Screen name="Connection" component={ConnectionScreen} options={{ title: 'Connection' }} />
    </Stack.Navigator>
  );
}

/** HR tab badge: drafts waiting for the owner's Send, like the board's sidebar. */
function useWaitingCount(): number | undefined {
  const q = useQuery({ queryKey: keys.outreachAll, queryFn: apiClient.outreachList, refetchInterval: 30000, retry: false });
  const n = (q.data || []).filter((r) => !!r.contact && (r.status === 'draft' || r.status === 'sending')).length;
  return n > 0 ? n : undefined;
}

export function AppNavigator() {
  const waiting = useWaitingCount();
  // Android 15+ draws edge to edge: the three header-less tabs start below the status bar, the tab bar
  // sits above the gesture bar. The More tab holds a native stack whose header handles the top inset itself.
  const insets = useSafeAreaInsets();
  const topInset = { paddingTop: insets.top };
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.bgSecondary, borderTopColor: colors.border, height: 62 + insets.bottom, paddingBottom: 8 + insets.bottom, paddingTop: 6 },
        tabBarActiveTintColor: colors.brandLight,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tab.Screen name="Apply" component={ApplyScreen} options={{ sceneStyle: topInset, tabBarIcon: ({ color }) => <Zap size={20} color={color} /> }} />
      <Tab.Screen name="HR" component={OutreachScreen} options={{ title: 'HR messages', sceneStyle: topInset, tabBarBadge: waiting, tabBarBadgeStyle: { backgroundColor: colors.brand, fontSize: 10 }, tabBarIcon: ({ color }) => <MessageSquare size={20} color={color} /> }} />
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ sceneStyle: topInset, tabBarIcon: ({ color }) => <BarChart3 size={20} color={color} /> }} />
      <Tab.Screen name="More" component={MoreStack} options={{ tabBarIcon: ({ color }) => <LayoutGrid size={20} color={color} /> }} />
    </Tab.Navigator>
  );
}
