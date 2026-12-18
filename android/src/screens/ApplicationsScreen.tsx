import React, { useState } from 'react';
import { Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Filter } from 'lucide-react-native';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import type { MoreStackParams } from '../navigation/AppNavigator';
import { Button, Card, Empty, Muted, PageTitle, Row, Screen, Secondary, Select, Spinner } from '../ui';
import { colors, font } from '../theme';
import { StatusBadge, fmtDate, fmtSalary } from './DashboardScreen';

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'applied', label: 'Applied' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'interview_scheduled', label: 'Interview' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
];
const PLATFORM_OPTIONS = [
  { value: '', label: 'All Platforms' },
  { value: 'linkedin', label: '🔗 LinkedIn' },
  { value: 'naukri', label: '📋 Naukri' },
  { value: 'wellfound', label: '🚀 Wellfound' },
  { value: 'indeed', label: '🔍 Indeed' },
  { value: 'glassdoor', label: '🚪 Glassdoor' },
  { value: 'cutshort', label: '✂️ Cutshort' },
  { value: 'yc_jobs', label: '🦄 YC Jobs' },
  { value: 'other', label: '💼 Other' },
];

/** The Applications page: filters by status and platform, paged list, tap for detail. */
export const ApplicationsScreen: React.FC = () => {
  const nav = useNavigation<NativeStackNavigationProp<MoreStackParams>>();
  const [status, setStatus] = useState('');
  const [platform, setPlatform] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: [...keys.applications, status, platform, page],
    queryFn: () => apiClient.getApplications({ ...(status ? { status } : {}), ...(platform ? { platform } : {}), page, limit: 20 }),
  });
  return (
    <Screen refreshControl={<RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => { q.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Applications" subtitle={`${q.data?.total ?? 0} total applications tracked`} />
      <Card>
        <Row gap={8} align="flex-start">
          <Filter size={14} color={colors.textMuted} style={{ marginTop: 10 }} />
          <View style={{ flex: 1 }}>
            <Select value={status} options={STATUS_OPTIONS} onChange={(v) => { setStatus(v); setPage(1); }} />
          </View>
          <View style={{ flex: 1 }}>
            <Select value={platform} options={PLATFORM_OPTIONS} onChange={(v) => { setPlatform(v); setPage(1); }} />
          </View>
        </Row>
        {status || platform ? <Button title="Clear filters" size="sm" variant="ghost" onPress={() => { setStatus(''); setPlatform(''); }} style={{ alignSelf: 'flex-start' }} /> : null}
      </Card>
      <Card style={{ padding: 0 }}>
        {q.isLoading ? <View style={{ padding: 24 }}><Spinner /></View> : (q.data?.data || []).length === 0 ? <Empty text="No applications found" hint="Try clearing your filters or apply to some jobs first" /> : (q.data?.data || []).map((app, i) => (
          <Pressable key={app.id} onPress={() => nav.navigate('ApplicationDetail', { id: app.id })} style={({ pressed }) => ({ padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border, backgroundColor: pressed ? colors.bgCardHover : 'transparent' })}>
            <Row gap={8} align="flex-start">
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>{app.job?.company || '—'}</Text>
                <Secondary size={font.sm}>{app.job?.title || '—'}</Secondary>
                <Muted size={font.xs} style={{ marginTop: 2 }}>
                  {app.job?.platform} · <Text style={{ color: colors.green }}>{fmtSalary(app.job)}</Text> · {app.job?.isRemote ? '✅ Remote' : '🏢 On-site'} · {fmtDate(app.appliedAt || app.createdAt || app.updatedAt, true)}
                </Muted>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <StatusBadge status={app.status} />
                {app.job?.url ? <Pressable onPress={() => Linking.openURL(app.job.url)} hitSlop={8}><ExternalLink size={14} color={colors.textMuted} /></Pressable> : null}
              </View>
            </Row>
          </Pressable>
        ))}
        {q.data && q.data.pages > 1 ? (
          <Row gap={8} style={{ justifyContent: 'center', padding: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Button title="Previous" size="sm" variant="secondary" disabled={page === 1} onPress={() => setPage((p) => p - 1)} />
            <Muted>Page {page} of {q.data.pages}</Muted>
            <Button title="Next" size="sm" variant="secondary" disabled={page === q.data.pages} onPress={() => setPage((p) => p + 1)} />
          </Row>
        ) : null}
      </Card>
    </Screen>
  );
};
