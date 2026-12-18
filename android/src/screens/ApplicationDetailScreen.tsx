import React, { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Edit3, ExternalLink } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { keys } from '../lib/query';
import type { MoreStackParams } from '../navigation/AppNavigator';
import { Body, Button, Card, Muted, PageTitle, Row, Screen, Secondary, Select, Spinner, TextArea, toast } from '../ui';
import { colors, font, radius } from '../theme';
import { StatusBadge, fmtDate } from './DashboardScreen';

const STATUS_OPTIONS = ['applied', 'viewed', 'shortlisted', 'interview_scheduled', 'interview_done', 'offer', 'rejected', 'withdrawn'].map((s) => ({ value: s, label: s.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()) }));

/** One application: cover letter (editable preview), screening answers, job description, details, status update. */
export const ApplicationDetailScreen: React.FC<NativeStackScreenProps<MoreStackParams, 'ApplicationDetail'>> = ({ route }) => {
  const { id } = route.params;
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [cover, setCover] = useState<string | null>(null);
  const q = useQuery({ queryKey: keys.application(id), queryFn: () => apiClient.getApplication(id) });
  const app = q.data;
  const approve = useMutation({ mutationFn: () => apiClient.approveApplication(id), onSuccess: () => { qc.invalidateQueries({ queryKey: keys.application(id) }); qc.invalidateQueries({ queryKey: keys.applications }); toast.success('Application approved and marked as Applied'); }, onError: (e) => toast.error(errMsg(e)) });
  const update = useMutation({ mutationFn: (status: string) => apiClient.updateApplicationStatus(id, status), onSuccess: () => { qc.invalidateQueries({ queryKey: keys.application(id) }); qc.invalidateQueries({ queryKey: keys.applications }); toast.success('Status updated'); }, onError: (e) => toast.error(errMsg(e)) });
  if (q.isLoading) return <Screen><Spinner size="large" /></Screen>;
  if (!app) return <Screen><Card><Secondary>Application not found</Secondary></Card></Screen>;
  const job = app.job;
  const coverText = cover ?? app.coverLetter ?? '';
  return (
    <Screen>
      <PageTitle title={job?.company || 'Unknown Company'} subtitle={job?.title} />
      <Row gap={8} wrap style={{ marginBottom: 12 }}>
        <StatusBadge status={app.status} />
        {job?.url ? <Button title="View job" size="sm" variant="secondary" onPress={() => Linking.openURL(job.url)} icon={<ExternalLink size={13} color="#fff" />} /> : null}
        {app.status === 'pending_review' ? <Button title={approve.isPending ? 'Approving...' : 'Approve & Submit'} size="sm" variant="primary" onPress={() => approve.mutate()} loading={approve.isPending} icon={<CheckCircle2 size={13} color="#fff" />} /> : null}
      </Row>
      <Card>
        <Row gap={8} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, flex: 1 }}>✉️ Cover Letter</Text>
          <Button title={editing ? 'Preview' : 'Edit'} size="sm" variant="ghost" onPress={() => setEditing((v) => !v)} icon={<Edit3 size={12} color={colors.textSecondary} />} />
        </Row>
        {editing ? <TextArea rows={12} value={coverText} onChangeText={setCover} /> : <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 12 }}><Body size={font.sm} style={{ lineHeight: 20 }}>{app.coverLetter || 'No cover letter generated.'}</Body></View>}
      </Card>
      {app.screeningQA && app.screeningQA.length > 0 ? (
        <Card>
          <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, marginBottom: 8 }}>🤖 Screening Answers</Text>
          {app.screeningQA.map((qa, i) => (
            <View key={i} style={{ marginBottom: 10 }}>
              <Secondary size={font.sm}>Q{i + 1}: {qa.question}</Secondary>
              <Body size={font.sm}>{qa.answer}</Body>
              {qa.confidence !== undefined ? <Muted size={font.xs}>Confidence: {Math.round(qa.confidence <= 1 ? qa.confidence * 100 : qa.confidence * 10)}%{qa.source ? ` · ${qa.source}` : ''}</Muted> : null}
            </View>
          ))}
        </Card>
      ) : null}
      <Card>
        <Text style={{ color: colors.textSecondary, fontWeight: '600', fontSize: font.md, marginBottom: 10 }}>Job Details</Text>
        {[
          { label: 'Platform', value: job?.platform },
          { label: 'Remote', value: job?.isRemote ? '✅ Yes' : '❌ No' },
          { label: 'Salary', value: job?.salaryRaw || '—' },
          { label: 'Location', value: job?.location || '—' },
          { label: 'Applied', value: fmtDate(app.appliedAt || app.createdAt || app.updatedAt, true) },
        ].map((it) => (
          <Row key={it.label} style={{ justifyContent: 'space-between', paddingVertical: 4 }}><Muted>{it.label}</Muted><Body size={font.sm}>{it.value}</Body></Row>
        ))}
        {job?.techStack?.length ? (
          <Row gap={6} wrap style={{ marginTop: 8 }}>
            {job.techStack.map((t) => <Text key={t} style={{ color: colors.brandLight, fontSize: font.xs, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: colors.brandGlow, borderWidth: 1, borderColor: colors.borderActive }}>{t}</Text>)}
          </Row>
        ) : null}
      </Card>
      <Card>
        <Text style={{ color: colors.textSecondary, fontWeight: '600', fontSize: font.md, marginBottom: 10 }}>Update Status</Text>
        <Select value={app.status} options={STATUS_OPTIONS.some((o) => o.value === app.status) ? STATUS_OPTIONS : [{ value: app.status, label: app.status }, ...STATUS_OPTIONS]} onChange={(v) => update.mutate(v)} />
      </Card>
      {job?.jdText ? (
        <Card>
          <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, marginBottom: 8 }}>📄 Job Description</Text>
          <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 12, maxHeight: 400 }}><Secondary size={font.sm} style={{ lineHeight: 20 }}>{job.jdText}</Secondary></View>
        </Card>
      ) : null}
    </Screen>
  );
};
