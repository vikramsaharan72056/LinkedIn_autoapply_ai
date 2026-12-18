import React, { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, FileDown, ShieldAlert, X } from 'lucide-react-native';
import { apiClient, assetUrl, errMsg, type PendingQuestion } from '../lib/api';
import { keys } from '../lib/query';
import { live, type ConfirmPayload } from '../lib/socket';
import { Body, Button, Input, Muted, Row, Secondary, Sheet, TextArea, toast } from '../ui';
import { colors, font, radius, spacing } from '../theme';

/**
 * The two interactive moments of an Easy Apply run, exactly like the board: a question the engine
 * cannot answer, and the review step before Submit. Driven by the socket, with the apply state as a
 * fallback so a question raised while the app was closed still shows up.
 */
export const LiveModals: React.FC = () => {
  const qc = useQueryClient();
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [confirm, setConfirm] = useState<ConfirmPayload | null>(null);
  const applyState = useQuery({ queryKey: keys.applyState, queryFn: apiClient.getApplyState, refetchInterval: 5000, retry: false });

  useEffect(() => {
    const offQ = live.onQuestion(setQuestion);
    const offC = live.onConfirm(setConfirm);
    return () => {
      offQ();
      offC();
    };
  }, []);
  // Fallback for events missed while the app was closed: reconcile with the polled apply state during render.
  const [seenState, setSeenState] = useState<typeof applyState.data>(undefined);
  const st = applyState.data;
  if (st && st !== seenState) {
    setSeenState(st);
    if (st.pendingQuestion && !question) setQuestion(st.pendingQuestion);
    if (!st.running && !st.awaitingConfirmation) {
      if (confirm) setConfirm(null);
      if (question && !st.pendingQuestion) setQuestion(null);
    }
  }

  const answer = useMutation({
    mutationFn: ({ q, value }: { q: PendingQuestion; value: string | null }) => apiClient.answerQuestion(q.applicationId, q.id, value),
    onSuccess: (r) => {
      if (r.ok) {
        toast.success('Answer sent to the form');
        setQuestion(null);
      } else toast.error(r.error || 'Could not deliver the answer');
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'submit' | 'cancel' }) => apiClient.confirmApply(id, action),
    onSuccess: (_r, v) => {
      toast.show(v.action === 'submit' ? 'Submitting...' : 'Cancelled');
      setConfirm(null);
      qc.invalidateQueries({ queryKey: keys.jobs });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <>
      {question ? <QuestionSheet data={question} pending={answer.isPending} onAnswer={(value) => answer.mutate({ q: question, value })} /> : null}
      {confirm ? <ConfirmSheet data={confirm} pending={decide.isPending} onSubmit={() => decide.mutate({ id: confirm.applicationId, action: 'submit' })} onCancel={() => decide.mutate({ id: confirm.applicationId, action: 'cancel' })} /> : null}
    </>
  );
};

export const QuestionSheet: React.FC<{ data: PendingQuestion; pending: boolean; onAnswer: (answer: string | null) => void }> = ({ data, pending, onAnswer }) => {
  const [value, setValue] = useState(data.suggested || '');
  const [forQuestion, setForQuestion] = useState(data.id);
  // A new question arrived while the sheet was open: reset the draft during render.
  if (data.id !== forQuestion) {
    setForQuestion(data.id);
    setValue(data.suggested || '');
  }
  const hasOptions = !!data.options && data.options.length > 0;
  return (
    <Sheet visible onClose={() => undefined} title="LinkedIn is asking something I can't answer" full>
      <Row gap={8} style={{ marginBottom: 6 }}>
        <AlertCircle size={18} color={colors.yellow} />
        <Secondary style={{ flex: 1 }}>{data.title} @ {data.company}. Your answer is filled into the form now and remembered for future applications.</Secondary>
      </Row>
      {data.context ? <Muted size={font.xs} style={{ marginBottom: 4 }}>Where: {data.context}</Muted> : null}
      <Body bold size={font.lg} style={{ marginBottom: 8 }}>{data.question}{data.required ? ' *' : ''}</Body>
      {hasOptions ? (
        <View style={{ gap: 6 }}>
          {data.options!.map((o) => (
            <Pressable key={o} onPress={() => setValue(o)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: radius.sm, backgroundColor: value === o ? colors.bgSecondary : 'transparent' }}>
              <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: value === o ? colors.brandLight : colors.textMuted, alignItems: 'center', justifyContent: 'center' }}>{value === o ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brandLight }} /> : null}</View>
              <Text style={{ color: colors.textPrimary, fontSize: font.md, flex: 1 }}>{o}</Text>
            </Pressable>
          ))}
        </View>
      ) : data.type === 'textarea' ? (
        <TextArea value={value} onChangeText={setValue} autoFocus />
      ) : (
        <Input value={value} onChangeText={setValue} keyboardType={data.type === 'number' ? 'numeric' : 'default'} autoFocus onSubmitEditing={() => value.trim() && onAnswer(value)} />
      )}
      {data.suggested ? <Muted size={font.xs} style={{ marginTop: 6 }}>Engine's guess: {data.suggested}</Muted> : null}
      <Row gap={10} style={{ justifyContent: 'flex-end', marginTop: spacing.lg }}>
        <Button title="Skip" variant="secondary" onPress={() => onAnswer(null)} disabled={pending} />
        <Button title="Use this answer" variant="primary" onPress={() => onAnswer(value)} disabled={pending || !value.trim()} loading={pending} icon={<Check size={14} color="#fff" />} />
      </Row>
    </Sheet>
  );
};

export const ConfirmSheet: React.FC<{ data: ConfirmPayload; onSubmit: () => void; onCancel: () => void; pending: boolean }> = ({ data, onSubmit, onCancel, pending }) => (
  <Sheet visible onClose={() => undefined} title="Review before submitting" full>
    <Row gap={8} style={{ marginBottom: 10 }}>
      <ShieldAlert size={18} color={colors.brandLight} />
      <Secondary style={{ flex: 1 }}>{data.title} @ {data.company}. The Easy Apply form is filled and waiting at the Review step in the LinkedIn app. Nothing is sent until you press Submit.</Secondary>
    </Row>
    <Muted size={font.xs} style={{ marginBottom: 4 }}>Form screenshot</Muted>
    {data.screenshotUrl ? (
      <Image source={{ uri: assetUrl(data.screenshotUrl) }} style={{ width: '100%', aspectRatio: 0.75, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, marginBottom: 10 }} contentFit="contain" />
    ) : (
      <Secondary style={{ marginBottom: 10 }}>No screenshot (the LinkedIn window was hidden). The form is at the Review step in the LinkedIn app; check it there and confirm below.</Secondary>
    )}
    <Muted size={font.xs} style={{ marginBottom: 4 }}>Answers entered ({data.answers.length})</Muted>
    <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 10, maxHeight: 320 }}>
      {data.answers.map((q, i) => (
        <View key={i} style={{ marginBottom: 8 }}>
          <Secondary>{q.question}</Secondary>
          <Text style={{ color: colors.textPrimary, fontSize: font.sm }}>
            <Text style={{ fontWeight: '700' }}>{q.answer}</Text>{' '}
            <Text style={{ color: q.source === 'default' ? colors.yellow : colors.textMuted, fontSize: 10 }}>{q.source}{q.source === 'default' ? ' (low confidence, check in the app)' : ''}</Text>
          </Text>
        </View>
      ))}
    </View>
    {data.resumePdf ? <Button title="Resume that was uploaded" variant="secondary" size="sm" style={{ alignSelf: 'flex-start', marginTop: 10 }} icon={<FileDown size={14} color="#fff" />} onPress={() => Linking.openURL(assetUrl(data.resumePdf))} /> : null}
    <Row gap={10} style={{ justifyContent: 'flex-end', marginTop: spacing.lg }}>
      <Button title="Cancel and discard" variant="secondary" onPress={onCancel} disabled={pending} icon={<X size={14} color="#fff" />} />
      <Button title="Submit application" variant="primary" onPress={onSubmit} disabled={pending} loading={pending} icon={<Check size={14} color="#fff" />} />
    </Row>
    <Row gap={6} style={{ marginTop: 10 }}>
      <AlertCircle size={12} color={colors.textMuted} />
      <Muted size={font.xs}>You can also edit any field directly in LinkedIn before pressing Submit here.</Muted>
    </Row>
  </Sheet>
);
