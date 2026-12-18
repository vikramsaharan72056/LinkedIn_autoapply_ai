import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Power, Sparkles, Square } from 'lucide-react-native';
import { apiClient, errMsg } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Mono, Muted, Row, Secondary, Stat, toast } from '../../ui';
import { colors, font } from '../../theme';

/** Autopilot: counters, run cycle, stop, on/off, recent events. "Resume to verify" lists the waiting applications; a tap opens the sheet. */
export const AutopilotCard: React.FC<{ onSelectJob?: (jobId: string) => void }> = ({ onSelectJob }) => {
  const qc = useQueryClient();
  const [showAwaiting, setShowAwaiting] = useState(true);
  const q = useQuery({ queryKey: keys.autopilot, queryFn: apiClient.getAutopilotStatus, refetchInterval: (x) => (x.state.data?.running ? 4000 : 15000), retry: false });
  const a = q.data;
  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: keys.autopilot });
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: ['app-for-job'] });
    qc.invalidateQueries({ queryKey: keys.applyState });
  };
  const run = useMutation({ mutationFn: apiClient.runAutopilot, onSuccess: () => { toast.success('Autopilot cycle started. Progress shows in the engine log.'); invalidateAll(); }, onError: (e) => toast.error(errMsg(e)) });
  const stop = useMutation({ mutationFn: (disable: boolean) => apiClient.stopAutopilot(disable), onSuccess: (r, disable) => { toast.show(r.stopped ? 'Stopping the current cycle...' : disable ? 'Autopilot switched off' : 'Nothing was running'); invalidateAll(); }, onError: (e) => toast.error(errMsg(e)) });
  const enable = useMutation({ mutationFn: (enabled: boolean) => apiClient.enableAutopilot(enabled), onSuccess: (r) => { toast.success(r.enabled ? 'Autopilot on' : 'Autopilot off'); invalidateAll(); }, onError: (e) => toast.error(errMsg(e)) });
  return (
    <Card>
      <Row gap={8} style={{ marginBottom: 10 }} wrap>
        <Bot size={16} color={a?.enabled ? colors.green : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>Autopilot</Muted>
        <Badge variant={a?.enabled ? 'applied' : 'pending'}>{a?.enabled ? (a.running ? 'running' : 'on') : 'off'}</Badge>
        <View style={{ flex: 1 }} />
        {a?.running ? (
          <Button title={a.stopRequested ? 'Stopping...' : 'Stop'} size="sm" variant="danger" onPress={() => stop.mutate(false)} disabled={stop.isPending || !!a.stopRequested} loading={!!a.stopRequested} icon={<Square size={13} color="#fff" />} />
        ) : (
          <Button title="Run cycle now" size="sm" variant="secondary" onPress={() => run.mutate()} disabled={run.isPending || !a?.enabled} loading={run.isPending} icon={<Sparkles size={13} color="#fff" />} />
        )}
        <Button title={a?.enabled ? 'Turn off' : 'Turn on'} size="sm" variant={a?.enabled ? 'ghost' : 'primary'} onPress={() => (a?.enabled ? stop.mutate(true) : enable.mutate(true))} disabled={stop.isPending || enable.isPending} icon={<Power size={13} color={a?.enabled ? colors.textSecondary : '#fff'} />} />
      </Row>
      <Row gap={8} wrap style={{ marginBottom: 8 }}>
        <Stat label="Applied today" value={`${a?.appliedToday ?? 0} / ${a?.dailyApplyCap ?? '-'}`} />
        <Stat label="Ready to apply" value={a?.readyToApply ?? 0} />
        <Stat label="Held for you" value={a?.heldForReview ?? 0} color={(a?.heldForReview ?? 0) > 0 ? colors.yellow : undefined} />
        <Pressable onPress={() => setShowAwaiting((v) => !v)} disabled={!(a?.awaitingResumeVerification ?? 0)} style={{ borderRadius: 8, borderWidth: 1, borderColor: showAwaiting && (a?.awaitingResumeVerification ?? 0) > 0 ? colors.borderActive : 'transparent' }}>
          <Stat label="Resume to verify" value={a?.awaitingResumeVerification ?? 0} color={(a?.awaitingResumeVerification ?? 0) > 0 ? colors.yellow : undefined} />
        </Pressable>
        <Stat label="Queued (Desktop)" value={a?.queuedForDesktop ?? 0} />
      </Row>
      {showAwaiting && (a?.awaitingVerification || []).length > 0 ? (
        <View style={{ marginBottom: 8, gap: 4 }}>
          <Muted size={font.xs}>Waiting for your resume check. Tap one to open it: check the PDF, then press "Resume verified".</Muted>
          {(a?.awaitingVerification || []).map((w) => (
            <Pressable key={w.applicationId} onPress={() => onSelectJob?.(w.jobId)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 8, backgroundColor: colors.bgSecondary }}>
              <Text numberOfLines={1} style={{ flex: 1, color: colors.textPrimary, fontSize: font.sm }}>{w.title} @ {w.company}</Text>
              <Text style={{ color: colors.yellow, fontSize: font.sm, fontWeight: '700' }}>{w.score ?? '-'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Secondary>
        {a?.assessMode === 'claude-api' ? (a.apiConfigured ? 'Assessing with the Claude API.' : 'Claude API mode but no key configured.') : 'Assessment mode: Claude Desktop. Autopilot queues jobs; say "Assess my pending AutoApply jobs" in Claude Desktop on the PC, then it applies to the ones that pass.'}
        {a?.lastSummary ? ` Last cycle: ${a.lastSummary}.` : ''}
        {a?.enabled && a.nextCycleInSec !== undefined ? ` Next in ${Math.round((a.nextCycleInSec || 0) / 60)} min.` : ''}
      </Secondary>
      {(a?.recent || []).length > 0 ? (
        <View style={{ marginTop: 8 }}>
          {(a?.recent || []).slice(0, 8).map((e, i) => (
            <Mono key={i} style={{ color: e.level === 'error' ? colors.red : e.level === 'warn' ? colors.yellow : colors.textSecondary }}>[{new Date(e.at).toLocaleTimeString()}] {e.message}</Mono>
          ))}
        </View>
      ) : null}
      {q.isError ? <Text style={{ color: colors.red, fontSize: font.xs, marginTop: 6 }}>{errMsg(q.error)}</Text> : null}
    </Card>
  );
};
