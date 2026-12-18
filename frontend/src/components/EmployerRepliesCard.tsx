import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CheckCircle2, ExternalLink, Mail, RefreshCw } from 'lucide-react';
import api from '../lib/api';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';

interface Reply {
  id: string;
  kind: string;
  subject: string;
  snippet: string;
  fromName: string;
  fromAddress: string;
  company: string | null;
  title: string | null;
  actionUrl: string | null;
  why: string;
  statusChange: string | null;
  needsOwner: boolean;
  handledAt: string | null;
  receivedAt: string;
  application: { id: string; status: string; company: string; title: string; platform: string } | null;
}
interface Conversation {
  key: string;
  stage: string;
  needsOwner: boolean;
  closedBy: { id: string; receivedAt: string; subject: string } | null;
  headline: Reply;
  application: Reply['application'];
  items: Reply[];
}
interface Status {
  enabled: boolean;
  configured: boolean;
  checking: boolean;
  lastCheckAt?: string;
  lastResult?: string;
  needsOwner: number;
  responses: number;
  byKind: Record<string, number>;
}

const KIND: Record<string, { label: string; color: string }> = {
  offer: { label: 'Offer', color: 'var(--accent-green)' },
  interview: { label: 'Interview / call', color: 'var(--accent-green)' },
  assessment: { label: 'Assessment', color: 'var(--accent-blue, #4f8cff)' },
  assessment_done: { label: 'Test submitted · waiting', color: 'var(--accent-green)' },
  recruiter_reply: { label: 'Recruiter wrote', color: 'var(--accent-blue, #4f8cff)' },
  update: { label: 'Update', color: 'var(--accent-yellow)' },
  viewed: { label: 'Viewed', color: 'var(--text-secondary)' },
  rejected: { label: 'Rejected', color: 'var(--accent-red)' },
  acknowledged: { label: 'Received', color: 'var(--text-muted)' },
  sent: { label: 'Sent', color: 'var(--text-muted)' },
};

const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3600000;
  return h < 1 ? 'just now' : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} d ago`;
};

/**
 * Employers' answers read from the mailbox (backend/src/modules/responses): what needs the owner first
 * (assessments, interview requests, recruiter replies), then views and rejections. Statuses update on their own.
 */
export const EmployerRepliesCard: React.FC<{ platform?: string; prefix: string }> = ({ platform, prefix }) => {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'owner' | 'all'>('owner');
  const status = useQuery<Status>({ queryKey: ['responses-status'], queryFn: () => api.get('/responses/status').then((r) => r.data), refetchInterval: 60_000, retry: false });
  const list = useQuery<Conversation[]>({ queryKey: ['responses'], queryFn: () => api.get('/responses/conversations?limit=500').then((r) => r.data), refetchInterval: 60_000, retry: false });
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['responses'] });
    qc.invalidateQueries({ queryKey: ['responses-status'] });
    qc.invalidateQueries({ queryKey: ['applications'] });
  };
  const check = useMutation({
    mutationFn: () => api.post('/responses/check').then((r) => r.data),
    onSuccess: (r: any) => {
      toast.success(r.recorded ? `${r.recorded} new email(s) recorded${r.needsOwner ? `, ${r.needsOwner} need you` : ''}` : 'No new responses');
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const handled = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) => api.post(`/responses/${id}/handled?handled=${done ? 1 : 0}&thread=1`).then((r) => r.data),
    onSuccess: refresh,
    onError: (e) => toast.error(errMsg(e)),
  });

  // Matched conversations follow the board's platform; unmatched ones (recruiters, agencies) show on every board.
  const convs = (list.data || []).filter((c) => !platform || !c.application || c.application.platform === platform);
  const shown = tab === 'owner' ? convs.filter((c) => c.needsOwner) : convs;
  const s = status.data;

  return (
    <div className="card" style={{ marginBottom: '16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <Mail size={16} />
        <b>Employer replies</b>
        {s && (
          <span style={{ color: s.needsOwner ? 'var(--accent-yellow)' : 'var(--text-muted)', fontSize: '12px' }}>
            {s.needsOwner ? `${s.needsOwner} need you · ` : ''}
            {s.byKind.rejected || 0} rejected · {s.byKind.viewed || 0} viewed · {(s.byKind.assessment || 0) + (s.byKind.interview || 0)} tests/interviews
            {s.lastCheckAt ? ` · mailbox read ${ago(s.lastCheckAt)}` : ''}
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
          <button className={`btn btn-sm ${tab === 'owner' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('owner')}>
            Needs you
          </button>
          <button className={`btn btn-sm ${tab === 'all' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('all')}>
            All replies
          </button>
          <button className="btn btn-secondary btn-sm" disabled={check.isPending || s?.checking} onClick={() => check.mutate()}>
            <RefreshCw size={13} /> {check.isPending || s?.checking ? 'Reading...' : 'Check mailbox now'}
          </button>
        </div>
      </div>
      {s && !s.configured && <p style={{ color: 'var(--accent-red)', fontSize: '12px', marginTop: '8px' }}>Mailbox not set: add EMAIL_USER and EMAIL_APP_PASSWORD to backend/.env.</p>}
      {list.isError && <p style={{ color: 'var(--accent-red)', fontSize: '12px', marginTop: '8px' }}>Could not load replies: {errMsg(list.error)}</p>}
      <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {list.isSuccess && !shown.length && (
          <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>{tab === 'owner' ? 'Nothing waits for you.' : 'No employer replies yet.'}</p>
        )}
        {shown.slice(0, tab === 'owner' ? 50 : 150).map((c) => {
          const r = c.headline;
          const k = KIND[c.stage] || { label: c.stage, color: 'var(--text-muted)' };
          // The employer, else the client named in "X via Ropes", else whoever wrote.
          const via = c.items.map((i) => (i.fromName || '').match(/^(.+?)\s+via\s+/i)?.[1]).find(Boolean);
          const who = c.application?.company || c.items.find((i) => i.company)?.company || via || r.fromName || r.fromAddress;
          const expanded = !!openKeys[c.key];
          const older = c.items.filter((i) => i.id !== r.id);
          const action = c.needsOwner ? r.actionUrl || c.items.find((i) => i.needsOwner && i.actionUrl)?.actionUrl : null;
          const done = !c.needsOwner && c.items.some((i) => i.handledAt);
          return (
            <div key={c.key} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '8px 10px', fontSize: '13px', opacity: c.needsOwner ? 1 : 0.75 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ color: k.color, fontWeight: 600, fontSize: '12px' }}>{k.label}</span>
                <b>{who}</b>
                {c.application ? (
                  <Link to={`${prefix}/applications/${c.application.id}`} style={{ fontSize: '12px' }}>
                    {c.application.title}
                  </Link>
                ) : (
                  <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>{c.items.find((i) => i.title)?.title || 'not matched to an application'}</span>
                )}
                {c.application && <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>status {c.application.status.replace(/_/g, ' ')}</span>}
                {c.closedBy && (
                  <span style={{ color: 'var(--accent-red)', fontSize: '12px' }}>closed by a rejection {ago(c.closedBy.receivedAt)}{older.some((i) => i.receivedAt > c.closedBy!.receivedAt) ? ' (later reminders ignored)' : ''}</span>
                )}
                <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: '12px' }}>
                  {c.items.length > 1 ? `${c.items.length} emails · ` : ''}
                  {ago(c.items[0].receivedAt)}
                </span>
              </div>
              <div style={{ color: 'var(--text-secondary)', marginTop: '4px' }}>
                <i>{r.subject}</i>
                {r.snippet && r.snippet !== r.subject ? ` · ${r.snippet}` : ''}
              </div>
              <div style={{ display: 'flex', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
                {action && (
                  <a className="btn btn-secondary btn-sm" href={action} target="_blank" rel="noreferrer">
                    <ExternalLink size={13} /> Open
                  </a>
                )}
                {c.needsOwner && (
                  <button className="btn btn-primary btn-sm" disabled={handled.isPending} onClick={() => handled.mutate({ id: r.id, done: true })}>
                    <CheckCircle2 size={13} /> Done
                  </button>
                )}
                {done && (
                  <button className="btn btn-ghost btn-sm" disabled={handled.isPending} onClick={() => handled.mutate({ id: r.id, done: false })}>
                    Not done yet
                  </button>
                )}
                {older.length > 0 && (
                  <button className="btn btn-ghost btn-sm" onClick={() => setOpenKeys((o) => ({ ...o, [c.key]: !expanded }))}>
                    {expanded ? 'Hide earlier emails' : `Earlier emails (${older.length})`}
                  </button>
                )}
              </div>
              {expanded && (
                <div style={{ marginTop: '6px', borderLeft: '2px solid var(--border)', paddingLeft: '10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {older.map((i) => {
                    const ik = KIND[i.kind] || { label: i.kind, color: 'var(--text-muted)' };
                    return (
                      <div key={i.id} style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                        <span style={{ color: ik.color, fontWeight: 600 }}>{ik.label}</span> · {i.fromName || i.fromAddress} · <i>{i.subject}</i>
                        <span style={{ color: 'var(--text-muted)' }}> · {ago(i.receivedAt)}</span>
                        {i.actionUrl && (
                          <a href={i.actionUrl} target="_blank" rel="noreferrer" style={{ marginLeft: '6px' }}>
                            open
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
