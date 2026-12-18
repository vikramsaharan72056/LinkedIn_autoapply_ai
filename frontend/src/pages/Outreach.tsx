import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ExternalLink, Loader2, MessageSquare, RefreshCw, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, type OutreachRecord } from '../lib/api';
import { OutreachBlock } from '../components/OutreachBlock';
import { outreachStatusClass, requestError } from '../lib/outreach';

type Bucket = 'replies' | 'waiting' | 'no_contact' | 'sent' | 'other';

/** Which section a record belongs to. "waiting" = has a contact and a draft; only your Send moves it on. */
const bucketOf = (r: OutreachRecord): Bucket => {
  if (r.status === 'replied') return 'replies';
  if (r.status === 'sent' || r.status === 'emailed') return 'sent';
  if (r.status === 'skipped' || r.status === 'failed') return 'other';
  if (!r.contact) return 'no_contact';
  return 'waiting';
};

const SECTIONS: { key: Bucket; title: string; hint: string }[] = [
  { key: 'replies', title: 'Replies needing your action', hint: 'The contact answered on LinkedIn. When they asked for an email, the draft with your resume attached is below; it leaves only with your Send.' },
  { key: 'waiting', title: 'Waiting for your Send', hint: 'Contact found and message drafted. Nothing goes out until you press Send on LinkedIn.' },
  { key: 'no_contact', title: 'No HR contact yet', hint: 'Press Find contact to search LinkedIn for a recruiter at the company, or skip.' },
  { key: 'sent', title: 'Sent', hint: 'Delivered through the LinkedIn app (or followed up by email). Paste a reply there to start the next step.' },
  { key: 'other', title: 'Skipped or failed', hint: 'Failed ones can be retried with Send on LinkedIn.' },
];

/** One place for every HR message: replies needing action, drafts waiting for the owner's Send, missing contacts, sent, skipped. */
export const OutreachPage: React.FC = () => {
  const list = useQuery({ queryKey: ['outreach', 'all'], queryFn: apiClient.outreachList, refetchInterval: 15000 });
  const [open, setOpen] = useState<Record<Bucket, boolean>>({ replies: true, waiting: true, no_contact: true, sent: false, other: false });
  const grouped = useMemo(() => {
    const g: Record<Bucket, OutreachRecord[]> = { replies: [], waiting: [], no_contact: [], sent: [], other: [] };
    for (const r of list.data || []) g[bucketOf(r)].push(r);
    return g;
  }, [list.data]);
  const connPending = (list.data || []).filter((r) => r.connection?.status === 'pending').length;
  const connAccepted = (list.data || []).filter((r) => r.connection?.status === 'accepted').length;
  const checkAll = useMutation({
    mutationFn: () => apiClient.outreachCheckAllConnections(),
    onSuccess: (r) => { toast(r.accepted.length ? `Accepted: ${r.accepted.join(', ')}` : `Checked ${r.checked} pending request${r.checked === 1 ? '' : 's'}, none accepted yet`); list.refetch(); },
    onError: (e) => toast.error(requestError(e)),
  });
  const checkReplies = useMutation({
    mutationFn: () => apiClient.outreachCheckReplies(),
    onSuccess: (r) => { toast(r.replies.length ? `New replies: ${r.replies.map((x) => `${x.contact} (${x.company})`).join(', ')}` : `Read ${r.checked} conversation${r.checked === 1 ? '' : 's'}, no new reply${r.errors.length ? `; ${r.errors.length} could not be read` : ''}`); list.refetch(); },
    onError: (e) => toast.error(requestError(e)),
  });
  const sentCount = (list.data || []).filter((r) => r.status === 'sent' || r.status === 'replied' || r.status === 'emailed').length;

  return (
    <div className="animate-fadeIn">
      <div className="page-header">
        <div>
          <h2 className="page-title">HR messages</h2>
          <p className="page-subtitle">
            Every recruiter message the system drafted after an application, in one place. Edit the text if you like, then press Send on LinkedIn. It never sends on its own.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <span className="badge badge-interview" title="Contacts who replied and wait for your action">{grouped.replies.length} replies</span>
          <span className="badge badge-pending" title="Drafts waiting for your Send">{grouped.waiting.length} waiting</span>
          <span className="badge badge-shortlisted" title="Connection requests sent and not accepted yet">{connPending} pending</span>
          <span className="badge badge-interview" title="Connection requests accepted">{connAccepted} connected</span>
          <button className="btn btn-secondary" onClick={() => checkReplies.mutate()} disabled={checkReplies.isPending || !sentCount} title="Open each sent contact's conversation in the LinkedIn app and record their replies (sends nothing)">
            {checkReplies.isPending ? <Loader2 size={16} className="spin" /> : <MessageSquare size={16} />} Check replies
          </button>
          <button className="btn btn-secondary" onClick={() => checkAll.mutate()} disabled={checkAll.isPending || !connPending} title="Visit every pending contact's profile and record who accepted (sends nothing)">
            {checkAll.isPending ? <Loader2 size={16} className="spin" /> : <UserPlus size={16} />} Check pending requests
          </button>
          <button className="btn btn-secondary" onClick={() => list.refetch()} disabled={list.isFetching}>
            {list.isFetching ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />} Refresh
          </button>
          <Link to="/apply" className="btn btn-ghost">Back to Apply</Link>
        </div>
      </div>

      {list.isLoading && <div className="card">Loading...</div>}
      {list.isError && <div className="card" style={{ color: 'var(--accent-red)' }}>Could not load HR messages. Is the backend running?</div>}
      {list.data && list.data.length === 0 && (
        <div className="card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
          <MessageSquare size={32} style={{ marginBottom: '8px' }} />
          <p>No HR messages yet. One is drafted automatically after each successful application; you can also press Prepare in a job's panel on the Apply page.</p>
        </div>
      )}

      {SECTIONS.map((s) => {
        const items = grouped[s.key];
        if (!items.length) return null;
        return (
          <div key={s.key} style={{ marginBottom: '18px' }}>
            <button className="btn btn-ghost" style={{ width: '100%', justifyContent: 'flex-start', gap: '10px', padding: '8px 4px' }} onClick={() => setOpen((o) => ({ ...o, [s.key]: !o[s.key] }))}>
              <span style={{ fontSize: '14px', fontWeight: 700 }}>{s.title}</span>
              <span className={`badge ${s.key === 'waiting' ? 'badge-pending' : s.key === 'sent' ? 'badge-applied' : 'badge-viewed'}`}>{items.length}</span>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: 'auto' }}>{open[s.key] ? 'Hide' : 'Show'}</span>
            </button>
            {open[s.key] && (
              <div style={{ display: 'grid', gap: '12px' }}>
                {items.map((r) => (
                  <div key={r.jobId} className="card" style={{ padding: '14px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700 }}>{r.title}</div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{r.company}</div>
                      </div>
                      <span className={`badge ${outreachStatusClass(r.status)}`}>{r.status.replace(/_/g, ' ')}</span>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center', fontSize: '11px', color: 'var(--text-muted)' }}>
                        <span title="Last updated">{new Date(r.updatedAt).toLocaleString()}</span>
                        {r.linkedinJobId && (
                          <a href={`https://www.linkedin.com/jobs/view/${r.linkedinJobId}/`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" title="Open the job on LinkedIn">
                            <ExternalLink size={13} /> Job
                          </a>
                        )}
                        <Link to="/apply" className="btn btn-ghost btn-sm" title="Open the Apply page">Apply page</Link>
                      </div>
                    </div>
                    <OutreachBlock jobId={r.jobId} applied record={r} compact />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
