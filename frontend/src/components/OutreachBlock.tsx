import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Mail, MessageSquare, RefreshCw, Search, Send, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, type OutreachRecord } from '../lib/api';
import { canSendConnect, connectionClass, connectionText, messageDone, outreachStatusClass, requestError as errMsg } from '../lib/outreach';

/**
 * The contact's reply and the email it asked for. The reply is pasted by the owner (or read by a scan);
 * the email is drafted by the backend, editable here, and leaves only through the Send button.
 */
const ReplyEmailPanel: React.FC<{ jobId: string; rec: OutreachRecord }> = ({ jobId, rec }) => {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['outreach'] });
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
  const record = useMutation({ mutationFn: () => apiClient.outreachReply(jobId, replyText), onSuccess: (r) => { toast(r.email ? `Reply saved; email draft to ${r.email.to} is ready` : 'Reply saved'); setReplyText(''); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const save = useMutation({ mutationFn: () => apiClient.outreachEmailUpdate(jobId, draft || {}), onSuccess: () => { toast('Draft saved'); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const send = useMutation({
    mutationFn: async () => { if (draft) await apiClient.outreachEmailUpdate(jobId, draft); return apiClient.outreachEmailSend(jobId); },
    onSuccess: (r) => { if (r.email?.status === 'sent') toast.success(`Email sent to ${r.email.to}`); else toast.error(r.email?.error || 'Email not sent'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const sent = mail?.status === 'sent';
  const busy = send.isPending || save.isPending || mail?.status === 'sending';
  const toggleAttachment = (p: string) => setDraft((d) => (d ? { ...d, attachments: d.attachments.includes(p) ? d.attachments.filter((x) => x !== p) : [...d.attachments, p] } : d));
  return (
    <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-secondary)', border: `1px solid ${rec.reply ? (sent ? 'var(--accent-green)' : 'var(--accent-yellow)') : 'var(--border)'}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '6px' }}>
        <Mail size={14} /> Reply from {rec.contact?.name || 'the contact'}
        {rec.reply && <span style={{ textTransform: 'none', fontWeight: 400 }}>· {new Date(rec.reply.at).toLocaleString()} ({rec.reply.source})</span>}
      </div>
      {rec.reply ? (
        <div style={{ fontSize: '12px', whiteSpace: 'pre-wrap', marginBottom: '8px' }}>“{rec.reply.text}”</div>
      ) : (
        <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
          <textarea className="form-input" rows={2} placeholder="Paste what they replied on LinkedIn (an email address in it starts an email draft)" value={replyText} onChange={(e) => setReplyText(e.target.value)} style={{ fontSize: '12px', flex: 1 }} />
          <button className="btn btn-secondary btn-sm" disabled={!replyText.trim() || record.isPending} onClick={() => record.mutate()}>{record.isPending ? <Loader2 size={14} className="spin" /> : 'Save reply'}</button>
        </div>
      )}
      {mail && draft && (
        <div style={{ marginTop: '8px' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>{sent ? `Email sent ${mail.sentAt ? new Date(mail.sentAt).toLocaleString() : ''}` : 'Email they asked for (review, then Send)'}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '60px 1fr', gap: '6px 8px', alignItems: 'center', fontSize: '12px' }}>
            <span style={{ color: 'var(--text-muted)' }}>To</span>
            <input className="form-input" value={draft.to} readOnly={sent} onChange={(e) => setDraft({ ...draft, to: e.target.value })} style={{ fontSize: '12px' }} />
            <span style={{ color: 'var(--text-muted)' }}>Subject</span>
            <input className="form-input" value={draft.subject} readOnly={sent} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} style={{ fontSize: '12px' }} />
          </div>
          <textarea className="form-input" rows={11} value={draft.body} readOnly={sent} onChange={(e) => setDraft({ ...draft, body: e.target.value })} style={{ fontSize: '12px', lineHeight: 1.45, marginTop: '6px', fontFamily: 'inherit' }} />
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <span>Attach:</span>
            {(options.data || []).map((o) => (
              <label key={o.path} style={{ display: 'flex', gap: '4px', alignItems: 'center', cursor: sent ? 'default' : 'pointer' }}>
                <input type="checkbox" disabled={sent} checked={draft.attachments.includes(o.path)} onChange={() => toggleAttachment(o.path)} /> {o.label}
              </label>
            ))}
            {sent && !options.data?.length && <span>{mail.attachments.map((p) => p.split(/[\\/]/).pop()).join(', ')}</span>}
          </div>
          <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '8px', alignItems: 'center' }}>
            {mail.error && <span style={{ color: 'var(--accent-red)', fontSize: '11px', marginRight: 'auto' }}>{mail.error}</span>}
            {!sent && (
              <>
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => save.mutate()}>Save draft</button>
                <button className="btn btn-primary btn-sm" disabled={busy || !draft.to.trim() || !draft.body.trim()} onClick={() => send.mutate()} title="Send this email now from your mailbox">
                  {busy ? <Loader2 size={14} className="spin" /> : <Mail size={14} />} Send email
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/** Connection request to the contact: its state (pending / accepted) plus the owner's Connect and Check buttons. */
const ConnectionRow: React.FC<{ jobId: string; rec: OutreachRecord }> = ({ jobId, rec }) => {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['outreach'] });
  const connect = useMutation({
    mutationFn: () => apiClient.outreachConnect(jobId, false),
    onSuccess: (r) => {
      const c = r.connection;
      if (c?.status === 'accepted') toast.success(`Already connected with ${r.contact?.name}`);
      else if (c?.status === 'pending') toast.success(`Connection request sent to ${r.contact?.name}`);
      else toast.error(c?.error || 'Could not send the request');
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const check = useMutation({
    mutationFn: () => apiClient.outreachCheckConnection(jobId),
    onSuccess: (r) => { toast(connectionText(r.connection)); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const c = rec.connection;
  const canSend = canSendConnect(c);
  const busy = connect.isPending || check.isPending;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '6px' }}>
      <UserPlus size={13} />
      <span>Connection:</span>
      <span className={`badge ${connectionClass(c)}`}>{connectionText(c)}</span>
      {c?.checkedAt && <span title="Last time the profile was checked">checked {new Date(c.checkedAt).toLocaleString()}</span>}
      {c?.error && <span style={{ color: 'var(--accent-red)' }}>{c.error}</span>}
      {c?.trace && c.trace.length > 0 && (
        <details style={{ fontSize: '11px' }}>
          <summary style={{ cursor: 'pointer' }}>steps ({c.trace.length})</summary>
          {c.trace.map((t, i) => <div key={i} style={{ color: 'var(--text-secondary)' }}>{t}</div>)}
        </details>
      )}
      <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px', alignItems: 'center' }}>
        {canSend && (
          <>
            <span title="Connection requests always go without a note (your rule); the message is sent separately once they accept">no note</span>
            <button className="btn btn-secondary btn-sm" onClick={() => connect.mutate()} disabled={busy} title="Send a connection request through the LinkedIn app now">
              {connect.isPending ? <Loader2 size={14} className="spin" /> : <UserPlus size={14} />} Send connection request
            </button>
          </>
        )}
        <button className="btn btn-ghost btn-sm" onClick={() => check.mutate()} disabled={busy} title="Open the profile and read whether the request is pending or accepted (sends nothing)">
          {check.isPending ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check status
        </button>
      </div>
    </div>
  );
};

/**
 * HR outreach for one job: contact, ~100-word message, and the owner's Send button.
 * Pass `record` when the parent already holds the record (the HR messages page); otherwise it loads its own.
 * Nothing here sends anything until the owner presses "Send on LinkedIn".
 */
export const OutreachBlock: React.FC<{ jobId: string; applied: boolean; record?: OutreachRecord | null; compact?: boolean }> = ({ jobId, applied, record, compact }) => {
  const qc = useQueryClient();
  const own = record === undefined;
  const q = useQuery({ queryKey: ['outreach', jobId], queryFn: () => apiClient.outreachForJob(jobId), refetchInterval: 15000, retry: false, enabled: own });
  const rec: OutreachRecord | null | undefined = own ? q.data?.record : record;
  const [text, setText] = useState('');
  const [editedFor, setEditedFor] = useState('');
  // Reload the editable text whenever the record changes on the server (new draft, sent, etc.), keeping the owner's edits otherwise.
  const recKey = rec ? `${rec.jobId}:${rec.updatedAt}` : '';
  if (rec && recKey !== editedFor) {
    setEditedFor(recKey);
    setText(rec.message || '');
  }
  const refresh = () => qc.invalidateQueries({ queryKey: ['outreach'] });
  const prepare = useMutation({
    mutationFn: (search: boolean) => apiClient.outreachPrepare(jobId, search),
    onSuccess: (r) => { toast(r.contact ? `Contact: ${r.contact.name}` : 'No HR contact found yet'); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const send = useMutation({
    mutationFn: () => apiClient.outreachSend(jobId, text),
    onSuccess: (r) => { if (r.status === 'sent') toast.success(`Sent to ${r.contact?.name}`); else toast.error(r.error || r.status); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const pick = useMutation({
    mutationFn: (c: OutreachRecord['contact']) => apiClient.outreachContact(jobId, c),
    onSuccess: refresh,
  });
  const skip = useMutation({ mutationFn: () => apiClient.outreachSkip(jobId), onSuccess: refresh });
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <div style={compact ? undefined : { marginTop: '12px', borderTop: '1px solid var(--border)', paddingTop: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
        <MessageSquare size={14} color={rec?.status === 'sent' ? 'var(--accent-green)' : 'var(--text-muted)'} />
        <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>HR message</span>
        {rec && <span className={`badge ${outreachStatusClass(rec.status)}`}>{rec.status.replace(/_/g, ' ')}{rec.kind ? ` (${rec.kind === 'message' ? 'message' : 'connection note'})` : ''}</span>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
          {(!rec || !messageDone(rec)) && (
            <button className="btn btn-ghost btn-sm" onClick={() => prepare.mutate(!!rec)} disabled={prepare.isPending} title={rec ? 'Search LinkedIn for an HR contact at this company' : 'Find the HR contact and draft the message'}>
              {prepare.isPending ? <Loader2 size={14} className="spin" /> : <Search size={14} />} {rec ? 'Find contact' : 'Prepare'}
            </button>
          )}
        </div>
      </div>
      {!rec ? (
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{applied ? 'Not prepared yet. Press Prepare to find the HR contact and draft a message.' : 'Available after the application is submitted.'}</div>
      ) : (
        <>
          {rec.contact ? (
            <>
              <div style={{ fontSize: '12px', marginBottom: '6px' }}>
                To: <a href={rec.contact.url} target="_blank" rel="noreferrer"><b>{rec.contact.name}</b></a>
                <span style={{ color: 'var(--text-muted)' }}> - {rec.contact.headline.slice(0, 90)} - via {rec.contact.source}</span>
              </div>
              <ConnectionRow jobId={jobId} rec={rec} />
            </>
          ) : (
            <div style={{ fontSize: '12px', color: 'var(--accent-yellow)', marginBottom: '6px' }}>No HR contact found for {rec.company}. Press Find contact to search LinkedIn by company.</div>
          )}
          {rec.candidates.length > 1 && !messageDone(rec) && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '6px' }}>
              Other contacts: {rec.candidates.filter((c) => c.url !== rec.contact?.url).slice(0, 3).map((c) => (
                <button key={c.url} className="btn btn-ghost btn-sm" style={{ padding: '0 6px' }} onClick={() => pick.mutate(c)}>{c.name}</button>
              ))}
            </div>
          )}
          <textarea className="form-input" rows={5} value={text} onChange={(e) => setText(e.target.value)} readOnly={messageDone(rec) || rec.status === 'sending'} style={{ fontSize: '12px', lineHeight: 1.4 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', fontSize: '11px', color: 'var(--text-muted)' }}>
            <span>{words} words</span>
            {rec.error && <span style={{ color: 'var(--accent-red)' }}>{rec.error}</span>}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
              {!messageDone(rec) && (
                <button className="btn btn-primary btn-sm" onClick={() => send.mutate()} disabled={send.isPending || rec.status === 'sending' || !rec.contact || !text.trim()} title="Deliver through the LinkedIn app now">
                  {send.isPending || rec.status === 'sending' ? <Loader2 size={14} className="spin" /> : <Send size={14} />} Send on LinkedIn
                </button>
              )}
              {!messageDone(rec) && rec.status !== 'skipped' && (
                <button className="btn btn-ghost btn-sm" onClick={() => skip.mutate()}>Skip</button>
              )}
              {messageDone(rec) && <span>Sent {rec.sentAt ? new Date(rec.sentAt).toLocaleString() : ''}</span>}
            </div>
          </div>
          {messageDone(rec) && <ReplyEmailPanel jobId={jobId} rec={rec} />}
        </>
      )}
    </div>
  );
};
