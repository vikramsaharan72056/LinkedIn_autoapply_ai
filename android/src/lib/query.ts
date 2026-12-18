import { QueryClient } from '@tanstack/react-query';

/** Same defaults as the board: one retry, 30 s stale time. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
});

/** Query keys shared with the board so socket-driven invalidation lines up. */
export const keys = {
  jobs: ['li-jobs'] as const,
  appForJob: (jobId: string) => ['app-for-job', jobId] as const,
  applyState: ['apply-state'] as const,
  autopilot: ['autopilot'] as const,
  drain: ['drain-status'] as const,
  session: ['session-status'] as const,
  alerts: ['alerts-status'] as const,
  postToday: ['post-today'] as const,
  commands: ['commands'] as const,
  outreach: ['outreach'] as const,
  outreachAll: ['outreach', 'all'] as const,
  outreachJob: (jobId: string) => ['outreach', jobId] as const,
  browser: ['browser-status'] as const,
  emailStatus: ['email-status'] as const,
  emailAlerts: ['email-alerts'] as const,
  hiring: ['hiring-status'] as const,
  notifications: ['notifications-status'] as const,
  savedJobs: ['saved-jobs-status'] as const,
  feed: ['feed-status'] as const,
  feedLeads: ['feed-leads'] as const,
  stats: ['stats'] as const,
  recent: ['recent-applications'] as const,
  applications: ['applications'] as const,
  application: (id: string) => ['application', id] as const,
  analytics: ['analytics'] as const,
  followUps: ['follow-ups'] as const,
  followUpsPending: ['follow-ups-pending'] as const,
  resume: ['resume'] as const,
  settings: ['settings'] as const,
  answerBank: ['answer-bank'] as const,
  masterResume: ['master-resume'] as const,
};
