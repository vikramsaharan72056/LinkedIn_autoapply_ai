import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileDown, RefreshCw, RotateCcw, Send, Sparkles, Square } from 'lucide-react-native';
import { apiClient, assetUrl, errMsg, type Application, type Job } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Body, Button, Muted, Row, Secondary, Sheet, toast } from '../../ui';
import { colors, font, radius, scoreColor, statusBadge, verdictColor } from '../../theme';
import { OutreachBlock } from '../OutreachBlock';

const Chip: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Text style={{ color: colors.textSecondary, fontSize: font.xs, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: colors.bgSecondary, marginRight: 4, marginBottom: 4 }}>{children}</Text>
);

const ResumePreview: React.FC<{ resume: any }> = ({ resume }) => (
  <View>
    <Body bold size={font.lg}>{resume.name}</Body>
    <Secondary style={{ marginBottom: 8 }}>{resume.headline}</Secondary>
    {resume.summary ? <Body size={font.sm} style={{ marginBottom: 8 }}>{resume.summary}</Body> : null}
    {(resume.skills || []).map((g: any) => (
      <Body key={g.category} size={font.sm}><Text style={{ fontWeight: '700' }}>{g.category}:</Text> {(g.items || []).join(', ')}</Body>
    ))}
    {(resume.experience || []).map((e: any, i: number) => (
      <View key={i} style={{ marginTop: 8 }}>
        <Body size={font.sm}><Text style={{ fontWeight: '700' }}>{e.role}</Text> · {e.company} <Text style={{ color: colors.textMuted }}>{e.duration}</Text></Body>
        {(e.bullets || []).map((b: string, k: number) => <Secondary key={k} size={font.sm}>• {b}</Secondary>)}
      </View>
    ))}
    {(resume.projects || []).map((p: any, i: number) => (
      <View key={i} style={{ marginTop: 6 }}>
        <Body size={font.sm}><Text style={{ fontWeight: '700' }}>{p.name}</Text> <Text style={{ color: colors.textMuted }}>{(p.tech || []).join(', ')}</Text></Body>
        {(p.bullets || []).map((b: string, k: number) => <Secondary key={k} size={font.sm}>• {b}</Secondary>)}
      </View>
    ))}
  </View>
);

/** Steps 3 to 5 on the board, as a sheet: assessment, resume, cover letter, answers, apply / stop / reset, HR message. */
export const AssessmentSheet: React.FC<{ job: Job | null; onClose: () => void }> = ({ job, onClose }) => {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'summary' | 'resume' | 'cover' | 'answers'>('summary');
  const application = useQuery({ queryKey: keys.appForJob(job?.id || ''), queryFn: () => apiClient.getApplicationForJob(job!.id), enabled: !!job && job.assessmentStatus === 'done', retry: false, refetchInterval: 6000 });
  const applyState = useQuery({ queryKey: keys.applyState, queryFn: apiClient.getApplyState, refetchInterval: 4000, retry: false });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: ['app-for-job'] });
    qc.invalidateQueries({ queryKey: keys.applyState });
    qc.invalidateQueries({ queryKey: keys.autopilot });
  };
  const queue = useMutation({ mutationFn: (ids: string[]) => apiClient.queueAssessment(ids), onSuccess: () => { toast.success('Queued for Claude Desktop. Ask Claude: "Assess my pending AutoApply jobs".'); invalidate(); }, onError: (e) => toast.error(errMsg(e)) });
  const reassess = useMutation({ mutationFn: (id: string) => apiClient.runApiAssessment(id), onSuccess: () => { toast.success('Queued for Claude Desktop again.'); invalidate(); }, onError: (e) => toast.error(errMsg(e)) });
  const start = useMutation({
    mutationFn: (applicationId: string) => apiClient.startApply(applicationId),
    onSuccess: (r) => {
      if (r.success) toast.success(`Submitted (${r.steps} steps, confirmed by LinkedIn)`);
      else toast.error(r.error || 'Did not complete');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stop = useMutation({ mutationFn: apiClient.stopApply, onSuccess: (r) => { toast.show(r.stopped ? 'Stopping the Easy Apply run...' : 'No run in progress'); invalidate(); }, onError: (e) => toast.error(errMsg(e)) });
  const reset = useMutation({ mutationFn: (id: string) => apiClient.resetApply(id), onSuccess: () => { toast.success('Application reset; you can apply again'); invalidate(); }, onError: (e) => toast.error(errMsg(e)) });
  const verify = useMutation({
    mutationFn: ({ id, verified }: { id: string; verified: boolean }) => apiClient.verifyResume(id, verified),
    onSuccess: (r) => { toast.success(r.resumeVerifiedAt ? 'Resume verified. Submissions for this job are unlocked.' : 'Verification withdrawn.'); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const [pdfOpened, setPdfOpened] = useState(false);

  if (!job) return null;
  const app: Application | null = application.data || null;
  const a = job.assessment || {};
  const status = app?.status;
  const running = !!applyState.data?.running;
  const engineBusyWithThis = running && applyState.data?.applicationId === app?.id;
  const canApply = !!app && job.isEasyApply && !job.alreadyApplied && !job.isClosed && status !== 'applied' && status !== 'applying' && status !== 'awaiting_confirmation';
  const applying = start.isPending || running;

  return (
    <Sheet visible onClose={onClose} title={job.title} full>
      <Secondary>{job.company}{job.location ? ` · ${job.location}` : ''}{job.postedText ? ` · ${job.postedText}` : ''}</Secondary>
      <Muted size={font.xs} style={{ marginTop: 4, marginBottom: 10 }}>{(job.preScoreReasons || []).join(' · ')}</Muted>

      {job.assessmentStatus !== 'done' ? (
        <View style={{ gap: 10 }}>
          <Secondary>
            {job.assessmentStatus === 'pending'
              ? `Queued. Waiting for Claude Desktop to submit the assessment.${job.assessmentScore != null ? ` Its previous assessment (${job.assessmentScore}, ${job.assessmentVerdict}) is on hold until the fresh one lands.` : ''}`
              : job.assessmentStatus === 'skipped'
                ? `Skipped.${job.assessmentScore != null ? ` Its previous assessment (${job.assessmentScore}, ${job.assessmentVerdict}) is on hold.` : ''} Queue it again to assess it.`
                : 'Not assessed yet.'}
          </Secondary>
          {job.assessmentStatus !== 'pending' ? <Button title="Queue for Claude Desktop" size="sm" variant="primary" onPress={() => queue.mutate([job.id])} loading={queue.isPending} icon={<Sparkles size={13} color="#fff" />} style={{ alignSelf: 'flex-start' }} /> : null}
          <Muted size={font.xs}>Job description</Muted>
          <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 10, maxHeight: 320 }}>
            <Secondary size={font.sm}>{job.jdText || '(no description captured yet)'}</Secondary>
          </View>
        </View>
      ) : (
        <View>
          <Row gap={12} style={{ marginBottom: 10 }}>
            <Text style={{ fontSize: 32, fontWeight: '800', color: scoreColor(job.assessmentScore) }}>{job.assessmentScore}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', textTransform: 'uppercase', color: verdictColor(job.assessmentVerdict), fontSize: font.sm }}>{job.assessmentVerdict}</Text>
              <Muted size={font.xs}>by {job.assessedBy} · {job.assessedAt ? new Date(job.assessedAt).toLocaleString() : ''}</Muted>
            </View>
            {app?.resumePdf ? <Button title="Resume PDF" size="sm" variant="secondary" onPress={() => Linking.openURL(assetUrl(app.resumePdf!))} icon={<FileDown size={13} color="#fff" />} /> : null}
            <Button title="" size="sm" variant="ghost" onPress={() => reassess.mutate(job.id)} loading={reassess.isPending} icon={<RefreshCw size={14} color={colors.textSecondary} />} />
          </Row>
          {status ? (
            <Row gap={6} style={{ marginBottom: 10 }} wrap>
              <Secondary>Status:</Secondary>
              <Badge variant={statusBadge(status)}>{status.replace(/_/g, ' ')}</Badge>
              {app?.submissionConfirmed ? <CheckCircle2 size={14} color={colors.green} /> : null}
              {app?.notes ? <Text style={{ color: colors.yellow, fontSize: font.xs, flex: 1 }}>{app.notes}</Text> : null}
            </Row>
          ) : null}
          <Row gap={4} style={{ marginBottom: 10 }}>
            {(['summary', 'resume', 'cover', 'answers'] as const).map((t) => (
              <Pressable key={t} onPress={() => setTab(t)} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: tab === t ? colors.brand : colors.bgSecondary }}>
                <Text style={{ color: tab === t ? '#fff' : colors.textSecondary, fontSize: font.xs, textTransform: 'capitalize' }}>{t}</Text>
              </Pressable>
            ))}
          </Row>
          <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 10, maxHeight: 340 }}>
            {tab === 'summary' ? (
              <View>
                <Body size={font.sm} style={{ marginBottom: 8 }}>{a.summary}</Body>
                {(a.reasons || []).map((r: string, i: number) => <Secondary key={i} size={font.sm}>• {r}</Secondary>)}
                <Row wrap style={{ marginTop: 8 }} gap={0}><Text style={{ color: colors.green, fontWeight: '700', fontSize: font.sm, marginRight: 6 }}>Matched:</Text>{(a.matchedSkills || []).map((s: string) => <Chip key={s}>{s}</Chip>)}</Row>
                <Row wrap style={{ marginTop: 6 }} gap={0}><Text style={{ color: colors.yellow, fontWeight: '700', fontSize: font.sm, marginRight: 6 }}>Gaps:</Text>{(a.gaps || []).map((s: string) => <Chip key={s}>{s}</Chip>)}</Row>
                {a.redFlags?.length ? <Body size={font.sm} style={{ marginTop: 6 }}><Text style={{ color: colors.red, fontWeight: '700' }}>Red flags:</Text> {a.redFlags.join('; ')}</Body> : null}
              </View>
            ) : null}
            {tab === 'resume' ? (app?.resumeJson ? <ResumePreview resume={app.resumeJson} /> : <Muted>No tailored resume yet.</Muted>) : null}
            {tab === 'cover' ? <Body size={font.sm}>{app?.coverLetter || a.coverLetter || '(no cover letter)'}</Body> : null}
            {tab === 'answers' ? (
              (app?.screeningQA || []).length === 0 ? <Muted>No answers yet. They are filled during Easy Apply.</Muted> : (app?.screeningQA || []).map((q, i) => (
                <View key={i} style={{ marginBottom: 8 }}>
                  <Secondary size={font.sm}>{q.question}</Secondary>
                  <Body size={font.sm}><Text style={{ fontWeight: '700' }}>{q.answer}</Text> <Text style={{ color: colors.textMuted, fontSize: 10 }}>{q.source}{q.confidence !== undefined ? ` · ${Math.round(q.confidence * 100)}%` : ''}</Text></Body>
                </View>
              ))
            ) : null}
          </View>
          {app?.resumePdf && status !== 'applied' && !job.alreadyApplied ? (
            <View style={{ marginTop: 12, padding: 10, borderRadius: radius.sm, borderWidth: 1, borderColor: app.resumeVerifiedAt ? colors.green : colors.yellow, backgroundColor: colors.bgSecondary, gap: 8 }}>
              {app.resumeVerifiedAt ? (
                <Row gap={8}>
                  <CheckCircle2 size={16} color={colors.green} />
                  <Body size={font.sm} style={{ flex: 1 }}>Resume verified {new Date(app.resumeVerifiedAt).toLocaleString()}. Submissions unlocked.</Body>
                  <Button title="Withdraw" size="sm" variant="ghost" onPress={() => verify.mutate({ id: app.id, verified: false })} loading={verify.isPending} />
                </Row>
              ) : (
                <>
                  <Text style={{ color: colors.yellow, fontSize: font.sm }}><Text style={{ fontWeight: '700' }}>Resume not verified.</Text> Open the tailored PDF, read it, then confirm. Nothing is submitted before that, not even by Autopilot.</Text>
                  <Row gap={8} wrap>
                    <Button title="Open the PDF" size="sm" variant="secondary" onPress={() => { setPdfOpened(true); Linking.openURL(assetUrl(app.resumePdf!)); }} icon={<FileDown size={13} color="#fff" />} />
                    <Button title="Resume verified" size="sm" variant="primary" disabled={!pdfOpened} onPress={() => verify.mutate({ id: app.id, verified: true })} loading={verify.isPending} icon={<CheckCircle2 size={13} color="#fff" />} />
                  </Row>
                  {!pdfOpened ? <Muted size={font.xs}>Open the PDF first.</Muted> : null}
                </>
              )}
            </View>
          ) : null}
          <Row gap={8} style={{ marginTop: 12 }}>
            <Button
              title={status === 'applied' ? 'Already applied' : applying ? 'Filling Easy Apply in LinkedIn...' : app?.resumePdf && !app.resumeVerifiedAt ? 'Verify the resume to unlock Apply' : 'Apply in LinkedIn (Easy Apply)'}
              variant="primary"
              size="lg"
              style={{ flex: 1 }}
              disabled={!canApply || applying || (!!app?.resumePdf && !app?.resumeVerifiedAt)}
              loading={start.isPending}
              onPress={() => app && start.mutate(app.id)}
              icon={<Send size={15} color="#fff" />}
            />
            {engineBusyWithThis ? <Button title="Stop" variant="danger" size="lg" onPress={() => stop.mutate()} icon={<Square size={15} color="#fff" />} /> : null}
            {!engineBusyWithThis && status && ['applying', 'awaiting_confirmation', 'failed', 'skipped'].includes(status) && !job.alreadyApplied && !job.isClosed ? (
              <Button title="Reset" variant="secondary" size="lg" onPress={() => app && reset.mutate(app.id)} icon={<RotateCcw size={15} color="#fff" />} />
            ) : null}
          </Row>
          <OutreachBlock jobId={job.id} applied={status === 'applied' || !!job.alreadyApplied} />
          {!job.isEasyApply ? <Text style={{ color: colors.yellow, fontSize: font.xs, marginTop: 6 }}>This job is not Easy Apply.</Text> : null}
        </View>
      )}
    </Sheet>
  );
};
