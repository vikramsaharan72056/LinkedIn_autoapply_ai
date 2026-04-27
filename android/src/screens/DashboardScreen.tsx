import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useStats, useRecentApplications } from '../hooks/useApplications';
import { getBackendUrl } from '../config';

const STATUS_COLORS: Record<string, string> = {
  applied: '#3b82f6',
  viewed: '#a855f7',
  shortlisted: '#f59e0b',
  interview_scheduled: '#10b981',
  offer: '#22c55e',
  rejected: '#ef4444',
  pending_review: '#6366f1',
};

const STATUS_LABELS: Record<string, string> = {
  applied: 'Applied',
  viewed: 'Viewed',
  shortlisted: 'Shortlisted',
  interview_scheduled: 'Interview',
  interview_done: 'Interview Done',
  offer: 'Offer 🎉',
  rejected: 'Rejected',
  pending_review: 'Pending',
};

const PLATFORM_EMOJI: Record<string, string> = {
  linkedin: '🔗',
  naukri: '📋',
  instahire: '⚡',
  wellfound: '🚀',
  indeed: '🔍',
  glassdoor: '🚪',
  cutshort: '✂️',
  other: '💼',
};

export function DashboardScreen() {
  const { stats, loading: statsLoading, error } = useStats();
  const { applications, loading: appsLoading } = useRecentApplications(8);

  async function openWebDashboard() {
    const url = await getBackendUrl();
    const webUrl = url.replace(':3000', ':5173');
    Linking.openURL(webUrl);
  }

  const statCards = [
    { label: 'Total Applied', value: stats?.total ?? 0, color: '#6366f1' },
    { label: 'This Month', value: stats?.last30Days ?? 0, color: '#10b981' },
    { label: 'Response Rate', value: `${stats?.responseRate ?? 0}%`, color: '#f59e0b' },
    { label: 'Offers', value: stats?.byStatus?.offer ?? 0, color: '#22c55e' },
  ];

  return (
    <SafeAreaView style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={s.header}>
          <View>
            <Text style={s.title}>⚡ AutoApply AI</Text>
            <Text style={s.subtitle}>Job application dashboard</Text>
          </View>
          <TouchableOpacity style={s.webBtn} onPress={openWebDashboard}>
            <Text style={s.webBtnText}>Open Web</Text>
          </TouchableOpacity>
        </View>

        {error && (
          <View style={s.errorBanner}>
            <Text style={s.errorText}>⚠️ {error} — check backend URL in Settings</Text>
          </View>
        )}

        {/* Stats Grid */}
        {statsLoading ? (
          <ActivityIndicator color="#6366f1" style={{ marginVertical: 24 }} />
        ) : (
          <View style={s.statsGrid}>
            {statCards.map((card) => (
              <View key={card.label} style={[s.statCard, { borderLeftColor: card.color }]}>
                <Text style={[s.statValue, { color: card.color }]}>{card.value}</Text>
                <Text style={s.statLabel}>{card.label}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Recent Applications */}
        <Text style={s.sectionTitle}>Recent Applications</Text>
        {appsLoading ? (
          <ActivityIndicator color="#6366f1" />
        ) : applications.length === 0 ? (
          <View style={s.emptyState}>
            <Text style={s.emptyIcon}>📭</Text>
            <Text style={s.emptyText}>No applications yet</Text>
            <Text style={s.emptySubtext}>Enable notifications to start auto-applying</Text>
          </View>
        ) : (
          applications.map((app) => {
            const statusColor = STATUS_COLORS[app.status] || '#6366f1';
            return (
              <View key={app.id} style={s.appCard}>
                <View style={s.appCardLeft}>
                  <Text style={s.appCompany}>{app.job?.company}</Text>
                  <Text style={s.appRole}>{app.job?.title}</Text>
                  <View style={s.appMeta}>
                    <Text style={s.platformBadge}>
                      {PLATFORM_EMOJI[app.job?.platform] || '💼'} {app.job?.platform}
                    </Text>
                    {app.job?.salaryParsedLpa && (
                      <Text style={s.salary}>₹{app.job.salaryParsedLpa} LPA</Text>
                    )}
                  </View>
                </View>
                <View style={[s.statusBadge, { backgroundColor: statusColor + '22', borderColor: statusColor }]}>
                  <Text style={[s.statusText, { color: statusColor }]}>
                    {STATUS_LABELS[app.status] || app.status}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f1a' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 20,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#fff' },
  subtitle: { fontSize: 13, color: '#666', marginTop: 2 },
  webBtn: {
    backgroundColor: '#6366f1',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  webBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  errorBanner: {
    marginHorizontal: 20,
    marginBottom: 12,
    backgroundColor: '#ef444422',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  errorText: { color: '#ef4444', fontSize: 12 },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 8,
    marginBottom: 24,
  },
  statCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#1a1a2e',
    borderRadius: 12,
    padding: 16,
    margin: 4,
    borderLeftWidth: 3,
  },
  statValue: { fontSize: 28, fontWeight: '700' },
  statLabel: { fontSize: 12, color: '#888', marginTop: 4 },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  emptyState: { alignItems: 'center', paddingVertical: 48 },
  emptyIcon: { fontSize: 40, marginBottom: 12 },
  emptyText: { color: '#888', fontSize: 15, fontWeight: '600' },
  emptySubtext: { color: '#555', fontSize: 12, marginTop: 4 },
  appCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1a1a2e',
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    padding: 14,
  },
  appCardLeft: { flex: 1, marginRight: 12 },
  appCompany: { color: '#fff', fontSize: 14, fontWeight: '600' },
  appRole: { color: '#aaa', fontSize: 12, marginTop: 2 },
  appMeta: { flexDirection: 'row', gap: 8, marginTop: 6 },
  platformBadge: { fontSize: 11, color: '#888' },
  salary: { fontSize: 11, color: '#22c55e' },
  statusBadge: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusText: { fontSize: 11, fontWeight: '600' },
});
