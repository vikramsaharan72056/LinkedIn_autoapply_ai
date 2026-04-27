import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  TrendingUp,
  Target,
  Clock,
  Calendar,
  Award,
  BarChart2,
} from 'lucide-react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import { apiClient } from '../lib/api';

interface AnalyticsData {
  weeklyApplications: { week: string; count: number }[];
  topCompanies: { company: string; count: number }[];
  successRate: number;
  avgResponseTime: number;
  platformSuccess: { platform: string; applications: number; responses: number }[];
}

const CustomTooltipStyle = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: '8px',
  fontSize: '12px',
  color: 'var(--text-primary)',
};

export const AnalyticsPage: React.FC = () => {
  const { data: analytics, isLoading: analyticsLoading } = useQuery<AnalyticsData>({
    queryKey: ['analytics'],
    queryFn: apiClient.getAnalytics,
    staleTime: 60_000,
  });

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['stats'],
    queryFn: apiClient.getStats,
    staleTime: 60_000,
  });

  const isLoading = analyticsLoading || statsLoading;

  const summaryCards = [
    {
      label: 'Success Rate',
      value: isLoading ? null : `${analytics?.successRate ?? 0}%`,
      icon: Target,
      color: '#10b981',
      bg: 'rgba(16,185,129,0.1)',
      sub: 'Applications with positive outcomes',
    },
    {
      label: 'Avg Response Time',
      value: isLoading ? null : `${analytics?.avgResponseTime ?? 0}d`,
      icon: Clock,
      color: '#f59e0b',
      bg: 'rgba(245,158,11,0.1)',
      sub: 'Average days to first response',
    },
    {
      label: 'This Month',
      value: isLoading ? null : stats?.last30Days ?? 0,
      icon: Calendar,
      color: '#6366f1',
      bg: 'rgba(99,102,241,0.1)',
      sub: 'Applications in last 30 days',
    },
    {
      label: 'Offers Received',
      value: isLoading ? null : stats?.byStatus?.['offer'] ?? 0,
      icon: Award,
      color: '#22c55e',
      bg: 'rgba(34,197,94,0.1)',
      sub: 'Total job offers',
    },
  ];

  return (
    <div className="page-wrapper gradient-bg animate-fadeIn">
      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">Analytics</h2>
          <p className="page-subtitle">Insights into your job application performance</p>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="stats-grid stagger-children">
        {summaryCards.map((card) => (
          <div
            key={card.label}
            className="stat-card"
            style={{ '--stat-color': card.color, '--stat-bg': card.bg } as React.CSSProperties}
          >
            <div className="stat-icon">
              <card.icon size={20} color={card.color} />
            </div>
            <div className="stat-value">
              {isLoading ? (
                <div className="skeleton" style={{ height: '36px', width: '70px' }} />
              ) : (
                card.value
              )}
            </div>
            <div className="stat-label">{card.label}</div>
            <div className="stat-change positive">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Weekly Applications Chart */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
          <TrendingUp size={18} color="var(--brand-light)" />
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Weekly Applications
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Applications submitted per week over the last 8 weeks
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="skeleton" style={{ height: '220px', borderRadius: '8px' }} />
        ) : analytics?.weeklyApplications?.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={analytics.weeklyApplications} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis
                dataKey="week"
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip contentStyle={CustomTooltipStyle} />
              <Line
                type="monotone"
                dataKey="count"
                name="Applications"
                stroke="var(--brand)"
                strokeWidth={2.5}
                dot={{ fill: 'var(--brand)', r: 4, strokeWidth: 0 }}
                activeDot={{ r: 6, fill: 'var(--brand-light)' }}
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="empty-state" style={{ padding: '40px 20px' }}>
            <div className="empty-state-icon">📈</div>
            <h3>No weekly data yet</h3>
            <p>Start applying to jobs to see your weekly activity</p>
          </div>
        )}
      </div>

      {/* Platform Success Chart */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
          <BarChart2 size={18} color="var(--brand-light)" />
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Platform Performance
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Applications sent vs. responses received per platform
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="skeleton" style={{ height: '220px', borderRadius: '8px' }} />
        ) : analytics?.platformSuccess?.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={analytics.platformSuccess} barSize={20} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis
                dataKey="platform"
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip contentStyle={CustomTooltipStyle} />
              <Legend
                wrapperStyle={{ fontSize: '12px', color: 'var(--text-secondary)', paddingTop: '12px' }}
              />
              <Bar dataKey="applications" name="Applications" fill="var(--brand)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="responses" name="Responses" fill="var(--accent-green)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="empty-state" style={{ padding: '40px 20px' }}>
            <div className="empty-state-icon">🏆</div>
            <h3>No platform data yet</h3>
            <p>Apply to jobs across different platforms to see performance comparisons</p>
          </div>
        )}
      </div>

      {/* Top Companies */}
      <div className="table-container">
        <div className="table-header">
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Top Companies Applied To
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Companies you have applied to most frequently
            </p>
          </div>
        </div>

        {isLoading ? (
          <div style={{ padding: '16px' }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: '40px', marginBottom: '8px', borderRadius: '6px' }} />
            ))}
          </div>
        ) : analytics?.topCompanies?.length ? (
          <div style={{ padding: '16px 24px 24px' }}>
            {analytics.topCompanies.slice(0, 10).map((item, index) => {
              const max = analytics.topCompanies[0]?.count || 1;
              const pct = Math.round((item.count / max) * 100);
              return (
                <div
                  key={item.company}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    marginBottom: index < 9 ? '12px' : 0,
                  }}
                >
                  <span
                    style={{
                      width: '20px',
                      fontSize: '12px',
                      color: 'var(--text-muted)',
                      fontFamily: 'JetBrains Mono',
                      textAlign: 'right',
                      flexShrink: 0,
                    }}
                  >
                    {index + 1}
                  </span>
                  <span
                    style={{
                      width: '160px',
                      fontSize: '13px',
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                      flexShrink: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.company}
                  </span>
                  <div
                    style={{
                      flex: 1,
                      height: '6px',
                      background: 'var(--bg-secondary)',
                      borderRadius: '3px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, var(--brand), var(--brand-light))',
                        borderRadius: '3px',
                        transition: 'width 0.6s ease',
                      }}
                    />
                  </div>
                  <span
                    style={{
                      width: '28px',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: 'var(--brand-light)',
                      fontFamily: 'JetBrains Mono',
                      textAlign: 'right',
                      flexShrink: 0,
                    }}
                  >
                    {item.count}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-state-icon">🏢</div>
            <h3>No company data yet</h3>
            <p>Apply to jobs to see your most-targeted companies</p>
          </div>
        )}
      </div>
    </div>
  );
};
