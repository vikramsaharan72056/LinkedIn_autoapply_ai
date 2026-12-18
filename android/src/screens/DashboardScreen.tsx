import React from 'react';
import { Dimensions, Pressable, RefreshControl, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { BarChart, PieChart } from 'react-native-gifted-charts';
import { ArrowRight, BarChart2, BriefcaseBusiness, CheckCircle2, Star, TrendingUp } from 'lucide-react-native';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Card, Empty, Muted, PageTitle, Row, Screen, Secondary, Spinner } from '../ui';
import { colors, font, radius, statusBadge } from '../theme';

export const STATUS_COLORS: Record<string, string> = {
  applied: '#3b82f6', viewed: '#a855f7', shortlisted: '#f59e0b', interview_scheduled: '#10b981', interview_done: '#06b6d4', offer: '#22c55e', rejected: '#ef4444', pending_review: '#6366f1', assessed: '#6366f1', awaiting_confirmation: '#f59e0b', failed: '#ef4444', skipped: '#475569',
};
export const PLATFORM_ICONS: Record<string, string> = { linkedin: '🔗', naukri: '📋', instahire: '⚡', wellfound: '🚀', indeed: '🔍', glassdoor: '🚪', cutshort: '✂️', internshala: '🎓', yc_jobs: '🦄', other: '💼' };
export const STATUS_LABELS: Record<string, string> = { applied: 'Applied', viewed: 'Viewed', shortlisted: 'Shortlisted', interview_scheduled: 'Interview', interview_done: 'Interview done', offer: 'Offer 🎉', rejected: 'Rejected', pending_review: 'Pending', assessed: 'Assessed', applying: 'Applying', awaiting_confirmation: 'Confirm', failed: 'Failed', skipped: 'Skipped', withdrawn: 'Withdrawn' };

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => <Badge variant={statusBadge(status)}>{STATUS_LABELS[status] || status}</Badge>;
export const fmtDate = (iso?: string, year = false) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: '2-digit' } : {}) }) : '—');
export const fmtSalary = (job?: { salaryParsedLpa?: number; salaryRaw?: string }) => (job?.salaryParsedLpa ? `₹${job.salaryParsedLpa} LPA` : job?.salaryRaw || '—');

/** The board's Dashboard: four stat cards, status pie, platform bars, recent applications. */
export const DashboardScreen: React.FC = () => {
  const nav = useNavigation<any>();
  const stats = useQuery({ queryKey: keys.stats, queryFn: apiClient.getStats, refetchInterval: 30000 });
  const recent = useQuery({ queryKey: keys.recent, queryFn: () => apiClient.getRecentApplications(8), refetchInterval: 30000 });
  const s = stats.data;
  const width = Dimensions.get('window').width - 32 - 24;
  const statusData = s ? Object.entries(s.byStatus).filter(([, v]) => v > 0).map(([k, v]) => ({ value: v, color: STATUS_COLORS[k] || colors.brand, text: k.replace(/_/g, ' ') })) : [];
  const platformData = s ? Object.entries(s.byPlatform).filter(([, v]) => v > 0).map(([k, v]) => ({ value: v, label: k.slice(0, 8), frontColor: colors.brand })) : [];
  const cards = [
    { label: 'Total Applied', value: s?.total ?? 0, icon: <BriefcaseBusiness size={18} color={colors.brand} />, change: `+${s?.last30Days ?? 0} this month` },
    { label: 'Response Rate', value: `${s?.responseRate ?? 0}%`, icon: <TrendingUp size={18} color={colors.green} />, change: 'Industry avg: 8%' },
    { label: 'Interviews', value: s?.byStatus?.['interview_scheduled'] ?? 0, icon: <Star size={18} color={colors.yellow} />, change: 'Active stage' },
    { label: 'Offers', value: s?.byStatus?.['offer'] ?? 0, icon: <CheckCircle2 size={18} color={colors.statusOffer} />, change: '🎉 Congratulations!' },
  ];
  return (
    <Screen refreshControl={<RefreshControl refreshing={stats.isFetching && !stats.isLoading} onRefresh={() => { stats.refetch(); recent.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Dashboard" subtitle="Your job application command center" />
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        {cards.map((c) => (
          <View key={c.label} style={{ width: '48%', flexGrow: 1, backgroundColor: colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 12 }}>
            {c.icon}
            <Text style={{ color: colors.textPrimary, fontSize: 24, fontWeight: '700', marginTop: 6 }}>{stats.isLoading ? '…' : c.value}</Text>
            <Muted size={font.xs}>{c.label}</Muted>
            <Text style={{ color: colors.green, fontSize: font.xs, marginTop: 2 }}>{c.change}</Text>
          </View>
        ))}
      </Row>
      <Card>
        <Row gap={8} style={{ marginBottom: 10 }}><BarChart2 size={16} color={colors.brandLight} /><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Status Distribution</Text></Row>
        {statusData.length ? (
          <Row gap={12} align="center">
            <PieChart data={statusData} donut radius={70} innerRadius={42} innerCircleColor={colors.bgCard} />
            <View style={{ flex: 1, gap: 4 }}>
              {statusData.map((d) => (
                <Row key={d.text} gap={6}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: d.color }} /><Secondary size={font.xs}>{d.text} · {d.value}</Secondary></Row>
              ))}
            </View>
          </Row>
        ) : <Empty text="No applications yet" />}
      </Card>
      <Card>
        <Row gap={8} style={{ marginBottom: 10 }}><TrendingUp size={16} color={colors.brandLight} /><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>By Platform</Text></Row>
        {platformData.length ? (
          <BarChart data={platformData} width={width} height={160} barWidth={26} spacing={18} roundedTop noOfSections={4} yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }} xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }} yAxisThickness={0} xAxisThickness={0} rulesColor={colors.border} />
        ) : <Empty text="No data yet" />}
      </Card>
      <Card>
        <Row gap={8} style={{ marginBottom: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Recent Applications</Text>
            <Muted size={font.xs}>Your latest job applications</Muted>
          </View>
          <Pressable onPress={() => nav.navigate('More', { screen: 'Applications' })} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Secondary>View All</Secondary><ArrowRight size={14} color={colors.textSecondary} /></Pressable>
        </Row>
        {recent.isLoading ? <Spinner /> : (recent.data || []).length === 0 ? <Empty text="No applications yet" hint='Open "Apply", scan your LinkedIn Jobs on the PC and let Claude assess the matches' /> : (recent.data || []).map((app) => (
          <Pressable key={app.id} onPress={() => nav.navigate('More', { screen: 'ApplicationDetail', params: { id: app.id } })} style={({ pressed }) => ({ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: pressed ? colors.bgCardHover : 'transparent' })}>
            <Row gap={8}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>{app.job?.company || '—'}</Text>
                <Secondary size={font.xs}>{app.job?.title || '—'}</Secondary>
                <Muted size={font.xs}>{PLATFORM_ICONS[app.job?.platform] || '💼'} {app.job?.platform} · <Text style={{ color: colors.green }}>{fmtSalary(app.job)}</Text> · {fmtDate(app.appliedAt || app.createdAt || app.updatedAt)}</Muted>
              </View>
              <StatusBadge status={app.status} />
            </Row>
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
};
