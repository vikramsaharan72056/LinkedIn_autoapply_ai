import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MessageSquare, RefreshCw, Search, Send, UserPlus } from 'lucide-react-native';
import { apiClient, errMsg, type OutreachConnection, type OutreachRecord } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Button, Checkbox, Input, Muted, Row, Secondary, TextArea, toast } from '../ui';
import { colors, font, radius, spacing } from '../theme';

export const outreachBadge = (status: OutreachRecord['status']) =>
  status === 'sent' || status === 'emailed' ? 'applied' : status === 'replied' ? 'interview' : status === 'failed' ? 'rejected' : status === 'skipped' ? 'viewed' : 'pending';
export const isWaitingForSend = (r: OutreachRecord) => !!r.contact && (r.status === 'draft' || r.status === 'sending');
/** The contact replied and asked for an email the owner has not sent yet. */
export const needsEmailAction = (r: OutreachRecord) => r.status === 'replied' && !!r.email && r.email.status !== 'sent';
/** The LinkedIn message itself is done (sent, answered, or followed up by email). */
export const messageDone = (r: OutreachRecord) => r.status === 'sent' || r.status === 'replied' || r.status === 'emailed';

/** The contact's reply and the email it asked for: reply pasted by the owner, email drafted by the backend, sent only here. */
const ReplyEmailPanel: React.FC<{ jobId: string; rec: OutreachRecord }> = ({ jobId, rec }) => {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.outreach });
  const [replyText, setReplyText] = useState('');
  const [draft, setDraft] = useState<{ to: string; subject: string; body: string; attachments: string[] } | null>(null);
  const [draftFor, setDraftFor] = useState('');
  const mail = rec.email;
  const key = mail ? `${rec.jobId}:${rec.updatedAt}` : '';
  if (mail && key !== draftFor) {
    setDraftFor(key);
    setDraft({ to: mail.to, subject: mail.subject, body: mail.body, attachments: mail.attachments });
  }
  const options = useQuery({ queryKey: ['outreach-attachments', jobId], queryFn: () => apiClient.outreachEmailAttachments(jobId), enabled: !!mail && mail.status !== 'sent', retry: false });
  const record = useMutation({ mutationFn: () => apiClient.outreachReply(jobId, replyText), onSuccess: (r) => { toast.show(r.email ? `Reply saved; email draft to ${r.email.to} is ready` : 'Reply saved'); setReplyText(''); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const save = useMutation({ mutationFn: () => apiClient.outreachEmailUpdate(jobId, draft || {}), onSuccess: () => { toast.show('Draft saved'); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const send = useMutation({
    mutationFn: async () => { if (draft) await apiClient.outreachEmailUpdate(jobId, draft); return apiClient.outreachEmailSend(jobId); },
    onSuccess: (r) => { if (r.email?.status === 'sent') toast.success(`Email sent to ${r.email.to}`); else toast.error(r.email?.error || 'Email not sent'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const sent = mail?.status === 'sent';
  const busy = send.isPending || save.isPending || mail?.status === 'sending';
  const toggle = (p: string) => setDraft((d) => (d ? { ...d, attachments: d.attachments.includes(p) ? d.attachments.filter((x) => x !== p) : [...d.attachments, p] } : d));
  return (
    <View style={{ marginTop: 10, padding: 10, borderRadius: radius.sm, backgroundColor: colors.bgSecondary, borderWidth: 1, borderColor: rec.reply ? (sent ? colors.green : colors.yellow) : colors.border }}>
      <Row gap={6} wrap style={{ marginBottom: 6 }}>
        <Mail size={14} color={colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>Reply from {rec.contact?.name || 'the contact'}</Muted>
        {rec.reply ? <Muted size={font.xs}>· {new Date(rec.reply.at).toLocaleString()} ({rec.reply.source})</Muted> : null}
      </Row>
      {rec.reply ? (
        <Secondary size={font.sm} style={{ marginBottom: 8 }}>“{rec.reply.text}”</Secondary>
      ) : (
        <View style={{ gap: 6 }}>
          <TextArea rows={2} value={replyText} onChangeText={setReplyText} placeholder="Paste what they replied on LinkedIn (an email address in it starts an email draft)" />
          <Button title="Save reply" size="sm" variant="secondary" disabled={!replyText.trim() || record.isPending} loading={record.isPending} onPress={() => record.mutate()} style={{ alignSelf: 'flex-end' }} />
        </View>
      )}
      {mail && draft ? (
        <View style={{ marginTop: 8, gap: 6 }}>
          <Secondary size={font.sm} style={{ fontWeight: '700' }}>{sent ? `Email sent ${mail.sentAt ? new Date(mail.sentAt).toLocaleString() : ''}` : 'Email they asked for (review, then Send)'}</Secondary>
          <Input label="To" value={draft.to} editable={!sent} onChangeText={(v) => setDraft({ ...draft, to: v })} autoCapitalize="none" keyboardType="email-address" />
          <Input label="Subject" value={draft.subject} editable={!sent} onChangeText={(v) => setDraft({ ...draft, subject: v })} />
          <TextArea rows={10} value={draft.body} editable={!sent} onChangeText={(v) => setDraft({ ...draft, body: v })} />
          <Row gap={8} wrap>
            <Muted size={font.xs}>Attach:</Muted>
            {(options.data || []).map((o) => <Checkbox key={o.path} checked={draft.attachments.includes(o.path)} onChange={() => !sent && toggle(o.path)} label={o.label} />)}
            {sent && !options.data?.length ? <Muted size={font.xs}>{mail.attachments.map((p) => p.split(/[\\/]/).pop()).join(', ')}</Muted> : null}
          </Row>
          {mail.error ? <Text style={{ color: colors.red, fontSize: font.xs }}>{mail.error}</Text> : null}
          {!sent ? (
            <Row gap={6} style={{ justifyContent: 'flex-end' }}>
              <Button title="Save draft" size="sm" variant="ghost" disabled={busy} onPress={() => save.mutate()} />
              <Button title="Send email" size="sm" variant="primary" disabled={busy || !draft.to.trim() || !draft.body.trim()} loading={busy} onPress={() => send.mutate()} icon={<Mail size={13} color="#fff" />} />
            </Row>
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

export const connectionText = (c?: OutreachConnection) => {
  if (!c || c.status === 'not_sent') return 'Not connected';
  if (c.status === 'pending') return `Request pending${c.requestedAt ? ` since ${new Date(c.requestedAt).toLocaleDateString()}` : ''}`;
  if (c.status === 'accepted') return `Connected${c.acceptedAt ? `, accepted ${new Date(c.acceptedAt).toLocaleDateString()}` : ''}`;
  if (c.status === 'withdrawn') return 'No longer pending';
  if (c.status === 'failed') return 'Connect failed';
  if (c.status === 'unavailable') return 'No Connect offered by LinkedIn';
  if (c.status === 'following') return `Following (no Connect offered)${c.followedAt ? ` since ${new Date(c.followedAt).toLocaleDateString()}` : ''}`;
  return 'Status unknown';
};
const connectionBadge = (c?: OutreachConnection) => (c?.status === 'accepted' ? 'interview' : c?.status === 'pending' ? 'shortlisted' : c?.status === 'failed' ? 'rejected' : 'viewed');
const canSendConnect = (c?: OutreachConnection) => !c || ['not_sent', 'withdrawn', 'failed', 'unavailable', 'unknown'].includes(c.status);

/** Connection request to the contact: state plus the owner's Connect and Check buttons (same as the board). */
const ConnectionRow: React.FC<{ jobId: string; rec: OutreachRecord }> = ({ jobId, rec }) => {
  const qc = useQueryClient();
  const [withNote, setWithNote] = useState(true);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.outreach });
  const connect = useMutation({
    mutationFn: () => apiClient.outreachConnect(jobId, withNote),
    onSuccess: (r) => {
      const c = r.connection;
      if (c?.status === 'accepted') toast.success(`Already connected with ${r.contact?.name}`);
      else if (c?.status === 'pending') toast.success(`Connection request sent to ${r.contact?.name}`);
      else toast.error(c?.error || 'Could not send the request');
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const check = useMutation({ mutationFn: () => apiClient.outreachCheckConnection(jobId), onSuccess: (r) => { toast.show(connectionText(r.connection)); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const c = rec.connection;
  const busy = connect.isPending || check.isPending;
  return (
    <View style={{ marginBottom: 6 }}>
      <Row gap={6} wrap>
        <UserPlus size={13} color={colors.textMuted} />
        <Muted size={font.xs}>Connection:</Muted>
        <Badge variant={connectionBadge(c)}>{connectionText(c)}</Badge>
        {c?.checkedAt ? <Muted size={font.xs}>checked {new Date(c.checkedAt).toLocaleString()}</Muted> : null}
      </Row>
      {c?.error ? <Text style={{ color: colors.red, fontSize: font.xs, marginTop: 2 }}>{c.error}</Text> : null}
      <Row gap={6} wrap style={{ marginTop: 6 }}>
        {canSendConnect(c) ? (
          <>
            <Checkbox checked={withNote} onChange={setWithNote} label="with note" />
            <Button title="Send connection request" size="sm" variant="secondary" onPress={() => connect.mutate()} disabled={busy} loading={connect.isPending} icon={<UserPlus size={13} color="#fff" />} />
          </>
        ) : null}
        <Button title="Check status" size="sm" variant="ghost" onPress={() => check.mutate()} disabled={busy} loading={check.isPending} icon={<RefreshCw size={13} color={colors.textSecondary} />} />
      </Row>
    </View>
  );
};

/**
 * HR outreach for one job: contact, ~100-word message, the owner's Send button and the connection row.
 * Pass `record` when the parent already holds it (HR messages page); otherwise it loads its own.
 */
export const OutreachBlock: React.FC<{ jobId: string; applied: boolean; record?: OutreachRecord | null; compact?: boolean }> = ({ jobId, applied, record, compact }) => {
  const qc = useQueryClient();
  const own = record === undefined;
  const q = useQuery({ queryKey: keys.outreachJob(jobId), queryFn: () => apiClient.outreachForJob(jobId), refetchInterval: 15000, retry: false, enabled: own });
  const rec: OutreachRecord | null | undefined = own ? q.data?.record : record;
  const [text, setText] = useState('');
  const [editedFor, setEditedFor] = useState('');
  const recKey = rec ? `${rec.jobId}:${rec.updatedAt}` : '';
  if (rec && recKey !== editedFor) {
    setEditedFor(recKey);
    setText(rec.message || '');
  }
  const refresh = () => qc.invalidateQueries({ queryKey: keys.outreach });
  const prepare = useMutation({ mutationFn: (search: boolean) => apiClient.outreachPrepare(jobId, search), onSuccess: (r) => { toast.show(r.contact ? `Contact: ${r.contact.name}` : 'No HR contact found yet'); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const send = useMutation({ mutationFn: () => apiClient.outreachSend(jobId, text), onSuccess: (r) => { if (r.status === 'sent') toast.success(`Sent to ${r.contact?.name}`); else toast.error(r.error || r.status); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const pick = useMutation({ mutationFn: (c: OutreachRecord['contact']) => apiClient.outreachContact(jobId, c), onSuccess: refresh });
  const skip = useMutation({ mutationFn: () => apiClient.outreachSkip(jobId), onSuccess: refresh });
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <View style={compact ? undefined : { marginTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm }}>
      <Row gap={8} style={{ marginBottom: 6 }}>
        <MessageSquare size={14} color={rec?.status === 'sent' ? colors.green : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>HR message</Muted>
        {rec ? <Badge variant={outreachBadge(rec.status)}>{rec.status.replace(/_/g, ' ')}{rec.kind ? ` (${rec.kind === 'message' ? 'message' : 'connection note'})` : ''}</Badge> : null}
        <View style={{ flex: 1 }} />
        {!rec || !messageDone(rec) ? <Button title={rec ? 'Find contact' : 'Prepare'} size="sm" variant="ghost" onPress={() => prepare.mutate(!!rec)} loading={prepare.isPending} icon={<Search size={13} color={colors.textSecondary} />} /> : null}
      </Row>
      {!rec ? (
        <Secondary>{applied ? 'Not prepared yet. Press Prepare to find the HR contact and draft a message.' : 'Available after the application is submitted.'}</Secondary>
      ) : (
        <>
          {rec.contact ? (
            <>
              <Text style={{ color: colors.textPrimary, fontSize: font.sm, marginBottom: 6 }}>
                To: <Text style={{ fontWeight: '700', color: colors.brandLight }} onPress={() => Linking.openURL(rec.contact!.url)}>{rec.contact.name}</Text>
                <Text style={{ color: colors.textMuted }}> - {rec.contact.headline.slice(0, 90)} - via {rec.contact.source}</Text>
              </Text>
              <ConnectionRow jobId={jobId} rec={rec} />
            </>
          ) : (
            <Text style={{ color: colors.yellow, fontSize: font.sm, marginBottom: 6 }}>No HR contact found for {rec.company}. Press Find contact to search LinkedIn by company.</Text>
          )}
          {rec.candidates.length > 1 && !messageDone(rec) ? (
            <Row gap={6} wrap style={{ marginBottom: 6 }}>
              <Muted size={font.xs}>Other contacts:</Muted>
              {rec.candidates.filter((c) => c.url !== rec.contact?.url).slice(0, 3).map((c) => (
                <Pressable key={c.url} onPress={() => pick.mutate(c)}><Text style={{ color: colors.brandLight, fontSize: font.xs }}>{c.name}</Text></Pressable>
              ))}
            </Row>
          ) : null}
          <TextArea rows={5} value={text} onChangeText={setText} editable={!messageDone(rec) && rec.status !== 'sending'} />
          <Row gap={8} wrap>
            <Muted size={font.xs}>{words} words</Muted>
            {rec.error ? <Text style={{ color: colors.red, fontSize: font.xs, flex: 1 }}>{rec.error}</Text> : null}
          </Row>
          <Row gap={6} wrap style={{ marginTop: 6, justifyContent: 'flex-end' }}>
            {!messageDone(rec) ? <Button title="Send on LinkedIn" size="sm" variant="primary" onPress={() => send.mutate()} disabled={send.isPending || rec.status === 'sending' || !rec.contact || !text.trim()} loading={send.isPending || rec.status === 'sending'} icon={<Send size={13} color="#fff" />} /> : null}
            {!messageDone(rec) && rec.status !== 'skipped' ? <Button title="Skip" size="sm" variant="ghost" onPress={() => skip.mutate()} /> : null}
            {messageDone(rec) ? <Muted size={font.xs}>Sent {rec.sentAt ? new Date(rec.sentAt).toLocaleString() : ''}</Muted> : null}
          </Row>
          {messageDone(rec) ? <ReplyEmailPanel jobId={jobId} rec={rec} /> : null}
        </>
      )}
    </View>
  );
};
