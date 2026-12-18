import React, { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  BriefcaseBusiness,
  TrendingUp,
  CheckCircle2,
  Zap,
  ArrowRight,
  Star,
  BarChart2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { apiClient, SOCKET_URL, socketOptions } from '../lib/api';
import { Link } from 'react-router-dom';

const STATUS_COLORS: Record<string, string> = {
  applied: '#3b82f6',
  viewed: '#a855f7',
  shortlisted: '#f59e0b',
  interview_scheduled: '#10b981',
  interview_done: '#06b6d4',
  offer: '#22c55e',
  rejected: '#ef4444',
  pending_review: '#6366f1',
  assessed: '#6366f1',
  awaiting_confirmation: '#f59e0b',
  failed: '#ef4444',
  skipped: '#475569',
};

const PLATFORM_ICONS: Record<string, string> = {
  linkedin: '🔗',
  naukri: '📋',
  instahire: '⚡',
  wellfound: '🚀',
  indeed: '🔍',
  glassdoor: '🚪',
  cutshort: '✂️',
  internshala: '🎓',
  yc_jobs: '🦄',
  other: '💼',
};

function StatusBadge({ status }: { status: string }) {
  const labels: Record<string, string> = {
    applied: 'Applied',
    viewed: 'Viewed',
    shortlisted: 'Shortlisted',
    interview_scheduled: 'Interview',
    offer: 'Offer 🎉',
    rejected: 'Rejected',
    pending_review: 'Pending',
    assessed: 'Assessed',
    applying: 'Applying',
    awaiting_confirmation: 'Confirm',
    failed: 'Failed',
    skipped: 'Skipped',
  };
  return (
    <span className={`badge badge-${status.replace('_scheduled', '').replace('_review', '').replace('_done', '')}`}>
      {labels[status] || status}
    </span>
  );
}

export const Dashboard: React.FC = () => {
  const queryClient = useQueryClient();

  // Socket.io real-time updates
  useEffect(() => {
    const socket = io(SOCKET_URL, socketOptions({ reconnectionAttempts: 5, reconnectionDelay: 2000 }));

    const invalidateDashboard = () => {
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      queryClient.invalidateQueries({ queryKey: ['recent-applications'] });
    };

    socket.on('application:update', invalidateDashboard);
    socket.on('job:processed', invalidateDashboard);




    return () => {
      socket.off('application:update', invalidateDashboard);
      socket.off('job:processed', invalidateDashboard);
      socket.disconnect();
    };
  }, [queryClient]);

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['stats'],
    queryFn: apiClient.getStats,
    refetchInterval: 30000,
  });

  const { data: recent, isLoading: recentLoading } = useQuery({
    queryKey: ['recent-applications'],
    queryFn: () => apiClient.getRecentApplications(8),
    refetchInterval: 30000,
  });

  const statCards = [
    {
      label: 'Total Applied',
      value: stats?.total ?? 0,
      icon: BriefcaseBusiness,
      color: '#6366f1',
      bg: 'rgba(99,102,241,0.1)',
      change: `+${stats?.last30Days ?? 0} this month`,
      changeType: 'positive' as const,
    },
    {
      label: 'Response Rate',
      value: `${stats?.responseRate ?? 0}%`,
      icon: TrendingUp,
      color: '#10b981',
      bg: 'rgba(16,185,129,0.1)',
      change: 'Industry avg: 8%',
      changeType: 'positive' as const,
    },
    {
      label: 'Interviews',
      value: stats?.byStatus?.['interview_scheduled'] ?? 0,
      icon: Star,
      color: '#f59e0b',
      bg: 'rgba(245,158,11,0.1)',
      change: 'Active stage',
      changeType: 'positive' as const,
    },
    {
      label: 'Offers',
      value: stats?.byStatus?.['offer'] ?? 0,
      icon: CheckCircle2,
      color: '#22c55e',
      bg: 'rgba(34,197,94,0.1)',
      change: '🎉 Congratulations!',
      changeType: 'positive' as const,
    },
  ];

  // Prepare chart data
  const statusChartData = stats
    ? Object.entries(stats.byStatus)
      .filter(([, v]) => v > 0)
      .map(([k, v]) => ({ name: k.replace(/_/g, ' '), value: v, fill: STATUS_COLORS[k] || '#6366f1' }))
    : [];

  const platformChartData = stats
    ? Object.entries(stats.byPlatform)
      .filter(([, v]) => v > 0)
      .map(([k, v]) => ({ name: k, value: v }))
    : [];

  return (
    <div className="page-wrapper gradient-bg animate-fadeIn">
      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">Dashboard</h2>
          <p className="page-subtitle">Your job application command center</p>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <Link to="/apply" className="btn btn-primary btn-lg">
            <Zap size={16} />
            LinkedIn Easy Apply
          </Link>
        </div>
      </div>

      {/* Stats */}
      <div className="stats-grid stagger-children">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="stat-card"
            style={{ '--stat-color': card.color, '--stat-bg': card.bg } as any}
          >
            <div className="stat-icon">
              <card.icon size={20} color={card.color} />
            </div>
            <div className="stat-value">
              {statsLoading ? <div className="skeleton" style={{ height: '36px', width: '60px' }} /> : card.value}
            </div>
            <div className="stat-label">{card.label}</div>
            <div className={`stat-change ${card.changeType}`}>{card.change}</div>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
        {/* Status Distribution */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
            <BarChart2 size={18} color="var(--brand-light)" />
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Status Distribution
            </h3>
          </div>
          {statusChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie
                  data={statusChartData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={80}
                  dataKey="value"
                  paddingAngle={3}
                >
                  {statusChartData.map((entry, i) => (
                    <Cell key={i} fill={entry.fill} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="empty-state" style={{ padding: '40px 20px' }}>
              <p>No applications yet</p>
            </div>
          )}
        </div>

        {/* Platform Breakdown */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
            <TrendingUp size={18} color="var(--brand-light)" />
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
              By Platform
            </h3>
          </div>
          {platformChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={platformChartData} barSize={24}>
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="value" fill="var(--brand)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="empty-state" style={{ padding: '40px 20px' }}>
              <p>No data yet</p>
            </div>
          )}
        </div>
      </div>

      {/* Recent Applications */}
      <div className="table-container">
        <div className="table-header">
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>Recent Applications</h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Your latest job applications
            </p>
          </div>
          <Link to="/applications" className="btn btn-ghost btn-sm">
            View All <ArrowRight size={14} />
          </Link>
        </div>
        <table>
          <thead>
            <tr>
              <th>Company</th>
              <th>Role</th>
              <th>Platform</th>
              <th>Salary</th>
              <th>Status</th>
              <th>Applied</th>
            </tr>
          </thead>
          <tbody>
            {recentLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  {Array.from({ length: 6 }).map((_, j) => (
                    <td key={j}>
                      <div className="skeleton" style={{ height: '14px', width: '80%' }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : recent?.length ? (
              recent.map((app) => (
                <tr key={app.id} onClick={() => (window.location.href = `/applications/${app.id}`)}>
                  <td className="td-company">{app.job?.company || '—'}</td>
                  <td className="td-role">{app.job?.title || '—'}</td>
                  <td>
                    <span className={`platform-badge platform-${app.job?.platform}`}>
                      {PLATFORM_ICONS[app.job?.platform] || '💼'} {app.job?.platform}
                    </span>
                  </td>
                  <td style={{ fontFamily: 'JetBrains Mono', fontSize: '12px', color: 'var(--accent-green)' }}>
                    {app.job?.salaryParsedLpa ? `₹${app.job.salaryParsedLpa} LPA` : app.job?.salaryRaw || '—'}
                  </td>
                  <td>
                    <StatusBadge status={app.status} />
                  </td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                    {new Date(app.appliedAt || app.createdAt || app.updatedAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6}>
                  <div className="empty-state">
                    <div className="empty-state-icon">⚡</div>
                    <h3>No applications yet</h3>
                    <p>Open "Apply Now", scan your LinkedIn Jobs tab and let Claude assess the matches</p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
