import axios, { AxiosInstance } from 'axios';
import { connectionSync, loadConnection } from './storage';

// ---------------------------------------------------------------- types (one to one with frontend/src/lib/api.ts)

export interface DashboardStats {
  total: number;
  last30Days: number;
  responseRate: number;
  byStatus: Record<string, number>;
  byPlatform: Record<string, number>;
}

export interface ScreeningAnswer {
  question: string;
  answer: string;
  confidence?: number;
  source?: string;
  options?: string[];
}

export interface Job {
  id: string;
  url: string;
  linkedinJobId?: string;
  title: string;
  company: string;
  platform: string;
  source?: 'scan' | 'email' | 'url' | 'network' | 'notification';
  location?: string;
  salaryRaw?: string;
  salaryParsedLpa?: number;
  techStack?: string[];
  isRemote: boolean;
  isEasyApply: boolean;
  alreadyApplied: boolean;
  isClosed?: boolean;
  applicantsText?: string;
  postedText?: string;
  jdText?: string;
  preScore?: number;
  preScoreReasons?: string[];
  filterReason?: string;
  assessmentStatus: 'none' | 'pending' | 'done' | 'skipped';
  /** "Assess first": >0 puts the job at the top of the Claude Desktop queue. */
  assessPriority?: number;
  assessment?: any;
  assessmentScore?: number;
  assessmentVerdict?: string;
  assessedBy?: string;
  assessedAt?: string;
  updatedAt: string;
}

export type FeedLeadStatus = 'new' | 'imported' | 'contacted' | 'dismissed';
/** A hiring post picked from the LinkedIn home feed (backend LinkedInFeedService). */
export interface FeedLead {
  id: string;
  urn?: string;
  promoted?: boolean;
  author: { name: string; url: string; headline: string; kind: 'person' | 'company' | 'unknown' };
  text: string;
  jobIds: string[];
  externalLinks: string[];
  emails: string[];
  hashtags: string[];
  hiringMatches: string[];
  roleMatches: string[];
  status: FeedLeadStatus;
  seenAt: string;
  lastSeenAt: string;
  timesSeen: number;
  importedJobIds: string[];
  note?: string;
}

export interface Application {
  id: string;
  jobId: string;
  status: string;
  coverLetter: string;
  resumePath?: string;
  resumeJson?: any;
  resumePdf?: string | null;
  /** Set when the owner verified the tailored resume; required before any submission. */
  resumeVerifiedAt?: string | null;
  screeningQA?: ScreeningAnswer[];
  screenshotPath?: string;
  submissionConfirmed?: boolean;
  notes?: string;
  appliedAt?: string;
  createdAt?: string;
  updatedAt: string;
  job: Job;
}

export interface BrowserStatus {
  connected: boolean;
  cdpUrl: string;
  kind?: 'linkedin-app' | 'chrome' | 'edge' | 'unknown';
  product?: string;
  linkedinTabUrl?: string;
  linkedinTabTitle?: string;
  loggedIn?: boolean;
  tabs?: { url: string; title: string }[];
  error?: string;
}

export interface ScanResult {
  scanned: number;
  saved: number;
  jobs: Job[];
  warnings: string[];
}

export interface PendingQuestion {
  id: string;
  applicationId: string;
  company: string;
  title: string;
  question: string;
  type: string;
  options?: string[];
  suggested?: string;
  required?: boolean;
  context?: string;
  askedAt: string;
}

export interface ApplyState {
  running: boolean;
  applicationId?: string;
  stage?: string;
  awaitingConfirmation?: boolean;
  pendingQuestion?: PendingQuestion | null;
  screenshotUrl?: string;
  answers?: ScreeningAnswer[];
  stepTitle?: string;
}

export interface ApplyResult {
  success: boolean;
  applicationId: string;
  status: string;
  confirmed: boolean;
  steps: number;
  answers: ScreeningAnswer[];
  error?: string;
  screenshotUrl?: string;
}

export interface EmailAlertStatus {
  enabled: boolean;
  configured: boolean;
  user?: string;
  host?: string;
  folder: string;
  pollMinutes: number;
  lastCheckAt?: string;
  lastResult?: string;
  checking: boolean;
  processing: boolean;
  nextCheckInSec?: number;
}

export interface JobAlert {
  id: string;
  subject?: string;
  sender?: string;
  receivedAt?: string;
  seeAllUrl?: string;
  jobIds: string[];
  jobsFound: number;
  status: 'new' | 'pending_browser' | 'processed' | 'failed';
  error?: string;
  processedAt?: string;
}

export interface OutreachContact {
  name: string;
  headline: string;
  url: string;
  source: 'hiring-contacts' | 'people-search' | 'manual';
}
export type ConnectionStatus = 'not_sent' | 'pending' | 'accepted' | 'withdrawn' | 'failed' | 'unavailable' | 'following' | 'unknown';
export interface OutreachConnection {
  status: ConnectionStatus;
  requestedAt?: string;
  checkedAt?: string;
  acceptedAt?: string;
  followedAt?: string;
  withNote?: boolean;
  error?: string;
}
export interface OutreachRecord {
  jobId: string;
  linkedinJobId?: string;
  company: string;
  title: string;
  contact: OutreachContact | null;
  candidates: OutreachContact[];
  message: string;
  status: 'no_contact' | 'draft' | 'sending' | 'sent' | 'failed' | 'skipped' | 'replied' | 'emailed';
  kind?: 'message' | 'connect_note';
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  error?: string;
  connection?: OutreachConnection;
  /** The contact's LinkedIn reply, when recorded. */
  reply?: { text: string; at: string; source: 'manual' | 'scan'; emails: string[] };
  /** Email the reply asked for; sent only by the owner's Send. */
  email?: { to: string; subject: string; body: string; attachments: string[]; status: 'draft' | 'sending' | 'sent' | 'failed'; sentAt?: string; error?: string };
}

export interface CommandRecord {
  id: string;
  text: string;
  actionId: string;
  params: Record<string, unknown>;
  preview: string;
  risk: 'safe' | 'outward';
  status: 'running' | 'done' | 'failed' | 'pending' | 'rejected';
  result?: string;
  source: 'board' | 'mcp' | 'api';
  createdAt: string;
  finishedAt?: string;
}
export interface ParsedCommand {
  actionId: string | null;
  params: Record<string, unknown>;
  confidence: number;
  explanation: string;
  suggestions?: string[];
}
export interface ActionSpec {
  id: string;
  title: string;
  description: string;
  risk: 'safe' | 'outward';
  examples: string[];
  params: Record<string, string>;
}

export interface PostRecord {
  id: string;
  date: string;
  type: string;
  hookId?: number;
  hookName?: string;
  original: string;
  text: string;
  firstLine: string;
  humanScore: number;
  verdict: 'PASS' | 'REVIEW' | 'FLAGGED';
  panel: string;
  flags: string[];
  changes: number;
  status: 'draft' | 'needs_input' | 'needs_rewrite' | 'approved' | 'publishing' | 'published' | 'skipped' | 'failed';
  attempts: number;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  error?: string;
  notes?: string;
  imageUrl?: string;
}

export interface ActiveAlert {
  id: string;
  kind: 'session_start' | 'session_end' | 'question' | 'desktop_needed' | 'post_ready' | 'info' | 'test';
  text: string;
  raisedAt: string;
  spoken: number;
  maxSpeak: number;
  intervalSec: number;
}
export interface AlertsStatus {
  active: ActiveAlert[];
  lastAckAt?: string | null;
  quiet: boolean;
}
export interface SessionSummary {
  startedAt: string;
  endedAt?: string;
  jobsBefore: number;
  jobsAfter: number;
  queuedForDesktop: number;
  appliedBefore: number;
  appliedAfter: number;
  questionsAsked: number;
  errors: string[];
}
export interface SessionStatus {
  enabled: boolean;
  everyHours: number;
  windowMinutes: number;
  active: boolean;
  phase: string;
  startedAt?: string | null;
  endsAt?: string | null;
  nextAt?: string | null;
  inQuietHours: boolean;
  lastSummary?: SessionSummary | null;
  current?: SessionSummary | null;
  log: { at: string; message: string }[];
}

/** "Finish everything" (drain): one lane per board, driven to applied or dropped. */
export type DrainLane = 'linkedin' | 'hirist' | 'jobsearch';
export interface DrainLaneStatus {
  lane: DrainLane;
  label: string;
  state: 'idle' | 'running' | 'waiting' | 'paused' | 'done' | 'stopped' | 'unavailable' | 'error';
  message: string;
  startedAt?: string;
  finishedAt?: string;
  lastTickAt?: string;
  counts: { toAssess: number; queued: number; toVerify: number; ready: number; held: number; failed: number; applied: number; appliedToday: number; dropped: number; willDrop: number };
  log: { at: string; message: string }[];
  remote?: Record<string, any> | null;
}

export interface AutopilotStatus {
  enabled: boolean;
  running: boolean;
  stopRequested?: boolean;
  lastCycleAt?: string;
  lastSummary?: string;
  nextCycleInSec?: number;
  appliedToday: number;
  dailyApplyCap: number;
  assessMode: 'claude-api' | 'claude-desktop';
  apiConfigured: boolean;
  queuedForDesktop: number;
  readyToApply: number;
  heldForReview: number;
  awaitingResumeVerification?: number;
  /** The applications behind that number: tap-through targets for the assessment sheet. */
  awaitingVerification?: { applicationId: string; jobId: string; title: string; company: string; score: number | null; assessedAt?: string }[];
  watchdog: { consecutiveFailures: number; lastRestartAt?: string };
  recent: { at: string; message: string; level: 'info' | 'warn' | 'error' }[];
}

export interface AnswerBankEntry {
  question: string;
  answer: string;
  source: string;
  uses: number;
  options?: string[];
}

export interface FollowUp {
  id: string;
  applicationId: string;
  scheduledAt: string;
  sentAt?: string;
  message: string;
  status: string;
  application?: Application;
}

// ---------------------------------------------------------------- client

/** The backend's address for images, PDFs and the socket; set once the saved connection is loaded. */
export const apiBase = (): string => connectionSync().url;

/** Absolute URL for a static file served by the backend, carrying the API token (images and PDFs cannot send headers). */
export const assetUrl = (pathOrUrl: string, cacheKey?: string): string => {
  const { url, token } = connectionSync();
  const abs = /^https?:/i.test(pathOrUrl) ? pathOrUrl : `${url}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (cacheKey) params.set('v', cacheKey);
  const q = params.toString();
  return q ? `${abs}${abs.includes('?') ? '&' : '?'}${q}` : abs;
};

const http: AxiosInstance = axios.create({
  headers: { 'Content-Type': 'application/json' },
  timeout: 10 * 60 * 1000, // scans and wizard runs are long
});

http.interceptors.request.use(async (config) => {
  const { url, token } = await loadConnection();
  config.baseURL = url;
  if (token) config.headers.set('x-api-token', token);
  return config;
});

/** Human-readable message from an axios error or a plain Error. */
export const errMsg = (e: unknown): string => {
  const err = e as { response?: { data?: { message?: string | string[] } }; message?: string } | undefined;
  const m = err?.response?.data?.message;
  if (Array.isArray(m)) return m.join('; ');
  return m || err?.message || 'Request failed';
};

export const apiClient = {
  // Dashboard
  getStats: () => http.get<DashboardStats>('/applications/stats').then((r) => r.data),
  getRecentApplications: (limit = 5) => http.get<Application[]>(`/applications/recent?limit=${limit}`).then((r) => r.data),

  // Applications
  getApplications: (params?: Record<string, string | number>) =>
    http.get<{ data: Application[]; total: number; pages: number }>('/applications', { params }).then((r) => r.data),
  getApplication: (id: string) => http.get<Application>(`/applications/${id}`).then((r) => r.data),
  updateApplicationStatus: (id: string, status: string, notes?: string) => http.patch(`/applications/${id}/status`, { status, notes }).then((r) => r.data),

  // Legacy URL pipeline (non-LinkedIn boards)
  processJob: (url: string) => http.post('/jobs/process', { url }).then((r) => r.data),
  approveApplication: (id: string) => http.post(`/jobs/applications/${id}/approve`).then((r) => r.data),

  // Chrome / LinkedIn app connection
  getBrowserStatus: () => http.get<BrowserStatus>('/browser/status').then((r) => r.data),
  connectBrowser: () => http.post<BrowserStatus>('/browser/connect').then((r) => r.data),

  // LinkedIn job picking
  scanLinkedIn: (opts: { maxJobs?: number; skipApplied?: boolean; onlyEasyApply?: boolean } = {}) => http.post<ScanResult>('/linkedin/scan', opts).then((r) => r.data),
  captureActiveJob: () => http.post<Job>('/linkedin/capture-active').then((r) => r.data),
  getJob: (jobId: string) => http.get<Job>(`/linkedin/jobs/${jobId}`).then((r) => r.data),
  getLinkedInJobs: (includeApplied = false) => http.get<Job[]>(`/linkedin/jobs?limit=200&includeApplied=${includeApplied}`).then((r) => r.data),
  scanHiringContacts: (opts: { maxProfiles?: number; maxJobs?: number; force?: boolean } = {}) =>
    http.post<{ started: boolean; running: boolean }>('/linkedin/scan-hiring-contacts', opts).then((r) => r.data),
  scanNotifications: (opts: { usePage?: boolean; maxJobs?: number } = {}) => http.post<{ started: boolean; running: boolean }>('/linkedin/scan-notifications', opts).then((r) => r.data),
  notificationsStatus: () =>
    http
      .get<{ running: boolean; progress: { toastsSeen: number; pageItems: number; jobIdsFound: number; newJobs: number; saved: number } | null; lastRunAt?: string; lastPageScanAt?: string; lastSummary?: string; notificationsSeen: number; toastDbAvailable: boolean }>('/linkedin/notifications-status')
      .then((r) => r.data),
  scanSavedJobs: (opts: { maxJobs?: number; includeInProgress?: boolean } = {}) => http.post<{ started: boolean; running: boolean }>('/linkedin/scan-saved', opts).then((r) => r.data),
  savedJobsStatus: () =>
    http.get<{ running: boolean; progress: { found: number; saved: number; queued: number } | null; lastRunAt?: string; lastSummary?: string }>('/linkedin/saved-status').then((r) => r.data),
  scanFeed: (opts: { maxPosts?: number; scrolls?: number } = {}) => http.post<{ started: boolean; running: boolean }>('/linkedin/scan-feed', opts).then((r) => r.data),
  feedStatus: () =>
    http
      .get<{ running: boolean; progress: { postsSeen: number; hiringPosts: number; saved: number } | null; lastRunAt?: string; lastSummary?: string; leads: { total: number; new: number } }>('/linkedin/feed-status')
      .then((r) => r.data),
  feedLeads: (status?: FeedLeadStatus) => http.get<FeedLead[]>(`/linkedin/feed-leads${status ? `?status=${status}` : ''}`).then((r) => r.data),
  setFeedLead: (id: string, status: FeedLeadStatus, note?: string) => http.post<FeedLead>(`/linkedin/feed-leads/${id}/status`, { status, note }).then((r) => r.data),
  openFeedLead: (id: string) => http.post<{ url: string }>(`/linkedin/feed-leads/${id}/open`).then((r) => r.data),
  hiringStatus: () =>
    http
      .get<{ running: boolean; progress: { profilesSeen: number; profilesSkipped: number; profilesVisited: number; jobLinksFound: number; saved: number } | null; lastRunAt?: string; lastSummary?: string; history?: { contacts: number; lastVisitedAt?: string } }>('/linkedin/hiring-status')
      .then((r) => r.data),
  openJobInChrome: (jobId: string) => http.post(`/linkedin/jobs/${jobId}/open`).then((r) => r.data),

  // Assessment
  queueAssessment: (jobIds: string[], first = false) => http.post<Job[]>('/assessment/queue', { jobIds, first }).then((r) => r.data),
  prioritizeAssessment: (jobIds: string[], first = true) => http.post<Job[]>('/assessment/prioritize', { jobIds, first }).then((r) => r.data),
  skipAssessment: (jobId: string) => http.post(`/assessment/skip/${jobId}`).then((r) => r.data),
  runApiAssessment: (jobId: string) => http.post(`/assessment/run-api/${jobId}`).then((r) => r.data),
  getApplicationForJob: (jobId: string) => http.get<Application>(`/assessment/application/${jobId}`).then((r) => r.data),
  getMasterResume: () => http.get<{ text: string; source: string; variants: string[] }>('/assessment/master-resume').then((r) => r.data),

  // Easy Apply
  getApplyState: () => http.get<ApplyState>('/apply/state').then((r) => r.data),
  startApply: (applicationId: string) => http.post<ApplyResult>(`/apply/${applicationId}/start`).then((r) => r.data),
  stopApply: () => http.post<{ stopped: boolean }>('/apply/stop').then((r) => r.data),
  answerQuestion: (applicationId: string, questionId: string, answer: string | null) =>
    http.post<{ ok: boolean; error?: string }>(`/apply/${applicationId}/answer`, { questionId, answer }).then((r) => r.data),
  resetApply: (applicationId: string) => http.post<Application>(`/apply/${applicationId}/reset`).then((r) => r.data),
  verifyResume: (applicationId: string, verified = true) => http.post<Application>(`/applications/${applicationId}/verify-resume`, { verified }).then((r) => r.data),
  confirmApply: (applicationId: string, action: 'submit' | 'cancel') => http.post(`/apply/${applicationId}/confirm`, { action }).then((r) => r.data),

  // Email alerts
  getEmailAlertStatus: () => http.get<EmailAlertStatus>('/email-alerts/status').then((r) => r.data),
  getEmailAlerts: (limit = 20) => http.get<JobAlert[]>(`/email-alerts?limit=${limit}`).then((r) => r.data),
  checkEmailNow: () => http.post<{ newAlerts: number; processed: number; errors: string[] }>('/email-alerts/check').then((r) => r.data),
  testEmail: () => http.post<{ ok: boolean; message: string }>('/email-alerts/test').then((r) => r.data),
  processEmailAlert: (id: string) => http.post<JobAlert>(`/email-alerts/${id}/process`).then((r) => r.data),

  // Command system
  commandsCatalog: () => http.get<ActionSpec[]>('/commands/catalog').then((r) => r.data),
  commandsList: (limit = 12) => http.get<CommandRecord[]>(`/commands?limit=${limit}`).then((r) => r.data),
  commandRun: (text: string) => http.post<{ parsed: ParsedCommand; record: CommandRecord | null }>('/commands/run', { text, source: 'board' }).then((r) => r.data),
  commandConfirm: (id: string) => http.post<CommandRecord>(`/commands/${id}/confirm`, {}).then((r) => r.data),
  commandReject: (id: string) => http.post<CommandRecord>(`/commands/${id}/reject`, {}).then((r) => r.data),

  // HR outreach (never sent without the on-screen Send)
  outreachList: () => http.get<OutreachRecord[]>('/outreach').then((r) => r.data),
  outreachForJob: (jobId: string) => http.get<{ record: OutreachRecord | null }>(`/outreach/job/${jobId}`).then((r) => r.data),
  outreachPrepare: (jobId: string, search = false) => http.post<OutreachRecord>(`/outreach/job/${jobId}/prepare`, { search }).then((r) => r.data),
  outreachContact: (jobId: string, contact: OutreachContact | null) => http.post<OutreachRecord>(`/outreach/job/${jobId}/contact`, { contact }).then((r) => r.data),
  outreachSend: (jobId: string, message: string) => http.post<OutreachRecord>(`/outreach/job/${jobId}/send`, { message }).then((r) => r.data),
  outreachSkip: (jobId: string) => http.post<OutreachRecord>(`/outreach/job/${jobId}/skip`).then((r) => r.data),
  outreachConnect: (jobId: string, withNote: boolean) => http.post<OutreachRecord>(`/outreach/job/${jobId}/connect`, { withNote }).then((r) => r.data),
  outreachCheckConnection: (jobId: string) => http.post<OutreachRecord>(`/outreach/job/${jobId}/connection/check`, {}).then((r) => r.data),
  outreachReply: (jobId: string, text: string) => http.post<OutreachRecord>(`/outreach/job/${jobId}/reply`, { text, source: 'manual' }).then((r) => r.data),
  outreachEmailUpdate: (jobId: string, patch: { to?: string; subject?: string; body?: string; attachments?: string[] }) => http.post<OutreachRecord>(`/outreach/job/${jobId}/email`, patch).then((r) => r.data),
  outreachEmailSend: (jobId: string) => http.post<OutreachRecord>(`/outreach/job/${jobId}/email/send`, {}).then((r) => r.data),
  outreachEmailAttachments: (jobId: string) => http.get<{ label: string; path: string }[]>(`/outreach/job/${jobId}/email/attachments`).then((r) => r.data),
  outreachCheckAllConnections: () => http.post<{ checked: number; accepted: string[] }>('/outreach/connections/check', {}).then((r) => r.data),
  outreachCheckReplies: () => http.post<{ checked: number; replies: { company: string; contact: string; text: string; emails: string[] }[]; errors: string[] }>('/outreach/replies/check', {}).then((r) => r.data),

  // Daily LinkedIn post
  postToday: () => http.get<{ today: PostRecord | null; date: string }>('/posts/today').then((r) => r.data),
  postRescore: (id: string, text: string) => http.post<PostRecord>(`/posts/${id}/rescore`, { text }).then((r) => r.data),
  postApprove: (id: string, text?: string) => http.post<PostRecord>(`/posts/${id}/approve`, { text }).then((r) => r.data),
  postSkip: (id: string) => http.post<PostRecord>(`/posts/${id}/skip`).then((r) => r.data),
  postRegenerateImage: (id: string) => http.post<PostRecord>(`/posts/${id}/regenerate-image`).then((r) => r.data),

  // Alerts and sessions
  alertsStatus: () => http.get<AlertsStatus>('/alerts/status').then((r) => r.data),
  ackAlerts: () => http.post<{ cleared: number }>('/alerts/ack').then((r) => r.data),
  testAlert: (text?: string) => http.post('/alerts/test', { text }).then((r) => r.data),
  sessionStatus: () => http.get<SessionStatus>('/session/status').then((r) => r.data),
  startSession: () => http.post<{ started: boolean; active: boolean }>('/session/start').then((r) => r.data),
  stopSession: () => http.post<{ stopped: boolean }>('/session/stop').then((r) => r.data),

  // Autopilot
  getAutopilotStatus: () => http.get<AutopilotStatus>('/autopilot/status').then((r) => r.data),
  // Finish everything (drain)
  drainStatus: () => http.get<{ lanes: DrainLaneStatus[]; anyRunning: boolean; dailyApplyCap: number; verificationRequired: boolean }>('/drain/status').then((r) => r.data),
  drainStart: (lanes?: DrainLane[], dailyApplyCap?: number) =>
    http.post<{ started: DrainLane[]; alreadyRunning: DrainLane[]; dailyApplyCap: number }>('/drain/start', { lanes: lanes ?? 'all', dailyApplyCap }).then((r) => r.data),
  drainStop: (lanes?: DrainLane[]) => http.post<{ stopped: DrainLane[] }>('/drain/stop', { lanes: lanes ?? 'all' }).then((r) => r.data),
  runAutopilot: () => http.post<{ ok: boolean; started: boolean }>('/autopilot/run').then((r) => r.data),
  stopAutopilot: (disable = false) => http.post<{ stopped: boolean; enabled: boolean }>('/autopilot/stop', { disable }).then((r) => r.data),
  enableAutopilot: (enabled: boolean) => http.post<{ enabled: boolean }>('/autopilot/enable', { enabled }).then((r) => r.data),

  // Answer bank
  getAnswerBank: () => http.get<AnswerBankEntry[]>('/answers/bank').then((r) => r.data),
  upsertAnswer: (question: string, answer: string) => http.post('/answers/bank', { question, answer }).then((r) => r.data),
  deleteAnswer: (question: string) => http.delete('/answers/bank', { params: { question } }).then((r) => r.data),

  // Profile
  getProfileResume: () => http.get<string>('/profile/resume').then((r) => r.data),
  updateLinkedInProfile: (data: any) => http.post('/profile/linkedin', data).then((r) => r.data),
  syncGitHub: () => http.post('/profile/github/sync').then((r) => r.data),

  // Follow-ups
  getFollowUps: (params?: Record<string, string | number | undefined>) => http.get<FollowUp[]>('/follow-ups', { params }).then((r) => r.data),
  getPendingFollowUps: () => http.get<FollowUp[]>('/follow-ups/pending').then((r) => r.data),
  updateFollowUpStatus: (id: string, status: string) => http.patch(`/follow-ups/${id}/status`, { status }).then((r) => r.data),
  triggerFollowUps: () => http.post('/follow-ups/trigger').then((r) => r.data),

  // Analytics
  getAnalytics: () => http.get<any>('/applications/analytics').then((r) => r.data),

  // Settings
  getSettings: () => http.get<any>('/settings').then((r) => r.data),
  updateSettings: (data: any) => http.patch('/settings', data).then((r) => r.data),

  // Phone registration for push alerts
  registerPush: (token: string, platform: string, kind: 'fcm' | 'expo' = 'fcm') => http.post('/push/register', { token, platform, kind }).then((r) => r.data),

  // Connection test
  ping: () => http.get<DashboardStats>('/applications/stats', { timeout: 8000 }).then((r) => r.data),
};
