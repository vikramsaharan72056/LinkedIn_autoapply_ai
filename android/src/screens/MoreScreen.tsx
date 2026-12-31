import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, BookOpen, Briefcase, ChevronRight, MessageSquare, Plug, Settings, Terminal, User, Wifi, WifiOff } from 'lucide-react-native';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import { live } from '../lib/socket';
import type { MoreStackParams } from '../navigation/AppNavigator';
import { Card, Muted, PageTitle, Screen } from '../ui';
import { ScreenshotWatcherCard } from '../components/ScreenshotWatcherCard';
import { colors, font, spacing } from '../theme';

const items: { key: keyof MoreStackParams; label: string; hint: string; icon: React.ReactNode }[] = [
  { key: 'Applications', label: 'Applications', hint: 'Every application with status, notes and cover letter', icon: <Briefcase size={18} color={colors.brandLight} /> },
  { key: 'Analytics', label: 'Analytics', hint: 'Weekly volume, platforms, companies, response rate', icon: <BarChart3 size={18} color={colors.brandLight} /> },
  { key: 'FollowUps', label: 'Follow-ups', hint: 'Scheduled and pending follow-up messages', icon: <MessageSquare size={18} color={colors.brandLight} /> },
  { key: 'Commands', label: 'Commands', hint: 'History of what you asked the system to do', icon: <Terminal size={18} color={colors.brandLight} /> },
  { key: 'AnswerBank', label: 'Answer bank', hint: 'Answers to LinkedIn screening questions', icon: <BookOpen size={18} color={colors.brandLight} /> },
  { key: 'Profile', label: 'Profile', hint: 'Master resume, LinkedIn and GitHub sync', icon: <User size={18} color={colors.brandLight} /> },
  { key: 'Settings', label: 'Settings', hint: 'Filters, engine, autopilot, posts, sessions, email alerts', icon: <Settings size={18} color={colors.brandLight} /> },
  { key: 'Connection', label: 'Connection', hint: 'Backend address and API token', icon: <Plug size={18} color={colors.brandLight} /> },
];

export const MoreScreen: React.FC = () => {
  const nav = useNavigation<NativeStackNavigationProp<MoreStackParams>>();
  const [connected, setConnected] = useState(live.connected);
  useEffect(() => live.onStatus((s) => setConnected(s.connected)), []);
  const browser = useQuery({ queryKey: keys.browser, queryFn: apiClient.getBrowserStatus, refetchInterval: 20000, retry: false });
  return (
    <Screen>
      <PageTitle title="More" subtitle="Everything else from the board." />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {connected ? <Wifi size={16} color={colors.green} /> : <WifiOff size={16} color={colors.red} />}
          <Text style={{ color: colors.textPrimary, fontSize: font.md }}>{connected ? 'Live connection to the PC' : 'Not connected to the PC'}</Text>
        </View>
        <Muted style={{ marginTop: 4 }}>
          {browser.data ? (browser.data.connected ? `LinkedIn ${browser.data.kind === 'linkedin-app' ? 'app' : 'browser'} reachable${browser.data.loggedIn === false ? ', not logged in' : ''}` : `LinkedIn view unreachable${browser.data.error ? `: ${browser.data.error}` : ''}`) : browser.isError ? 'Backend not reachable. Check Connection.' : 'Checking the LinkedIn view...'}
        </Muted>
      </Card>
      <ScreenshotWatcherCard />
      <Card style={{ padding: 0 }}>
        {items.map((it, i) => (
          <Pressable key={it.key} onPress={() => nav.navigate(it.key as any)} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: spacing.md, backgroundColor: pressed ? colors.bgCardHover : 'transparent', borderTopWidth: i ? 1 : 0, borderTopColor: colors.border })}>
            {it.icon}
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.textPrimary, fontSize: font.md, fontWeight: '600' }}>{it.label}</Text>
              <Muted size={font.xs}>{it.hint}</Muted>
            </View>
            <ChevronRight size={16} color={colors.textMuted} />
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
};
