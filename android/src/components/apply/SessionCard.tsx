import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Sparkles, Square, Volume2 } from 'lucide-react-native';
import { apiClient, errMsg } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Muted, Row, Secondary, toast } from '../../ui';
import { colors, font } from '../../theme';

const fmtClock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-');

/** The session scheduler card: status, start/end, test alert, last summary, live log. */
export const SessionCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.session, queryFn: apiClient.sessionStatus, refetchInterval: (x) => (x.state.data?.active ? 5000 : 30000), retry: false });
  const sess = q.data;
  const start = useMutation({ mutationFn: apiClient.startSession, onSuccess: (r) => { toast.success(r.started ? 'Session started' : 'A session is already running'); qc.invalidateQueries({ queryKey: keys.session }); }, onError: (e) => toast.error(errMsg(e)) });
  const stop = useMutation({ mutationFn: apiClient.stopSession, onSuccess: () => { toast.show('Session will end after the current step'); qc.invalidateQueries({ queryKey: keys.session }); }, onError: (e) => toast.error(errMsg(e)) });
  const test = useMutation({ mutationFn: () => apiClient.testAlert(), onSuccess: () => toast.show('Test alert sent to the PC (listen for the chime)'), onError: (e) => toast.error(errMsg(e)) });
  // A clock that ticks every 30 s so "minutes left" stays current without reading Date.now() during render.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const minutesLeft = sess?.endsAt ? Math.max(0, Math.round((new Date(sess.endsAt).getTime() - now) / 60000)) : 0;
  return (
    <Card accent={sess?.active ? colors.yellow : undefined}>
      <Row gap={8} style={{ marginBottom: 8 }} wrap>
        <Clock size={16} color={sess?.enabled ? colors.green : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>Sessions</Muted>
        <Badge variant={sess?.active ? 'applied' : sess?.enabled ? 'pending' : 'rejected'}>{sess?.active ? `running: ${sess.phase}` : sess?.enabled ? 'scheduled' : 'off'}</Badge>
        <View style={{ flex: 1 }} />
        {sess?.active ? <Button title="End session" size="sm" variant="danger" onPress={() => stop.mutate()} loading={stop.isPending} icon={<Square size={13} color="#fff" />} /> : <Button title="Start session now" size="sm" variant="secondary" onPress={() => start.mutate()} loading={start.isPending} icon={<Sparkles size={13} color="#fff" />} />}
        <Button title="" size="sm" variant="ghost" onPress={() => test.mutate()} loading={test.isPending} icon={<Volume2 size={14} color={colors.textSecondary} />} />
      </Row>
      <Secondary>
        {sess?.active
          ? `Started ${fmtClock(sess.startedAt)}, ends ${fmtClock(sess.endsAt)} (${minutesLeft} min left). Phase: ${sess.phase}.`
          : sess?.enabled
            ? `Every ${sess.everyHours} h for ${sess.windowMinutes} min. Next: ${sess.inQuietHours ? 'after quiet hours' : fmtClock(sess.nextAt)}.`
            : q.isError
              ? 'Backend not reachable.'
              : 'Off. Enable in Settings > Sessions, or start one now.'}
        {sess?.lastSummary ? ` Last: ${sess.lastSummary.jobsAfter - sess.lastSummary.jobsBefore} new jobs, ${sess.lastSummary.queuedForDesktop} for Desktop, ${sess.lastSummary.appliedAfter - sess.lastSummary.appliedBefore} applied.` : ''}
      </Secondary>
      {sess?.active && (sess.log || []).length > 0 ? (
        <View style={{ marginTop: 6 }}>
          {sess.log.slice(-4).map((l, i) => <Muted key={i} size={font.xs}>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {l.message}</Muted>)}
        </View>
      ) : null}
    </Card>
  );
};
