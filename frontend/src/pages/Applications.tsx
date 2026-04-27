import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, Filter, ExternalLink, RefreshCw } from 'lucide-react';
import { apiClient } from '../lib/api';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'applied', label: 'Applied' },
  { value: 'viewed', label: 'Viewed' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'interview_scheduled', label: 'Interview' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
];

const PLATFORM_OPTIONS = [
  { value: '', label: 'All Platforms' },
  { value: 'linkedin', label: '🔗 LinkedIn' },
  { value: 'naukri', label: '📋 Naukri' },
  { value: 'wellfound', label: '🚀 Wellfound' },
  { value: 'indeed', label: '🔍 Indeed' },
  { value: 'glassdoor', label: '🚪 Glassdoor' },
  { value: 'cutshort', label: '✂️ Cutshort' },
  { value: 'yc_jobs', label: '🦄 YC Jobs' },
  { value: 'other', label: '💼 Other' },
];

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    applied: 'badge-applied',
    viewed: 'badge-viewed',
    shortlisted: 'badge-shortlisted',
    interview_scheduled: 'badge-interview',
    offer: 'badge-offer',
    rejected: 'badge-rejected',
    pending_review: 'badge-pending',
  };
  const labels: Record<string, string> = {
    applied: 'Applied',
    viewed: 'Viewed',
    shortlisted: 'Shortlisted',
    interview_scheduled: 'Interview',
    offer: 'Offer 🎉',
    rejected: 'Rejected',
    pending_review: 'Pending Review',
  };
  return <span className={`badge ${map[status] || 'badge-pending'}`}>{labels[status] || status}</span>;
}

export const ApplicationsPage: React.FC = () => {
  const [statusFilter, setStatusFilter] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['applications', statusFilter, platformFilter, page],
    queryFn: () =>
      apiClient.getApplications({
        ...(statusFilter && { status: statusFilter }),
        ...(platformFilter && { platform: platformFilter }),
        page,
        limit: 20,
      }),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiClient.updateApplicationStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Status updated');
    },
  });

  return (
    <div className="page-wrapper animate-fadeIn">
      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">Applications</h2>
          <p className="page-subtitle">
            {data?.total ?? 0} total applications tracked
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button className="btn btn-secondary btn-sm" onClick={() => refetch()}>
            <RefreshCw size={14} /> Refresh
          </button>
          <Link to="/apply" className="btn btn-primary">
            + Apply Now
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="filter-bar">
        <Filter size={14} color="var(--text-muted)" />
        <select
          className="form-select"
          style={{ width: 'auto' }}
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        <select
          className="form-select"
          style={{ width: 'auto' }}
          value={platformFilter}
          onChange={(e) => { setPlatformFilter(e.target.value); setPage(1); }}
        >
          {PLATFORM_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        {(statusFilter || platformFilter) && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => { setStatusFilter(''); setPlatformFilter(''); }}
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th>Role</th>
              <th>Platform</th>
              <th>Salary</th>
              <th>Remote</th>
              <th>Status</th>
              <th>Applied</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i}>
                  {Array.from({ length: 8 }).map((_, j) => (
                    <td key={j}><div className="skeleton" style={{ height: '14px', width: '75%' }} /></td>
                  ))}
                </tr>
              ))
            ) : data?.data?.length ? (
              data.data.map((app) => (
                <tr key={app.id}>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {app.job?.company || '—'}
                      </span>
                    </div>
                  </td>
                  <td style={{ maxWidth: '200px', color: 'var(--text-secondary)' }}>
                    {app.job?.title || '—'}
                  </td>
                  <td>
                    <span className={`platform-badge platform-${app.job?.platform}`}>
                      {app.job?.platform}
                    </span>
                  </td>
                  <td style={{ fontFamily: 'JetBrains Mono', fontSize: '12px', color: 'var(--accent-green)' }}>
                    {app.job?.salaryParsedLpa
                      ? `₹${app.job.salaryParsedLpa} LPA`
                      : app.job?.salaryRaw || '—'}
                  </td>
                  <td>
                    <span style={{ color: app.job?.isRemote ? 'var(--accent-green)' : 'var(--text-muted)', fontSize: '12px' }}>
                      {app.job?.isRemote ? '✅ Remote' : '🏢 On-site'}
                    </span>
                  </td>
                  <td><StatusBadge status={app.status} /></td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                    {new Date(app.appliedAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: '2-digit',
                    })}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <Link
                        to={`/applications/${app.id}`}
                        className="btn btn-secondary btn-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        View
                      </Link>
                      {app.job?.url && (
                        <a
                          href={app.job.url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-ghost btn-sm"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={8}>
                  <div className="empty-state">
                    <div className="empty-state-icon">📋</div>
                    <h3>No applications found</h3>
                    <p>Try clearing your filters or apply to some jobs first</p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Pagination */}
        {data && data.pages > 1 && (
          <div style={{
            display: 'flex',
            justifyContent: 'center',
            gap: '8px',
            padding: '16px',
            borderTop: '1px solid var(--border)',
          }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={page === 1}
              onClick={() => setPage(p => p - 1)}
            >
              Previous
            </button>
            <span style={{ padding: '6px 12px', color: 'var(--text-muted)', fontSize: '13px' }}>
              Page {page} of {data.pages}
            </span>
            <button
              className="btn btn-secondary btn-sm"
              disabled={page === data.pages}
              onClick={() => setPage(p => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
