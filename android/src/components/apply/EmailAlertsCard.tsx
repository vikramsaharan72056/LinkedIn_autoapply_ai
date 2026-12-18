import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, RefreshCw } from 'lucide-react-native';
import { apiClient, errMsg, type JobAlert } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Muted, Row, Secondary, toast } from '../../ui';
import { colors, font, radius } from '../../theme';

/** LinkedIn job-alert emails: watcher status, check now, recent alerts with re-process. */
export const EmailAlertsCard: React.FC = () => {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: keys.emailStatus, queryFn: apiClient.getEmailAlertStatus, refetchInterval: 15000, retry: false });
  const alerts = useQuery({ queryKey: keys.emailAlerts, queryFn: () => apiClient.getEmailAlerts(8), refetchInterval: 15000, retry: false });
  const inv = () => {
    qc.invalidateQueries({ queryKey: keys.emailAlerts });
    qc.invalidateQueries({ queryKey: keys.emailStatus });
    qc.invalidateQueries({ queryKey: keys.jobs });
  };
  const check = useMutation({ mutationFn: apiClient.checkEmailNow, onSuccess: (r) => { toast.success(`Mailbox: ${r.newAlerts} new alert(s), ${r.processed} processed`); r.errors.forEach((e) => toast.error(e)); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const process = useMutation({ mutationFn: (id: string) => apiClient.processEmailAlert(id), onSuccess: (a) => { toast.success(`Processed "${a.subject}": ${a.jobsFound} job(s)`); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const s = status.data;
  return (
    <Card>
      <Row gap={8} style={{ marginBottom: 8 }}>
        <Mail size={16} color={s?.enabled && s?.configured ? colors.green : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase', flex: 1 }}>LinkedIn email alerts</Muted>
        <Button title="Check now" size="sm" variant="secondary" onPress={() => check.mutate()} disabled={check.isPending || !s?.configured} loading={check.isPending || !!s?.checking} icon={<RefreshCw size={13} color="#fff" />} />
      </Row>
      <Secondary style={{ marginBottom: 8 }}>
        {!s ? (status.isError ? 'Backend not reachable.' : 'Loading...') : !s.configured ? 'Not configured. Set EMAIL_USER and EMAIL_APP_PASSWORD in backend/.env on the PC, then enable in Settings.' : !s.enabled ? `Configured for ${s.user}. Watching is off (enable in Settings) but "Check now" works.` : `Watching ${s.user} every ${s.pollMinutes} min. ${s.lastResult ? `Last: ${s.lastResult}` : ''}${s.nextCheckInSec !== undefined ? ` Next in ${Math.round((s.nextCheckInSec || 0) / 60)} min.` : ''}`}
      </Secondary>
      {(alerts.data || []).map((a: JobAlert) => (
        <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, backgroundColor: colors.bgSecondary, borderRadius: radius.sm, marginBottom: 6 }}>
          <Badge variant={a.status === 'processed' ? 'applied' : a.status === 'failed' ? 'rejected' : 'pending'}>{a.status.replace('_', ' ')}</Badge>
          <Text style={{ color: colors.textPrimary, fontSize: font.xs, flex: 1 }} numberOfLines={1}>{a.subject}</Text>
          <Muted size={font.xs}>{a.jobIds.length} links · {a.jobsFound} saved</Muted>
          <Pressable onPress={() => process.mutate(a.id)} disabled={process.isPending} hitSlop={8}><RefreshCw size={12} color={colors.textMuted} /></Pressable>
        </View>
      ))}
    </Card>
  );
};
