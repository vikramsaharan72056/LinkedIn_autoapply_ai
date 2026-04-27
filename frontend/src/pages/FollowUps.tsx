import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Mail,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Zap,
  RefreshCw,
  X,
  Eye,
} from 'lucide-react';
import { apiClient } from '../lib/api';
import toast from 'react-hot-toast';

interface FollowUp {
  id: string;
  applicationId: string;
  scheduledAt: string;
  sentAt?: string;
  message: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  hiringManagerName?: string;
  hiringManagerLinkedIn?: string;
  application: {
    id: string;
    job: { company: string; title: string; platform: string };
  };
}

interface FollowUpsResponse {
  data: FollowUp[];
  total: number;
  pages: number;
}

type FilterTab = 'ALL' | 'PENDING' | 'SENT' | 'FAILED';

function FollowUpStatusBadge({ status }: { status: FollowUp['status'] }) {
  const config: Record<FollowUp['status'], { label: string; className: string }> = {
    PENDING: { label: 'Pending', className: 'badge-pending' },
    SENT: { label: 'Sent', className: 'badge-offer' },
    FAILED: { label: 'Failed', className: 'badge-rejected' },
    SKIPPED: { label: 'Skipped', className: 'badge-viewed' },
  };
  const { label, className } = config[status] ?? { label: status, className: 'badge-pending' };
  return <span className={`badge ${className}`}>{label}</span>;
}

function MessageModal({ followUp, onClose }: { followUp: FollowUp; onClose: () => void }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '600px' }}>
        <div className="modal-header">
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Follow-up Message
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
              {followUp.application.job.company} — {followUp.application.job.title}
            </p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} style={{ padding: '6px' }}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          {followUp.hiringManagerName && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '16px',
                padding: '10px 14px',
                background: 'var(--bg-secondary)',
                borderRadius: '8px',
                border: '1px solid var(--border)',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Hiring Manager:</span>
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                {followUp.hiringManagerName}
              </span>
              {followUp.hiringManagerLinkedIn && (
                <a
                  href={followUp.hiringManagerLinkedIn}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-ghost btn-sm"
                  style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: '11px' }}
                >
                  LinkedIn
                </a>
              )}
            </div>
          )}
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border)',
              borderRadius: '10px',
              padding: '20px',
              fontSize: '14px',
              lineHeight: 1.8,
              color: 'var(--text-primary)',
              whiteSpace: 'pre-wrap',
              fontFamily: 'Inter, sans-serif',
            }}
          >
            {followUp.message}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export const FollowUpsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<FilterTab>('ALL');
  const [page, setPage] = useState(1);
  const [viewingMessage, setViewingMessage] = useState<FollowUp | null>(null);
  const queryClient = useQueryClient();

  const statusParam = activeTab === 'ALL' ? undefined : activeTab;

  const { data, isLoading, refetch } = useQuery<FollowUpsResponse>({
    queryKey: ['follow-ups', activeTab, page],
    queryFn: () =>
      apiClient.getFollowUps({
        ...(statusParam && { status: statusParam }),
        page,
        limit: 20,
      }),
  });

  const { data: pendingData } = useQuery({
    queryKey: ['follow-ups-pending'],
    queryFn: apiClient.getPendingFollowUps,
    staleTime: 30_000,
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiClient.updateFollowUpStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['follow-ups'] });
      queryClient.invalidateQueries({ queryKey: ['follow-ups-pending'] });
      toast.success('Follow-up status updated');
    },
    onError: () => toast.error('Failed to update status'),
  });

  const triggerMutation = useMutation({
    mutationFn: apiClient.triggerFollowUps,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['follow-ups'] });
      queryClient.invalidateQueries({ queryKey: ['follow-ups-pending'] });
      toast.success('Follow-up check triggered successfully');
    },
    onError: () => toast.error('Failed to trigger follow-ups'),
  });

  const followUps: FollowUp[] = Array.isArray(data)
    ? (data as unknown as FollowUp[])
    : (data as FollowUpsResponse | undefined)?.data ?? [];

  const totalCount = Array.isArray(data)
    ? (data as unknown as FollowUp[]).length
    : (data as FollowUpsResponse | undefined)?.total ?? 0;

  const pendingCount = Array.isArray(pendingData)
    ? (pendingData as FollowUp[]).length
    : 0;

  const sentCount = followUps.filter((f) => f.status === 'SENT').length;
  const failedCount = followUps.filter((f) => f.status === 'FAILED').length;

  const tabs: { key: FilterTab; label: string; icon: React.ElementType; color: string }[] = [
    { key: 'ALL', label: 'All', icon: Mail, color: 'var(--text-secondary)' },
    { key: 'PENDING', label: 'Pending', icon: Clock, color: 'var(--brand-light)' },
    { key: 'SENT', label: 'Sent', icon: CheckCircle2, color: 'var(--accent-green)' },
    { key: 'FAILED', label: 'Failed', icon: XCircle, color: 'var(--accent-red)' },
  ];

  return (
    <div className="page-wrapper animate-fadeIn">
      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">Follow-ups</h2>
          <p className="page-subtitle">Automated LinkedIn follow-up messages for your applications</p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button className="btn btn-secondary btn-sm" onClick={() => refetch()}>
            <RefreshCw size={14} />
            Refresh
          </button>
          <button
            className="btn btn-primary"
            onClick={() => triggerMutation.mutate()}
            disabled={triggerMutation.isPending}
          >
            <Zap size={16} />
            {triggerMutation.isPending ? 'Triggering…' : 'Trigger Follow-ups Now'}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="stats-grid stagger-children" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: '24px' }}>
        {[
          { label: 'Total Follow-ups', value: totalCount, icon: Mail, color: '#6366f1', bg: 'rgba(99,102,241,0.1)' },
          { label: 'Pending', value: pendingCount, icon: Clock, color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' },
          { label: 'Sent', value: sentCount, icon: CheckCircle2, color: '#10b981', bg: 'rgba(16,185,129,0.1)' },
          { label: 'Failed', value: failedCount, icon: AlertCircle, color: '#ef4444', bg: 'rgba(239,68,68,0.1)' },
        ].map((card) => (
          <div
            key={card.label}
            className="stat-card"
            style={{ '--stat-color': card.color, '--stat-bg': card.bg } as React.CSSProperties}
          >
            <div className="stat-icon">
              <card.icon size={20} color={card.color} />
            </div>
            <div className="stat-value">{isLoading ? <div className="skeleton" style={{ height: '36px', width: '50px' }} /> : card.value}</div>
            <div className="stat-label">{card.label}</div>
          </div>
        ))}
      </div>

      {/* Filter Tabs */}
      <div className="filter-bar" style={{ marginBottom: '16px' }}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            className={`filter-chip ${activeTab === tab.key ? 'active' : ''}`}
            onClick={() => { setActiveTab(tab.key); setPage(1); }}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <tab.icon size={13} color={activeTab === tab.key ? 'var(--brand-light)' : tab.color} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th>Role</th>
              <th>Hiring Manager</th>
              <th>Status</th>
              <th>Scheduled</th>
              <th>Sent At</th>
              <th>Message</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  {Array.from({ length: 8 }).map((_, j) => (
                    <td key={j}>
                      <div className="skeleton" style={{ height: '14px', width: '75%' }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : followUps.length > 0 ? (
              followUps.map((fu) => (
                <tr key={fu.id}>
                  <td className="td-company">{fu.application?.job?.company || '—'}</td>
                  <td style={{ color: 'var(--text-secondary)', maxWidth: '180px' }}>
                    {fu.application?.job?.title || '—'}
                  </td>
                  <td>
                    {fu.hiringManagerName ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 500 }}>
                          {fu.hiringManagerName}
                        </span>
                        {fu.hiringManagerLinkedIn && (
                          <a
                            href={fu.hiringManagerLinkedIn}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: '11px', color: 'var(--brand-light)', textDecoration: 'none' }}
                          >
                            LinkedIn
                          </a>
                        )}
                      </div>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>—</span>
                    )}
                  </td>
                  <td>
                    <FollowUpStatusBadge status={fu.status} />
                  </td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                    {new Date(fu.scheduledAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: '2-digit',
                    })}
                  </td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                    {fu.sentAt
                      ? new Date(fu.sentAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: '2-digit',
                        })
                      : '—'}
                  </td>
                  <td style={{ maxWidth: '200px' }}>
                    <span
                      style={{
                        fontSize: '12px',
                        color: 'var(--text-secondary)',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical' as React.CSSProperties['WebkitBoxOrient'],
                        overflow: 'hidden',
                      }}
                    >
                      {fu.message}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        title="View Message"
                        onClick={() => setViewingMessage(fu)}
                        style={{ padding: '5px 8px' }}
                      >
                        <Eye size={13} />
                      </button>
                      {fu.status === 'PENDING' && (
                        <>
                          <button
                            className="btn btn-secondary btn-sm"
                            disabled={updateStatus.isPending}
                            onClick={() => updateStatus.mutate({ id: fu.id, status: 'SENT' })}
                          >
                            Mark Sent
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            disabled={updateStatus.isPending}
                            onClick={() => updateStatus.mutate({ id: fu.id, status: 'SKIPPED' })}
                          >
                            Skip
                          </button>
                        </>
                      )}
                      {fu.status === 'FAILED' && (
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={updateStatus.isPending}
                          onClick={() => updateStatus.mutate({ id: fu.id, status: 'PENDING' })}
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={8}>
                  <div className="empty-state">
                    <div className="empty-state-icon">📬</div>
                    <h3>No follow-ups found</h3>
                    <p>
                      {activeTab === 'ALL'
                        ? 'Trigger a follow-up check to generate follow-up messages for your applications'
                        : `No ${activeTab.toLowerCase()} follow-ups at the moment`}
                    </p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Pagination */}
        {!Array.isArray(data) && (data as FollowUpsResponse | undefined)?.pages && (data as FollowUpsResponse).pages > 1 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              gap: '8px',
              padding: '16px',
              borderTop: '1px solid var(--border)',
            }}
          >
            <button
              className="btn btn-secondary btn-sm"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </button>
            <span style={{ padding: '6px 12px', color: 'var(--text-muted)', fontSize: '13px' }}>
              Page {page} of {(data as FollowUpsResponse).pages}
            </span>
            <button
              className="btn btn-secondary btn-sm"
              disabled={page === (data as FollowUpsResponse).pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* Message Modal */}
      {viewingMessage && (
        <MessageModal followUp={viewingMessage} onClose={() => setViewingMessage(null)} />
      )}
    </div>
  );
};
