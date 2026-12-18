import React, { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Brain, ChevronsUp, ExternalLink, Sparkles, X } from 'lucide-react-native';
import { apiClient, errMsg, type Job } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Checkbox, Empty, Muted, Row, Secondary, Spinner, toast } from '../../ui';
import { colors, font, radius, scoreColor, verdictColor } from '../../theme';

export const sortJobs = (list: Job[]): Job[] =>
  [...list].sort((a, b) => {
    const order = (j: Job) => (j.assessmentStatus === 'done' ? 0 : j.assessmentStatus === 'pending' ? 1 : 2);
    if (order(a) !== order(b)) return order(a) - order(b);
    if ((b.assessPriority || 0) !== (a.assessPriority || 0)) return (b.assessPriority || 0) - (a.assessPriority || 0);
    return (b.assessmentScore ?? b.preScore ?? 0) - (a.assessmentScore ?? a.preScore ?? 0);
  });

const sourceChip = (s?: Job['source']) => (s === 'email' ? { text: 'email', color: colors.blue } : s === 'network' ? { text: 'network', color: '#a78bfa' } : s === 'notification' ? { text: 'notification', color: colors.yellow } : null);

/** Step 2 on the board: the scanned jobs with select-all, queueing for Claude Desktop, skip, open in LinkedIn. */
export const JobsCard: React.FC<{
  showApplied: boolean;
  onShowApplied: (v: boolean) => void;
  selected: Set<string>;
  onSelected: (s: Set<string>) => void;
  activeJobId: string | null;
  onSelectJob: (id: string) => void;
}> = ({ showApplied, onShowApplied, selected, onSelected, activeJobId, onSelectJob }) => {
  const qc = useQueryClient();
  const jobs = useQuery({ queryKey: [...keys.jobs, showApplied], queryFn: () => apiClient.getLinkedInJobs(showApplied), refetchInterval: 10000 });
  const settings = useQuery({ queryKey: keys.settings, queryFn: apiClient.getSettings });
  const mode = settings.data?.assessment?.mode || 'claude-desktop';
  const sorted = useMemo(() => sortJobs(jobs.data || []), [jobs.data]);
  const selectableIds = useMemo(() => sorted.filter((j) => !j.alreadyApplied && !j.isClosed).map((j) => j.id), [sorted]);
  /** Unassessed Easy Apply jobs, best pre-score first: what "Queue top 10" / "Queue all" send to Claude Desktop. */
  const queueableIds = useMemo(() => sorted.filter((j) => j.assessmentStatus === 'none' && j.isEasyApply && !j.alreadyApplied && !j.isClosed).sort((a, b) => (b.preScore ?? 0) - (a.preScore ?? 0)).map((j) => j.id), [sorted]);

  const queue = useMutation({
    mutationFn: (ids: string[]) => apiClient.queueAssessment(ids),
    onSuccess: (r) => {
      toast.success(`${r.length} job(s) queued for Claude Desktop. Ask Claude: "Assess my pending AutoApply jobs".`);
      onSelected(new Set());
      qc.invalidateQueries({ queryKey: keys.jobs });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const queueFirst = useMutation({
    mutationFn: (ids: string[]) => apiClient.queueAssessment(ids, true),
    onSuccess: (r) => {
      toast.success(`${r.length} job(s) moved to the top of the Claude Desktop queue.`);
      onSelected(new Set());
      qc.invalidateQueries({ queryKey: keys.jobs });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const prioritize = useMutation({
    mutationFn: ({ ids, first }: { ids: string[]; first: boolean }) => apiClient.prioritizeAssessment(ids, first),
    onSuccess: (r, v) => {
      toast.success(v.first ? `${r.length} job(s) moved to the top of the Claude Desktop queue.` : 'Back in normal queue order.');
      qc.invalidateQueries({ queryKey: keys.jobs });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const skip = useMutation({ mutationFn: (id: string) => apiClient.skipAssessment(id), onSuccess: () => qc.invalidateQueries({ queryKey: keys.jobs }) });
  const open = useMutation({ mutationFn: (id: string) => apiClient.openJobInChrome(id), onSuccess: () => toast.show('Opened in the LinkedIn app on the PC'), onError: (e) => toast.error(errMsg(e)) });

  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    onSelected(n);
  };
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

  return (
    <Card>
      <Row gap={8} style={{ marginBottom: 8 }}>
        <Brain size={18} color={colors.brandLight} />
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Scanned jobs</Text>
        <Muted>({sorted.length})</Muted>
        <View style={{ flex: 1 }} />
        <Button title={`Queue ${selected.size || ''} for Claude Desktop`} size="sm" variant="primary" disabled={selected.size === 0 || queue.isPending} loading={queue.isPending} onPress={() => queue.mutate([...selected])} icon={<Sparkles size={13} color="#fff" />} />
      </Row>
      <Row gap={10} style={{ marginBottom: 8 }} wrap>
        <Checkbox checked={showApplied} onChange={onShowApplied} label="show applied / closed / skipped / non-Easy Apply" />
      </Row>
      {sorted.length > 0 ? (
        <Row gap={8} style={{ marginBottom: 6 }} wrap>
          <Checkbox checked={allSelected} onChange={(v) => onSelected(v ? new Set(selectableIds) : new Set())} label="Select all listed" />
          <View style={{ flex: 1 }} />
          {mode === 'claude-desktop' && selected.size > 0 ? <Button title="Assess first" size="sm" variant="secondary" disabled={queueFirst.isPending} loading={queueFirst.isPending} onPress={() => queueFirst.mutate([...selected])} icon={<ChevronsUp size={13} color="#fff" />} /> : null}
          {mode === 'claude-desktop' && queueableIds.length > 0 ? <Button title="Queue top 10" size="sm" variant="secondary" disabled={queue.isPending} onPress={() => queue.mutate(queueableIds.slice(0, 10))} icon={<Sparkles size={13} color="#fff" />} /> : null}
          {mode === 'claude-desktop' && queueableIds.length > 10 ? <Button title={`Queue all (${queueableIds.length})`} size="sm" variant="secondary" disabled={queue.isPending} onPress={() => queue.mutate(queueableIds)} icon={<Sparkles size={13} color="#fff" />} /> : null}
        </Row>
      ) : null}
      {jobs.isLoading ? (
        <View style={{ padding: 24, alignItems: 'center' }}><Spinner size="large" /></View>
      ) : sorted.length === 0 ? (
        <Empty text="No jobs scanned yet" hint='Open a LinkedIn Jobs search in the connected app on the PC and press "Scan job list", or open one job and "Capture open job".' />
      ) : (
        <View>
          {sorted.map((j) => {
            const chip = sourceChip(j.source);
            const active = j.id === activeJobId;
            return (
              <Pressable key={j.id} onPress={() => onSelectJob(j.id)} style={({ pressed }) => ({ flexDirection: 'row', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: active || pressed ? colors.bgCardHover : 'transparent', borderRadius: radius.sm, paddingHorizontal: 4 })}>
                <Pressable onPress={() => !j.alreadyApplied && toggle(j.id)} hitSlop={8} style={{ paddingTop: 2 }}>
                  <Checkbox checked={selected.has(j.id)} onChange={() => !j.alreadyApplied && toggle(j.id)} />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.textPrimary, fontSize: font.md, fontWeight: '600' }} numberOfLines={2}>{j.title}</Text>
                  <Row gap={4} wrap>
                    {chip ? <Text style={{ color: chip.color, fontSize: font.xs, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 6 }}>{chip.text}</Text> : null}
                    <Secondary size={font.xs}>{j.company}{j.location ? ` · ${j.location}` : ''}{j.applicantsText ? ` · ${j.applicantsText}` : ''}</Secondary>
                    {!j.jdText ? <Text style={{ color: colors.yellow, fontSize: font.xs }}>· details pending</Text> : null}
                  </Row>
                  <Row gap={8} wrap style={{ marginTop: 4 }}>
                    <Text style={{ color: scoreColor(j.preScore), fontWeight: '700', fontSize: font.sm }}>pre {j.preScore ?? '-'}</Text>
                    {j.assessmentStatus === 'done' ? (
                      <Text style={{ color: scoreColor(j.assessmentScore), fontWeight: '700', fontSize: font.sm }}>
                        claude {j.assessmentScore} <Text style={{ color: verdictColor(j.assessmentVerdict), fontSize: 10, textTransform: 'uppercase' }}>{j.assessmentVerdict}</Text>
                      </Text>
                    ) : j.assessmentStatus === 'pending' ? (
                      <Badge variant="pending">{j.assessPriority ? 'first' : 'queued'}</Badge>
                    ) : null}
                    {j.isClosed ? <Badge variant="rejected">closed</Badge> : j.alreadyApplied ? <Badge variant="applied">applied</Badge> : !j.jdText ? <Badge variant="pending">unknown</Badge> : !j.isEasyApply ? <Badge variant="rejected">no easy apply</Badge> : <Badge variant="viewed">easy apply</Badge>}
                  </Row>
                </View>
                <View style={{ gap: 6, alignItems: 'center' }}>
                  <Pressable onPress={() => open.mutate(j.id)} hitSlop={8}><ExternalLink size={16} color={colors.textMuted} /></Pressable>
                  {mode === 'claude-desktop' && !j.alreadyApplied && !j.isClosed && j.assessmentStatus !== 'done' ? (
                    <Pressable onPress={() => prioritize.mutate({ ids: [j.id], first: !j.assessPriority })} hitSlop={8}><ChevronsUp size={16} color={j.assessPriority ? colors.brandLight : colors.textMuted} /></Pressable>
                  ) : null}
                  {j.assessmentStatus === 'pending' ? <Pressable onPress={() => skip.mutate(j.id)} hitSlop={8}><X size={16} color={colors.textMuted} /></Pressable> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
      {mode === 'claude-desktop' && sorted.some((j) => j.assessmentStatus === 'pending') ? (
        <View style={{ marginTop: 10, padding: 10, borderRadius: radius.sm, backgroundColor: 'rgba(99,102,241,0.08)', borderWidth: 1, borderColor: colors.borderActive }}>
          <Secondary>
            <Text style={{ color: colors.brandLight, fontWeight: '700' }}>Claude Desktop: </Text>jobs are queued. On the PC, in Claude Desktop, say <Text style={{ color: colors.textPrimary }}>Assess my pending AutoApply jobs and submit each assessment</Text> and the results appear here.
          </Secondary>
        </View>
      ) : null}
    </Card>
  );
};
