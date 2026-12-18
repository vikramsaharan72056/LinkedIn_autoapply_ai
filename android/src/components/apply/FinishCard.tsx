import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListChecks, Play, Square } from 'lucide-react-native';
import { apiClient, errMsg, type DrainLane, type DrainLaneStatus } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Input, Mono, Muted, Row, Secondary, toast } from '../../ui';
import { colors, font } from '../../theme';

type LaneState = DrainLaneStatus['state'];
const STATE_LABEL: Record<LaneState, string> = { idle: 'idle', running: 'running', waiting: 'your turn', paused: 'paused at the cap', done: 'done', stopped: 'stopped', unavailable: 'not available', error: 'error, retrying' };
const STATE_VARIANT: Record<LaneState, string> = { idle: 'pending', running: 'applied', waiting: 'pending', paused: 'pending', done: 'applied', stopped: 'rejected', unavailable: 'pending', error: 'rejected' };
const isActive = (s: LaneState) => s === 'running' || s === 'waiting' || s === 'paused' || s === 'error';

/** "Finish everything": drive every job of each board to applied or dropped, lanes side by side; one trigger, live progress, Stop. */
export const FinishCard: React.FC = () => {
  const qc = useQueryClient();
  const [cap, setCap] = useState('');
  const status = useQuery({ queryKey: keys.drain, queryFn: apiClient.drainStatus, refetchInterval: (q) => (q.state.data?.anyRunning ? 5000 : 20000), retry: false });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: keys.drain });
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: keys.autopilot });
  };
  const start = useMutation({
    mutationFn: (lanes?: DrainLane[]) => apiClient.drainStart(lanes, cap.trim() ? parseInt(cap, 10) : undefined),
    onSuccess: (r) => {
      toast.success(r.started.length ? `Finishing started: ${r.started.join(', ')}. Daily cap ${r.dailyApplyCap}.` : 'Already running.');
      setCap('');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stop = useMutation({ mutationFn: (lanes?: DrainLane[]) => apiClient.drainStop(lanes), onSuccess: (r) => { toast.show(r.stopped.length ? `Stopped: ${r.stopped.join(', ')}` : 'Nothing was running.'); invalidate(); }, onError: (e) => toast.error(errMsg(e)) });
  const d = status.data;
  const lanes = d?.lanes || [];
  const busy = start.isPending || stop.isPending;
  const chips = (l: DrainLaneStatus) => {
    const c = l.counts;
    if (l.lane === 'jobsearch') return `${c.applied} drafted · ${c.queued} to go${c.failed ? ` · ${c.failed} failed` : ''}`;
    const parts = [`to assess ${c.toAssess}`, `Desktop queue ${c.queued}`, `to verify ${c.toVerify}`, `ready ${c.ready}`];
    if (c.held) parts.push(`held ${c.held}`);
    parts.push(`applied ${c.applied} (today ${c.appliedToday})`);
    if (c.dropped) parts.push(`dropped ${c.dropped}`);
    if (!isActive(l.state) && c.willDrop) parts.push(`would drop ${c.willDrop}`);
    return parts.join(' · ');
  };
  const log = lanes.flatMap((l) => l.log.map((e) => ({ ...e, lane: l.label }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  return (
    <Card accent={d?.anyRunning ? colors.brand : undefined}>
      <Row gap={8} style={{ marginBottom: 8 }} wrap>
        <ListChecks size={16} color={d?.anyRunning ? colors.green : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>Finish everything</Muted>
        <Badge variant={d?.anyRunning ? 'applied' : 'pending'}>{d?.anyRunning ? 'running' : 'idle'}</Badge>
        <View style={{ flex: 1 }} />
        {d?.anyRunning ? (
          <Button title="Stop all" size="sm" variant="danger" disabled={busy} loading={stop.isPending} onPress={() => stop.mutate(undefined)} icon={<Square size={13} color="#fff" />} />
        ) : (
          <Button title="Start all" size="sm" variant="primary" disabled={busy || !d} loading={start.isPending} onPress={() => start.mutate(undefined)} icon={<Play size={13} color="#fff" />} />
        )}
      </Row>
      <Secondary size={font.xs} style={{ marginBottom: 6 }}>
        Drives every job to applied or dropped until the lists are empty: drops what cannot be applied, queues the rest for Claude Desktop, applies what you verified, and tells you when it is your turn. Lanes run side by side; the run survives restarts and pauses at the daily cap.
      </Secondary>
      <Row gap={8} style={{ marginBottom: 8 }}>
        <Muted size={font.xs}>Daily cap for this run</Muted>
        <Input value={cap} onChangeText={(v) => setCap(v.replace(/[^0-9]/g, ''))} placeholder={d ? String(d.dailyApplyCap) : ''} keyboardType="number-pad" style={{ width: 80, paddingVertical: 4 }} />
      </Row>
      {status.isError ? <Text style={{ color: colors.red, fontSize: font.xs, marginBottom: 6 }}>{errMsg(status.error)}</Text> : null}
      <View style={{ gap: 6 }}>
        {lanes.map((l) => (
          <View key={l.lane} style={{ padding: 8, borderRadius: 8, backgroundColor: colors.bgSecondary, gap: 4 }}>
            <Row gap={8} wrap>
              <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: font.sm }}>{l.label}</Text>
              <Badge variant={STATE_VARIANT[l.state]} color={l.state === 'waiting' || l.state === 'paused' ? colors.yellow : undefined}>{STATE_LABEL[l.state]}</Badge>
              <View style={{ flex: 1 }} />
              {isActive(l.state) ? (
                <Button title="Stop" size="sm" variant="ghost" disabled={busy} onPress={() => stop.mutate([l.lane])} icon={<Square size={12} color={colors.textSecondary} />} />
              ) : (
                <Button title="Start" size="sm" variant="secondary" disabled={busy} onPress={() => start.mutate([l.lane])} icon={<Play size={12} color="#fff" />} />
              )}
            </Row>
            <Muted size={font.xs}>{chips(l)}</Muted>
            {l.message ? <Text style={{ fontSize: font.xs, color: l.state === 'waiting' || l.state === 'paused' ? colors.yellow : l.state === 'error' ? colors.red : colors.textSecondary }}>{l.message}</Text> : null}
          </View>
        ))}
      </View>
      {log.length > 0 ? (
        <View style={{ marginTop: 8 }}>
          {log.map((e, i) => (
            <Mono key={i}>[{new Date(e.at).toLocaleTimeString()}] {e.lane}: {e.message}</Mono>
          ))}
        </View>
      ) : null}
    </Card>
  );
};
