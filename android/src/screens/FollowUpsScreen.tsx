import React, { useState } from 'react';
import { Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clock, Eye, Mail, RefreshCw, XCircle, Zap } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Body, Button, Card, Empty, Muted, PageTitle, Row, Screen, Secondary, Sheet, Spinner, Stat, toast } from '../ui';
import { colors, font, radius } from '../theme';
import { fmtDate } from './DashboardScreen';

interface FollowUpRow {
  id: string;
  applicationId: string;
  scheduledAt: string;
  sentAt?: string;
  message: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | string;
  hiringManagerName?: string;
  hiringManagerLinkedIn?: string;
  application?: { id: string; job: { company: string; title: string; platform: string } };
}
type FilterTab = 'ALL' | 'PENDING' | 'SENT' | 'FAILED';

const statusVariant = (s: string) => (s === 'SENT' ? 'offer' : s === 'FAILED' ? 'rejected' : s === 'SKIPPED' ? 'viewed' : 'pending');

/** The Follow-ups page: stats, filter tabs, list with view / mark sent / skip / retry, trigger button. */
export const FollowUpsScreen: React.FC = () => {
  const qc = useQueryClient();
  const [tab, setTab] = useState<FilterTab>('ALL');
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<FollowUpRow | null>(null);
  const q = useQuery({ queryKey: [...keys.followUps, tab, page], queryFn: () => apiClient.getFollowUps({ ...(tab !== 'ALL' ? { status: tab } : {}), page, limit: 20 }) });
  const pending = useQuery({ queryKey: keys.followUpsPending, queryFn: apiClient.getPendingFollowUps, staleTime: 30_000 });
  const inv = () => {
    qc.invalidateQueries({ queryKey: keys.followUps });
    qc.invalidateQueries({ queryKey: keys.followUpsPending });
  };
  const update = useMutation({ mutationFn: ({ id, status }: { id: string; status: string }) => apiClient.updateFollowUpStatus(id, status), onSuccess: () => { inv(); toast.success('Follow-up status updated'); }, onError: (e) => toast.error(errMsg(e)) });
  const trigger = useMutation({ mutationFn: apiClient.triggerFollowUps, onSuccess: () => { inv(); toast.success('Follow-up check triggered'); }, onError: (e) => toast.error(errMsg(e)) });
  const raw: any = q.data;
  const rows: FollowUpRow[] = Array.isArray(raw) ? raw : raw?.data ?? [];
  const total = Array.isArray(raw) ? raw.length : raw?.total ?? 0;
  const pages = Array.isArray(raw) ? 1 : raw?.pages ?? 1;
  const pendingCount = Array.isArray(pending.data) ? pending.data.length : 0;
  const tabs: { key: FilterTab; label: string; icon: React.ReactNode }[] = [
    { key: 'ALL', label: 'All', icon: <Mail size={12} color={colors.textSecondary} /> },
    { key: 'PENDING', label: 'Pending', icon: <Clock size={12} color={colors.brandLight} /> },
    { key: 'SENT', label: 'Sent', icon: <CheckCircle2 size={12} color={colors.green} /> },
    { key: 'FAILED', label: 'Failed', icon: <XCircle size={12} color={colors.red} /> },
  ];
  return (
    <Screen refreshControl={<RefreshControl refreshing={q.isFetching && !q.isLoading} onRefresh={() => { q.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Follow-ups" subtitle="Automated LinkedIn follow-up messages for your applications" />
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        <Button title={trigger.isPending ? 'Triggering…' : 'Trigger follow-ups now'} size="sm" variant="primary" onPress={() => trigger.mutate()} loading={trigger.isPending} icon={<Zap size={13} color="#fff" />} />
        <Button title="Refresh" size="sm" variant="secondary" onPress={() => q.refetch()} icon={<RefreshCw size={13} color="#fff" />} />
      </Row>
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        <Stat label="Total" value={total} />
        <Stat label="Pending" value={pendingCount} color={colors.yellow} />
        <Stat label="Sent" value={rows.filter((f) => f.status === 'SENT').length} color={colors.green} />
        <Stat label="Failed" value={rows.filter((f) => f.status === 'FAILED').length} color={colors.red} />
      </Row>
      <Row gap={6} wrap style={{ marginBottom: 12 }}>
        {tabs.map((t) => (
          <Pressable key={t.key} onPress={() => { setTab(t.key); setPage(1); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: tab === t.key ? colors.brand : colors.bgSecondary }}>
            {t.icon}
            <Text style={{ color: tab === t.key ? '#fff' : colors.textSecondary, fontSize: font.xs }}>{t.label}</Text>
          </Pressable>
        ))}
      </Row>
      <Card style={{ padding: 0 }}>
        {q.isLoading ? <View style={{ padding: 24 }}><Spinner /></View> : rows.length === 0 ? <Empty text="No follow-ups found" hint={tab === 'ALL' ? 'Trigger a follow-up check to generate messages for your applications' : `No ${tab.toLowerCase()} follow-ups at the moment`} /> : rows.map((fu, i) => (
          <View key={fu.id} style={{ padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
            <Row gap={8} align="flex-start">
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>{fu.application?.job?.company || '—'}</Text>
                <Secondary size={font.sm}>{fu.application?.job?.title || '—'}</Secondary>
                {fu.hiringManagerName ? <Row gap={6}><Body size={font.sm}>{fu.hiringManagerName}</Body>{fu.hiringManagerLinkedIn ? <Pressable onPress={() => Linking.openURL(fu.hiringManagerLinkedIn!)}><Text style={{ color: colors.brandLight, fontSize: font.xs }}>LinkedIn</Text></Pressable> : null}</Row> : null}
                <Muted size={font.xs}>Scheduled {fmtDate(fu.scheduledAt, true)}{fu.sentAt ? ` · Sent ${fmtDate(fu.sentAt, true)}` : ''}</Muted>
                <Text style={{ color: colors.textSecondary, fontSize: font.xs, marginTop: 4 }} numberOfLines={2}>{fu.message}</Text>
              </View>
              <Badge variant={statusVariant(fu.status)}>{fu.status.toLowerCase()}</Badge>
            </Row>
            <Row gap={6} wrap style={{ marginTop: 8 }}>
              <Button title="View" size="sm" variant="ghost" onPress={() => setViewing(fu)} icon={<Eye size={12} color={colors.textSecondary} />} />
              {fu.status === 'PENDING' ? <><Button title="Mark sent" size="sm" variant="secondary" disabled={update.isPending} onPress={() => update.mutate({ id: fu.id, status: 'SENT' })} /><Button title="Skip" size="sm" variant="ghost" disabled={update.isPending} onPress={() => update.mutate({ id: fu.id, status: 'SKIPPED' })} /></> : null}
              {fu.status === 'FAILED' ? <Button title="Retry" size="sm" variant="secondary" disabled={update.isPending} onPress={() => update.mutate({ id: fu.id, status: 'PENDING' })} /> : null}
            </Row>
          </View>
        ))}
        {pages > 1 ? (
          <Row gap={8} style={{ justifyContent: 'center', padding: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Button title="Previous" size="sm" variant="secondary" disabled={page === 1} onPress={() => setPage((p) => p - 1)} />
            <Muted>Page {page} of {pages}</Muted>
            <Button title="Next" size="sm" variant="secondary" disabled={page === pages} onPress={() => setPage((p) => p + 1)} />
          </Row>
        ) : null}
      </Card>
      <Sheet visible={!!viewing} onClose={() => setViewing(null)} title="Follow-up message">
        {viewing ? (
          <View>
            <Secondary style={{ marginBottom: 10 }}>{viewing.application?.job?.company} — {viewing.application?.job?.title}</Secondary>
            {viewing.hiringManagerName ? <Row gap={8} style={{ marginBottom: 10, padding: 10, backgroundColor: colors.bgSecondary, borderRadius: radius.sm }}><Muted size={font.xs}>Hiring Manager:</Muted><Body size={font.sm} bold>{viewing.hiringManagerName}</Body></Row> : null}
            <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.md, padding: 14 }}><Body size={font.md} style={{ lineHeight: 22 }}>{viewing.message}</Body></View>
            {viewing.status === 'PENDING' ? <Row gap={8} style={{ marginTop: 12 }}><Button title="Mark sent" variant="primary" onPress={() => { update.mutate({ id: viewing.id, status: 'SENT' }); setViewing(null); }} /><Button title="Skip" variant="ghost" onPress={() => { update.mutate({ id: viewing.id, status: 'SKIPPED' }); setViewing(null); }} /></Row> : null}
            {viewing.status === 'FAILED' ? <Row gap={8} style={{ marginTop: 12 }}><AlertCircle size={14} color={colors.red} /><Button title="Retry" variant="secondary" onPress={() => { update.mutate({ id: viewing.id, status: 'PENDING' }); setViewing(null); }} /></Row> : null}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
};
