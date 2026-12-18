/** The board's CSS tokens (frontend/src/index.css :root) as a native theme. */
export const colors = {
  bgPrimary: '#0a0e1a',
  bgSecondary: '#0f1629',
  bgCard: '#131929',
  bgCardHover: '#1a2238',
  border: 'rgba(255, 255, 255, 0.06)',
  borderActive: 'rgba(99, 102, 241, 0.4)',
  brand: '#6366f1',
  brandLight: '#818cf8',
  brandDark: '#4f46e5',
  brandGlow: 'rgba(99, 102, 241, 0.15)',
  green: '#10b981',
  greenLight: '#34d399',
  red: '#ef4444',
  yellow: '#f59e0b',
  blue: '#3b82f6',
  purple: '#a855f7',
  pink: '#ec4899',
  textPrimary: '#f1f5f9',
  textSecondary: '#94a3b8',
  textMuted: '#475569',
  statusApplied: '#3b82f6',
  statusViewed: '#a855f7',
  statusShortlisted: '#f59e0b',
  statusInterview: '#10b981',
  statusOffer: '#22c55e',
  statusRejected: '#ef4444',
  statusPending: '#6366f1',
} as const;

export const radius = { sm: 6, md: 10, lg: 14 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const font = { xs: 11, sm: 12, md: 13, lg: 15, xl: 18, xxl: 22 } as const;

/** Badge variants used across the board (.badge-*). */
export const badgeColors: Record<string, { bg: string; fg: string }> = {
  applied: { bg: 'rgba(59, 130, 246, 0.15)', fg: colors.statusApplied },
  viewed: { bg: 'rgba(168, 85, 247, 0.15)', fg: colors.statusViewed },
  shortlisted: { bg: 'rgba(245, 158, 11, 0.15)', fg: colors.statusShortlisted },
  interview: { bg: 'rgba(16, 185, 129, 0.15)', fg: colors.statusInterview },
  offer: { bg: 'rgba(34, 197, 94, 0.15)', fg: colors.statusOffer },
  rejected: { bg: 'rgba(239, 68, 68, 0.15)', fg: colors.statusRejected },
  pending: { bg: 'rgba(99, 102, 241, 0.15)', fg: colors.brandLight },
  muted: { bg: 'rgba(148, 163, 184, 0.12)', fg: colors.textSecondary },
};

export const verdictColor = (v?: string) => (v === 'apply' ? colors.green : v === 'maybe' ? colors.yellow : v === 'skip' ? colors.red : colors.textMuted);
export const scoreColor = (s?: number | null) => (s === undefined || s === null ? colors.textMuted : s >= 75 ? colors.green : s >= 50 ? colors.yellow : colors.red);
export const statusBadge = (status?: string): string => {
  const s = (status || '').toLowerCase();
  if (['applied', 'assessed', 'applying', 'awaiting_confirmation'].includes(s)) return 'applied';
  if (['viewed', 'skipped', 'withdrawn'].includes(s)) return 'viewed';
  if (['shortlisted', 'pending_review'].includes(s)) return 'shortlisted';
  if (['interview_scheduled', 'interview_done'].includes(s)) return 'interview';
  if (s === 'offer') return 'offer';
  if (['rejected', 'failed'].includes(s)) return 'rejected';
  return 'pending';
};
