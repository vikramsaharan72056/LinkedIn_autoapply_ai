import React, { useMemo, useState } from 'react';
import { Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, ExternalLink, MessageSquare, RefreshCw, UserPlus } from 'lucide-react-native';
import { apiClient, errMsg, type OutreachRecord } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Button, Card, Empty, Muted, PageTitle, Row, Screen, Secondary, Spinner, toast } from '../ui';
import { colors, font } from '../theme';
import { OutreachBlock, outreachBadge } from '../components/OutreachBlock';

type Bucket = 'replies' | 'waiting' | 'no_contact' | 'sent' | 'other';
const bucketOf = (r: OutreachRecord): Bucket =>
  r.status === 'replied' ? 'replies' : r.status === 'sent' || r.status === 'emailed' ? 'sent' : r.status === 'skipped' || r.status === 'failed' ? 'other' : !r.contact ? 'no_contact' : 'waiting';
const SECTIONS: { key: Bucket; title: string; hint: string }[] = [
  { key: 'replies', title: 'Replies needing your action', hint: 'The contact answered on LinkedIn. When they asked for an email, the draft with your resume attached is below; it leaves only with your Send.' },
  { key: 'waiting', title: 'Waiting for your Send', hint: 'Contact found and message drafted. Nothing goes out until you press Send on LinkedIn.' },
  { key: 'no_contact', title: 'No HR contact yet', hint: 'Press Find contact to search LinkedIn for a recruiter at the company, or skip.' },
  { key: 'sent', title: 'Sent', hint: 'Delivered through the LinkedIn app (or followed up by email). Paste a reply there to start the next step.' },
  { key: 'other', title: 'Skipped or failed', hint: 'Failed ones can be retried with Send on LinkedIn.' },
];

/** The HR messages page: every outreach record grouped by what it needs from you. */
export const OutreachScreen: React.FC = () => {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: keys.outreachAll, queryFn: apiClient.outreachList, refetchInterval: 15000 });
  const [open, setOpen] = useState<Record<Bucket, boolean>>({ replies: true, waiting: true, no_contact: true, sent: false, other: false });
  const grouped = useMemo(() => {
    const g: Record<Bucket, OutreachRecord[]> = { replies: [], waiting: [], no_contact: [], sent: [], other: [] };
    for (const r of list.data || []) g[bucketOf(r)].push(r);
    return g;
  }, [list.data]);
  const connPending = (list.data || []).filter((r) => r.connection?.status === 'pending').length;
  const connAccepted = (list.data || []).filter((r) => r.connection?.status === 'accepted').length;
  const checkAll = useMutation({
    mutationFn: () => apiClient.outreachCheckAllConnections(),
    onSuccess: (r) => { toast.show(r.accepted.length ? `Accepted: ${r.accepted.join(', ')}` : `Checked ${r.checked} pending request${r.checked === 1 ? '' : 's'}, none accepted yet`); qc.invalidateQueries({ queryKey: keys.outreach }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const checkReplies = useMutation({
    mutationFn: () => apiClient.outreachCheckReplies(),
    onSuccess: (r) => { toast.show(r.replies.length ? `New replies: ${r.replies.map((x) => `${x.contact} (${x.company})`).join(', ')}` : `Read ${r.checked} conversation${r.checked === 1 ? '' : 's'}, no new reply`); qc.invalidateQueries({ queryKey: keys.outreach }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const sentCount = (list.data || []).filter((r) => r.status === 'sent' || r.status === 'replied' || r.status === 'emailed').length;
  return (
    <Screen refreshControl={<RefreshControl refreshing={list.isFetching && !list.isLoading} onRefresh={() => { list.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="HR messages" subtitle="Every recruiter message the system drafted after an application. Edit the text if you like, then press Send on LinkedIn. It never sends on its own." />
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        <Badge variant="interview">{grouped.replies.length} replies</Badge>
        <Badge variant="pending">{grouped.waiting.length} waiting</Badge>
        <Badge variant="shortlisted">{connPending} pending</Badge>
        <Badge variant="interview">{connAccepted} connected</Badge>
        <View style={{ flex: 1 }} />
        <Button title="Check replies" size="sm" variant="secondary" onPress={() => checkReplies.mutate()} disabled={checkReplies.isPending || !sentCount} loading={checkReplies.isPending} icon={<MessageSquare size={13} color="#fff" />} />
        <Button title="Check pending requests" size="sm" variant="secondary" onPress={() => checkAll.mutate()} disabled={checkAll.isPending || !connPending} loading={checkAll.isPending} icon={<UserPlus size={13} color="#fff" />} />
        <Button title="" size="sm" variant="ghost" onPress={() => list.refetch()} icon={<RefreshCw size={14} color={colors.textSecondary} />} />
      </Row>
      {list.isLoading ? <Card><Spinner /></Card> : null}
      {list.isError ? <Card><Text style={{ color: colors.red }}>Could not load HR messages: {errMsg(list.error)}</Text></Card> : null}
      {list.data && list.data.length === 0 ? <Card><Empty icon={<MessageSquare size={28} color={colors.textMuted} />} text="No HR messages yet." hint="One is drafted automatically after each successful application; you can also press Prepare in a job's panel." /></Card> : null}
      {SECTIONS.map((s) => {
        const items = grouped[s.key];
        if (!items.length) return null;
        return (
          <View key={s.key} style={{ marginBottom: 14 }}>
            <Pressable onPress={() => setOpen((o) => ({ ...o, [s.key]: !o[s.key] }))} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
              <Text style={{ color: colors.textPrimary, fontSize: font.lg, fontWeight: '700' }}>{s.title}</Text>
              <Badge variant={s.key === 'waiting' ? 'pending' : s.key === 'sent' ? 'applied' : 'viewed'}>{items.length}</Badge>
              <View style={{ flex: 1 }} />
              {open[s.key] ? <ChevronUp size={16} color={colors.textMuted} /> : <ChevronDown size={16} color={colors.textMuted} />}
            </Pressable>
            {open[s.key] ? <Muted size={font.xs} style={{ marginBottom: 6 }}>{s.hint}</Muted> : null}
            {open[s.key] ? items.map((r) => (
              <Card key={r.jobId}>
                <Row gap={8} align="flex-start" style={{ marginBottom: 4 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontSize: font.md, fontWeight: '700' }}>{r.title}</Text>
                    <Secondary>{r.company}</Secondary>
                  </View>
                  <Badge variant={outreachBadge(r.status)}>{r.status.replace(/_/g, ' ')}</Badge>
                  {r.linkedinJobId ? <Pressable onPress={() => Linking.openURL(`https://www.linkedin.com/jobs/view/${r.linkedinJobId}/`)} hitSlop={8}><ExternalLink size={16} color={colors.textMuted} /></Pressable> : null}
                </Row>
                <Muted size={font.xs}>{new Date(r.updatedAt).toLocaleString()}</Muted>
                <OutreachBlock jobId={r.jobId} applied record={r} compact />
              </Card>
            )) : null}
          </View>
        );
      })}
    </Screen>
  );
};
