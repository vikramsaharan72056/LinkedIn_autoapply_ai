import React from 'react';
import { Dimensions, RefreshControl, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { BarChart, LineChart } from 'react-native-gifted-charts';
import { Award, BarChart2, Calendar, Clock, Target, TrendingUp } from 'lucide-react-native';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import { Card, Empty, Muted, PageTitle, Row, Screen, Secondary } from '../ui';
import { colors, font, radius } from '../theme';

interface AnalyticsData {
  weeklyApplications: { week: string; count: number }[];
  topCompanies: { company: string; count: number }[];
  successRate: number;
  avgResponseTime: number;
  platformSuccess: { platform: string; applications: number; responses: number }[];
}

/** The Analytics page: summary cards, weekly line, platform bars (applications vs responses), top companies. */
export const AnalyticsScreen: React.FC = () => {
  const analytics = useQuery<AnalyticsData>({ queryKey: keys.analytics, queryFn: apiClient.getAnalytics, staleTime: 60_000 });
  const stats = useQuery({ queryKey: keys.stats, queryFn: apiClient.getStats, staleTime: 60_000 });
  const a = analytics.data;
  const loading = analytics.isLoading || stats.isLoading;
  const width = Dimensions.get('window').width - 32 - 24;
  const cards = [
    { label: 'Success Rate', value: `${a?.successRate ?? 0}%`, icon: <Target size={18} color={colors.green} />, sub: 'Applications with positive outcomes' },
    { label: 'Avg Response Time', value: `${a?.avgResponseTime ?? 0}d`, icon: <Clock size={18} color={colors.yellow} />, sub: 'Average days to first response' },
    { label: 'This Month', value: stats.data?.last30Days ?? 0, icon: <Calendar size={18} color={colors.brand} />, sub: 'Applications in last 30 days' },
    { label: 'Offers Received', value: stats.data?.byStatus?.['offer'] ?? 0, icon: <Award size={18} color={colors.statusOffer} />, sub: 'Total job offers' },
  ];
  const weekly = (a?.weeklyApplications || []).map((w) => ({ value: w.count, label: w.week.slice(-5), dataPointText: String(w.count) }));
  const platform = (a?.platformSuccess || []).flatMap((p) => [
    { value: p.applications, label: p.platform.slice(0, 8), spacing: 2, labelWidth: 60, frontColor: colors.brand },
    { value: p.responses, frontColor: colors.green },
  ]);
  const max = a?.topCompanies?.[0]?.count || 1;
  return (
    <Screen refreshControl={<RefreshControl refreshing={analytics.isFetching && !analytics.isLoading} onRefresh={() => { analytics.refetch(); stats.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Analytics" subtitle="Insights into your job application performance" />
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        {cards.map((c) => (
          <View key={c.label} style={{ width: '48%', flexGrow: 1, backgroundColor: colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 12 }}>
            {c.icon}
            <Text style={{ color: colors.textPrimary, fontSize: 24, fontWeight: '700', marginTop: 6 }}>{loading ? '…' : c.value}</Text>
            <Muted size={font.xs}>{c.label}</Muted>
            <Text style={{ color: colors.green, fontSize: font.xs, marginTop: 2 }}>{c.sub}</Text>
          </View>
        ))}
      </Row>
      <Card>
        <Row gap={8} style={{ marginBottom: 10 }}>
          <TrendingUp size={16} color={colors.brandLight} />
          <View><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Weekly Applications</Text><Muted size={font.xs}>Applications submitted per week over the last 8 weeks</Muted></View>
        </Row>
        {weekly.length ? (
          <LineChart data={weekly} width={width - 30} height={180} color={colors.brand} thickness={2.5} dataPointsColor={colors.brandLight} textColor={colors.textSecondary} textFontSize={10} yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }} xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }} yAxisThickness={0} xAxisThickness={0} rulesColor={colors.border} noOfSections={4} curved spacing={Math.max(30, (width - 60) / Math.max(1, weekly.length))} initialSpacing={10} />
        ) : <Empty text="No weekly data yet" hint="Start applying to jobs to see your weekly activity" />}
      </Card>
      <Card>
        <Row gap={8} style={{ marginBottom: 10 }}>
          <BarChart2 size={16} color={colors.brandLight} />
          <View><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Platform Performance</Text><Muted size={font.xs}>Applications sent vs. responses received per platform</Muted></View>
        </Row>
        {platform.length ? (
          <View>
            <BarChart data={platform} width={width} height={180} barWidth={18} spacing={24} roundedTop noOfSections={4} yAxisTextStyle={{ color: colors.textMuted, fontSize: 10 }} xAxisLabelTextStyle={{ color: colors.textMuted, fontSize: 10 }} yAxisThickness={0} xAxisThickness={0} rulesColor={colors.border} />
            <Row gap={12} style={{ marginTop: 6 }}>
              <Row gap={4}><View style={{ width: 8, height: 8, backgroundColor: colors.brand, borderRadius: 2 }} /><Secondary size={font.xs}>Applications</Secondary></Row>
              <Row gap={4}><View style={{ width: 8, height: 8, backgroundColor: colors.green, borderRadius: 2 }} /><Secondary size={font.xs}>Responses</Secondary></Row>
            </Row>
          </View>
        ) : <Empty text="No platform data yet" hint="Apply to jobs across different platforms to see performance comparisons" />}
      </Card>
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Top Companies Applied To</Text>
        <Muted size={font.xs} style={{ marginBottom: 10 }}>Companies you have applied to most frequently</Muted>
        {(a?.topCompanies || []).length ? (a?.topCompanies || []).slice(0, 10).map((item, i) => (
          <Row key={item.company} gap={10} style={{ marginBottom: 8 }}>
            <Muted size={font.xs} style={{ width: 16, textAlign: 'right' }}>{i + 1}</Muted>
            <Text style={{ color: colors.textPrimary, fontSize: font.sm, fontWeight: '600', width: 120 }} numberOfLines={1}>{item.company}</Text>
            <View style={{ flex: 1, height: 6, backgroundColor: colors.bgSecondary, borderRadius: 3 }}><View style={{ width: `${Math.round((item.count / max) * 100)}%`, height: 6, backgroundColor: colors.brand, borderRadius: 3 }} /></View>
            <Text style={{ color: colors.brandLight, fontSize: font.xs, fontWeight: '700', width: 24, textAlign: 'right' }}>{item.count}</Text>
          </Row>
        )) : <Empty text="No company data yet" hint="Apply to jobs to see your most-targeted companies" />}
      </Card>
    </Screen>
  );
};
