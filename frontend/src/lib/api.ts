import axios from 'axios';

/**
 * On this PC the board talks to the backend on :3000. Opened anywhere else (the Ubuntu server's public URL),
 * nginx serves the board and forwards /api/* to the backend on the same address.
 */
const LOCAL = typeof window === 'undefined' || /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
export const API_BASE = LOCAL ? 'http://localhost:3000' : `${window.location.origin}/api`;

/** socket.io options for the live-update socket (under /api/socket.io behind nginx). */
export const SOCKET_URL = LOCAL ? API_BASE : window.location.origin;
export const socketOptions = (extra: Record<string, any> = {}) => ({
  transports: ['websocket', 'polling'],
  withCredentials: true,
  ...(LOCAL ? {} : { path: '/api/socket.io' }),
  ...extra,
});

/** Asks for the API token once (the server prints it, and Settings > Connection shows it) and keeps it in a cookie. */
let asking = false;
export function askForToken(): void {
  if (LOCAL || asking) return;
  asking = true;
  const t = window.prompt('AutoApply API token (on the server: grep -o \'"apiToken": *"[^"]*"\' ~/autoapply-ai/backend/settings.json)');
  if (t && t.trim()) {
    document.cookie = `aa_token=${encodeURIComponent(t.trim())}; path=/; max-age=31536000; secure; samesite=strict`;
    window.location.reload();
  }
  asking = false;
}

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
  /** Posting guard: 'none' | 'low' | 'high' */
  guardRisk?: string;
  guardFindings?: string[];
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
  /** Automatic PDF check (pages, text layer, contact details, JD keyword coverage). */
  resumeCheck?: { ok: boolean; pages: number; chars: number; contactOk: boolean; coverage: number | null; matched: string[]; missing: string[]; problems: string[]; checkedAt: string } | null;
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
  queued?: string[];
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
  trace?: string[];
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
  /** Step-by-step record of the last publish attempt. */
  trace?: { at: string; stage: string; detail: string; ok: boolean }[];
  /** Screenshot of the LinkedIn view when a step failed. */
  traceShot?: string;
}

export interface JobSearchRunLine {
  at: string;
  kind: 'text' | 'tool' | 'result' | 'error' | 'system';
  text: string;
}
export interface JobSearchRunSummary {
  id: string;
  command: string;
  args: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: string;
  endedAt?: string;
  turns?: number;
  costUsd?: number;
  error?: string;
  result?: string;
  lines?: number;
}
export interface JobSearchStatus {
  enabled: boolean;
  dir: string;
  dirOk: boolean;
  frameworkVersion?: string;
  profileReady: boolean;
  placeholdersLeft: number;
  toolchain: { claude: string | null; bun: boolean; lualatex: boolean; xelatex: boolean; pdftotext: boolean; python: boolean };
  tracker: { rows: number; open: number; drafted: number };
  seenJobs: number;
  scoredJobs: number;
  running: { id: string; command: string; args: string; startedAt: string; lines: number } | null;
  lastRun: JobSearchRunSummary | null;
}
export interface JobSearchTrackerRow {
  date: string;
  company: string;
  sector: string;
  role: string;
  role_type: string;
  channel: string;
  status: string;
  contact_person: string;
  fit_rating: string;
  notes: string;
  cv_file: string;
  cover_letter_file: string;
  source: string;
  deadline: string;
}
export interface JobSearchJob {
  key: string;
  title: string;
  company: string;
  url: string;
  portal?: string;
  location?: string;
  status?: string;
  score?: number | null;
  verdict?: string;
  strengths?: string[];
  gaps?: string[];
  deadline?: string | null;
  firstSeen?: string;
  tracker?: JobSearchTrackerRow | null;
}
export interface JobSearchDrainStatus {
  running: boolean;
  phase: 'idle' | 'scrape' | 'rank' | 'apply' | 'done' | 'stopped' | 'failed';
  startedAt?: string;
  endedAt?: string;
  minScore: number;
  maxApply: number;
  queue: { url: string; title: string; company: string; score: number | null }[];
  done: { url: string; title: string; company: string; runId: string; fit?: string }[];
  failed: { url: string; title: string; company: string; error: string }[];
  currentRunId?: string;
  note?: string;
}
export interface JobSearchApplication {
  dir: string;
  company: string;
  role: string;
  files: { name: string; size: number; kind: 'pdf' | 'tex' | 'md' | 'other'; modifiedAt: string }[];
  outcome?: string;
  tracker?: JobSearchTrackerRow | null;
}

export interface ActiveAlert {
  id: string;
  kind: 'session_start' | 'session_end' | 'question' | 'desktop_needed' | 'info' | 'test';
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
  /** The applications behind that number: click-through targets for the review panel. */
  awaitingVerification?: { applicationId: string; jobId: string; title: string; company: string; score: number | null; assessedAt?: string }[];
  watchdog: { consecutiveFailures: number; lastRestartAt?: string };
  recent: { at: string; message: string; level: 'info' | 'warn' | 'error' }[];
}

const api = axios.create({
  baseURL: API_BASE,
  headers: { 'Content-Type': 'application/json' },
  timeout: 10 * 60 * 1000, // scans and wizard runs are long
  withCredentials: true,
});
api.interceptors.response.use(undefined, (err) => {
  if (err?.response?.status === 401) askForToken();
  return Promise.reject(err);
});

export type WhatsAppState = 'not_linked' | 'connecting' | 'qr' | 'connected' | 'logged_out';
export interface WhatsAppStatus { state: WhatsAppState; qr: string | null; me: string | null; error: string | null; chats: number; selected: number; storedMessages: number }
export interface WhatsAppChat { jid: string; name: string; isGroup: boolean; lastAt: number; selected: boolean; stored: number; last: { text: string; sender: string; at: number } | null }
export interface WhatsAppMessage { id: string; chatJid: string; chatName: string; sender: string; fromMe: boolean; at: number; text: string; hiring: string[]; links: string[] }
export type WhatsAppLeadStatus = 'new' | 'imported' | 'applied' | 'dismissed';
export interface WhatsAppLead {
  id: string; chatJid: string; chatName: string; sender: string; at: number; text: string;
  title: string; company: string; experience: string; location: string; links: string[]; linkedinJobIds: string[]; emails: string[];
  inScope: boolean; score: number; matched: string[]; summary: string; status: WhatsAppLeadStatus; importedJobIds: string[]; seenAt: string;
}
export interface WhatsAppLeadSummary { total: number; inScope: number; new: number; imported: number; applied: number }
export type ExternalStatus = 'queued' | 'working' | 'review' | 'approved' | 'needs_you' | 'waiting_login' | 'applied' | 'unconfirmed' | 'failed' | 'skipped';
export interface ExternalAnswer { label: string; type: string; answer: string; source: string; confidence: number; required: boolean; note?: string; fillError?: string }
export interface ExternalRecord {
  leadId: string; company: string; title: string; url: string; finalUrl?: string; ats?: string; status: ExternalStatus;
  answers: ExternalAnswer[]; questions: { label: string; type: string; options?: string[]; draft?: string; why?: string }[]; approved?: boolean;
  error?: string; screenshot?: string; trace: string[]; attempts: number; updatedAt: string; appliedAt?: string;
}
export interface ExternalApplyStatus {
  settings: { enabled: boolean; reviewFirst: number; approvedSoFar: number; dailyCap: number; gpa: string | null; anytime: boolean };
  busy: boolean; appliedToday: number;
  counts: { queued: number; review: number; needsYou: number; applied: number; failed: number };
  records: ExternalRecord[];
}

export const apiClient = {
  // Dashboard
  getStats: () => api.get<DashboardStats>('/applications/stats').then((r) => r.data),
  getRecentApplications: (limit = 5) =>
    api.get<Application[]>(`/applications/recent?limit=${limit}`).then((r) => r.data),

  // Applications
  getApplications: (params?: Record<string, string | number>) =>
    api.get<{ data: Application[]; total: number; pages: number }>('/applications', { params }).then((r) => r.data),
  getApplication: (id: string) => api.get<Application>(`/applications/${id}`).then((r) => r.data),
  updateApplicationStatus: (id: string, status: string, notes?: string) =>
    api.patch(`/applications/${id}/status`, { status, notes }).then((r) => r.data),

  // Legacy URL pipeline (non-LinkedIn boards)
  processJob: (url: string) => api.post('/jobs/process', { url }).then((r) => r.data),
  approveApplication: (id: string) => api.post(`/jobs/applications/${id}/approve`).then((r) => r.data),

  // Chrome connection
  getBrowserStatus: () => api.get<BrowserStatus>('/browser/status').then((r) => r.data),
  connectBrowser: () => api.post<BrowserStatus>('/browser/connect').then((r) => r.data),

  // LinkedIn job picking
  scanLinkedIn: (opts: { maxJobs?: number; skipApplied?: boolean; onlyEasyApply?: boolean } = {}) =>
    api.post<ScanResult>('/linkedin/scan', opts).then((r) => r.data),
  captureActiveJob: () => api.post<Job>('/linkedin/capture-active').then((r) => r.data),
  getLinkedInJobs: (includeApplied = false, platform: 'linkedin' | 'hirist' | 'all' = 'linkedin') =>
    api.get<Job[]>(`/linkedin/jobs?limit=200&includeApplied=${includeApplied}&platform=${platform}`).then((r) => r.data),
  // Job Search framework (vendored ai-job-search workspace, headless Claude Code)
  jobSearchStatus: () => api.get<JobSearchStatus>('/jobsearch/status').then((r) => r.data),
  jobSearchJobs: () => api.get<JobSearchJob[]>('/jobsearch/jobs').then((r) => r.data),
  jobSearchApplications: () => api.get<JobSearchApplication[]>('/jobsearch/applications').then((r) => r.data),
  jobSearchRuns: () => api.get<JobSearchRunSummary[]>('/jobsearch/runs').then((r) => r.data),
  jobSearchRun: (p: { command: string; args?: string; prompt?: string }) => api.post<JobSearchRunSummary>('/jobsearch/run', p).then((r) => r.data),
  jobSearchStop: () => api.post<{ stopped: boolean }>('/jobsearch/stop').then((r) => r.data),
  jobSearchDrain: (p: { minScore?: number; maxApply?: number; skipScrape?: boolean; skipRank?: boolean } = {}) => api.post<JobSearchDrainStatus>('/jobsearch/drain', p).then((r) => r.data),
  jobSearchDrainStatus: () => api.get<JobSearchDrainStatus>('/jobsearch/drain/status').then((r) => r.data),
  jobSearchDrainStop: () => api.post<{ stopped: boolean }>('/jobsearch/drain/stop').then((r) => r.data),
  // Hirist (hirist.tech in the AutoApply Chrome)
  hiristStatus: () =>
    api.get<{ connected: boolean; loggedIn?: boolean; tabUrl?: string; error?: string; scanning: boolean; lastScanAt?: string; lastSummary?: string; apply: { running: boolean; applicationId?: string; stage?: string } }>('/hirist/status').then((r) => r.data),
  scanHirist: (opts: { pages?: number; maxDetails?: number; urls?: string[] } = {}) => api.post<{ started: boolean; running: boolean }>('/hirist/scan', opts).then((r) => r.data),
  hiristCaptureActive: () => api.post<Job>('/hirist/capture-active').then((r) => r.data),
  hiristOpenJob: (jobId: string) => api.post<{ url: string }>(`/hirist/jobs/${jobId}/open`).then((r) => r.data),
  scanHiringContacts: (opts: { maxProfiles?: number; maxJobs?: number; force?: boolean } = {}) =>
    api.post<{ started: boolean; running: boolean }>('/linkedin/scan-hiring-contacts', opts).then((r) => r.data),
  scanNotifications: (opts: { usePage?: boolean; maxJobs?: number } = {}) =>
    api.post<{ started: boolean; running: boolean }>('/linkedin/scan-notifications', opts).then((r) => r.data),
  notificationsStatus: () =>
    api.get<{ running: boolean; progress: { toastsSeen: number; pageItems: number; jobIdsFound: number; newJobs: number; saved: number } | null; lastRunAt?: string; lastPageScanAt?: string; lastSummary?: string; notificationsSeen: number; toastDbAvailable: boolean }>('/linkedin/notifications-status').then((r) => r.data),
  scanSavedJobs: (opts: { maxJobs?: number; includeInProgress?: boolean } = {}) =>
    api.post<{ started: boolean; running: boolean }>('/linkedin/scan-saved', opts).then((r) => r.data),
  savedJobsStatus: () =>
    api.get<{ running: boolean; progress: { found: number; saved: number; queued: number } | null; lastRunAt?: string; lastSummary?: string }>('/linkedin/saved-status').then((r) => r.data),
  scanFeed: (opts: { maxPosts?: number; scrolls?: number } = {}) =>
    api.post<{ started: boolean; running: boolean }>('/linkedin/scan-feed', opts).then((r) => r.data),
  feedStatus: () =>
    api.get<{ running: boolean; progress: { postsSeen: number; hiringPosts: number; saved: number } | null; lastRunAt?: string; lastSummary?: string; leads: { total: number; new: number } }>('/linkedin/feed-status').then((r) => r.data),
  feedLeads: (status?: FeedLeadStatus) => api.get<FeedLead[]>(`/linkedin/feed-leads${status ? `?status=${status}` : ''}`).then((r) => r.data),
  setFeedLead: (id: string, status: FeedLeadStatus, note?: string) => api.post<FeedLead>(`/linkedin/feed-leads/${id}/status`, { status, note }).then((r) => r.data),
  openFeedLead: (id: string) => api.post<{ url: string }>(`/linkedin/feed-leads/${id}/open`).then((r) => r.data),
  whatsappStatus: () => api.get<WhatsAppStatus>('/whatsapp/status').then((r) => r.data),
  whatsappConnect: () => api.post<WhatsAppStatus>('/whatsapp/connect').then((r) => r.data),
  whatsappLogout: () => api.post<WhatsAppStatus>('/whatsapp/logout').then((r) => r.data),
  whatsappChats: (q = '') => api.get<WhatsAppChat[]>(`/whatsapp/chats${q ? `?q=${encodeURIComponent(q)}` : ''}`).then((r) => r.data),
  whatsappSelect: (jid: string, selected: boolean) => api.post(`/whatsapp/chats/${encodeURIComponent(jid)}/select`, { selected }).then((r) => r.data),
  whatsappMessages: (opts: { jid?: string; hiring?: boolean; q?: string } = {}) =>
    api.get<WhatsAppMessage[]>('/whatsapp/messages', { params: { jid: opts.jid || undefined, hiring: opts.hiring ? 1 : undefined, q: opts.q || undefined, limit: 300 } }).then((r) => r.data),
  whatsappLeads: (opts: { status?: string; fit?: boolean } = {}) =>
    api.get<{ summary: WhatsAppLeadSummary; leads: WhatsAppLead[] }>('/whatsapp/leads', { params: { status: opts.status || undefined, fit: opts.fit ? 1 : undefined } }).then((r) => r.data),
  whatsappLeadStatus: (id: string, status: WhatsAppLeadStatus) => api.post<WhatsAppLead>(`/whatsapp/leads/${encodeURIComponent(id)}/status`, { status }).then((r) => r.data),
  whatsappRebuildLeads: () => api.post('/whatsapp/leads/rebuild').then((r) => r.data),
  externalStatus: () => api.get<ExternalApplyStatus>('/external-apply/status').then((r) => r.data),
  externalRun: () => api.post('/external-apply/run').then((r) => r.data),
  externalAnswer: (leadId: string, label: string, answer: string) => api.post<ExternalRecord>(`/external-apply/${encodeURIComponent(leadId)}/answer`, { label, answer }).then((r) => r.data),
  externalAction: (leadId: string, action: 'approve' | 'retry' | 'skip' | 'applied') => api.post<ExternalRecord>(`/external-apply/${encodeURIComponent(leadId)}/${action}`).then((r) => r.data),
  hiringStatus: () =>
    api.get<{ running: boolean; progress: { profilesSeen: number; profilesSkipped: number; profilesVisited: number; jobLinksFound: number; saved: number } | null; lastRunAt?: string; lastSummary?: string; history?: { contacts: number; lastVisitedAt?: string } }>('/linkedin/hiring-status').then((r) => r.data),
  getJob: (jobId: string) => api.get<Job>(`/linkedin/jobs/${jobId}`).then((r) => r.data),
  openJobInChrome: (jobId: string) => api.post(`/linkedin/jobs/${jobId}/open`).then((r) => r.data),

  // Assessment
  queueAssessment: (jobIds: string[], first = false) => api.post<Job[]>('/assessment/queue', { jobIds, first }).then((r) => r.data),
  prioritizeAssessment: (jobIds: string[], first = true) => api.post<Job[]>('/assessment/prioritize', { jobIds, first }).then((r) => r.data),
  skipAssessment: (jobId: string) => api.post(`/assessment/skip/${jobId}`).then((r) => r.data),
  runApiAssessment: (jobId: string) => api.post(`/assessment/run-api/${jobId}`).then((r) => r.data),
  getApplicationForJob: (jobId: string) => api.get<Application>(`/assessment/application/${jobId}`).then((r) => r.data),
  getMasterResume: () => api.get<{ text: string; source: string; variants: string[] }>('/assessment/master-resume').then((r) => r.data),

  // Easy Apply
  getApplyState: () => api.get<ApplyState>('/apply/state').then((r) => r.data),
  startApply: (applicationId: string) => api.post<ApplyResult>(`/apply/${applicationId}/start`).then((r) => r.data),
  stopApply: () => api.post<{ stopped: boolean }>('/apply/stop').then((r) => r.data),
  answerQuestion: (applicationId: string, questionId: string, answer: string | null) =>
    api.post<{ ok: boolean; error?: string }>(`/apply/${applicationId}/answer`, { questionId, answer }).then((r) => r.data),
  resetApply: (applicationId: string) => api.post<Application>(`/apply/${applicationId}/reset`).then((r) => r.data),
  dropJob: (jobId: string, reason?: string) => api.post<{ job: Job; stopped: boolean; dequeued: boolean }>(`/apply/drop/${jobId}`, { reason }).then((r) => r.data),
  verifyResume: (applicationId: string, verified = true) =>
    api
      .post<Application & { autoApply?: { started: boolean; queued: boolean; position?: number; reason?: string } }>(`/applications/${applicationId}/verify-resume`, { verified })
      .then((r) => r.data),
  confirmApply: (applicationId: string, action: 'submit' | 'cancel') =>
    api.post(`/apply/${applicationId}/confirm`, { action }).then((r) => r.data),

  // Email alerts
  getEmailAlertStatus: () => api.get<EmailAlertStatus>('/email-alerts/status').then((r) => r.data),
  getEmailAlerts: (limit = 20) => api.get<JobAlert[]>(`/email-alerts?limit=${limit}`).then((r) => r.data),
  checkEmailNow: () => api.post<{ newAlerts: number; processed: number; errors: string[] }>('/email-alerts/check').then((r) => r.data),
  testEmail: () => api.post<{ ok: boolean; message: string }>('/email-alerts/test').then((r) => r.data),
  processEmailAlert: (id: string) => api.post<JobAlert>(`/email-alerts/${id}/process`).then((r) => r.data),

  // Command system (safe actions run at once; outward ones wait for Confirm on the board)
  commandsCatalog: () => api.get<ActionSpec[]>('/commands/catalog').then((r) => r.data),
  commandsList: (limit = 12) => api.get<CommandRecord[]>(`/commands?limit=${limit}`).then((r) => r.data),
  commandRun: (text: string) => api.post<{ parsed: ParsedCommand; record: CommandRecord | null }>('/commands/run', { text, source: 'board' }).then((r) => r.data),
  commandConfirm: (id: string) => api.post<CommandRecord>(`/commands/${id}/confirm`, {}).then((r) => r.data),
  commandReject: (id: string) => api.post<CommandRecord>(`/commands/${id}/reject`, {}).then((r) => r.data),
  // HR outreach (never sent without the on-screen Send)
  outreachList: () => api.get<OutreachRecord[]>('/outreach').then((r) => r.data),
  outreachForJob: (jobId: string) => api.get<{ record: OutreachRecord | null }>(`/outreach/job/${jobId}`).then((r) => r.data),
  outreachPrepare: (jobId: string, search = false) => api.post<OutreachRecord>(`/outreach/job/${jobId}/prepare`, { search }).then((r) => r.data),
  outreachContact: (jobId: string, contact: OutreachContact | null) => api.post<OutreachRecord>(`/outreach/job/${jobId}/contact`, { contact }).then((r) => r.data),
  outreachSend: (jobId: string, message: string) => api.post<OutreachRecord>(`/outreach/job/${jobId}/send`, { message }).then((r) => r.data),
  outreachSkip: (jobId: string) => api.post<OutreachRecord>(`/outreach/job/${jobId}/skip`).then((r) => r.data),
  outreachConnect: (jobId: string, withNote = false) => api.post<OutreachRecord>(`/outreach/job/${jobId}/connect`, { withNote }).then((r) => r.data),
  outreachCheckConnection: (jobId: string) => api.post<OutreachRecord>(`/outreach/job/${jobId}/connection/check`, {}).then((r) => r.data),
  outreachReply: (jobId: string, text: string) => api.post<OutreachRecord>(`/outreach/job/${jobId}/reply`, { text, source: 'manual' }).then((r) => r.data),
  outreachEmailUpdate: (jobId: string, patch: { to?: string; subject?: string; body?: string; attachments?: string[] }) => api.post<OutreachRecord>(`/outreach/job/${jobId}/email`, patch).then((r) => r.data),
  outreachEmailSend: (jobId: string) => api.post<OutreachRecord>(`/outreach/job/${jobId}/email/send`, {}).then((r) => r.data),
  outreachEmailAttachments: (jobId: string) => api.get<{ label: string; path: string }[]>(`/outreach/job/${jobId}/email/attachments`).then((r) => r.data),
  outreachCheckAllConnections: () => api.post<{ checked: number; accepted: string[] }>('/outreach/connections/check', {}).then((r) => r.data),
  outreachCheckReplies: () => api.post<{ checked: number; replies: { company: string; contact: string; text: string; emails: string[] }[]; errors: string[] }>('/outreach/replies/check', {}).then((r) => r.data),

  // Daily LinkedIn post
  postToday: () => api.get<{ today: PostRecord | null; date: string }>('/posts/today').then((r) => r.data),
  postRescore: (id: string, text: string) => api.post<PostRecord>(`/posts/${id}/rescore`, { text }).then((r) => r.data),
  postApprove: (id: string, text?: string) => api.post<PostRecord>(`/posts/${id}/approve`, { text }).then((r) => r.data),
  postSkip: (id: string) => api.post<PostRecord>(`/posts/${id}/skip`).then((r) => r.data),
  postMarkPublished: (id: string) => api.post<PostRecord>(`/posts/${id}/mark-published`).then((r) => r.data),
  postRegenerateImage: (id: string) => api.post<PostRecord>(`/posts/${id}/regenerate-image`).then((r) => r.data),

  // Alerts (spoken / toast / banner) and the session scheduler
  alertsStatus: () => api.get<AlertsStatus>('/alerts/status').then((r) => r.data),
  ackAlerts: () => api.post<{ cleared: number }>('/alerts/ack').then((r) => r.data),
  testAlert: (text?: string) => api.post('/alerts/test', { text }).then((r) => r.data),
  sessionStatus: () => api.get<SessionStatus>('/session/status').then((r) => r.data),
  startSession: () => api.post<{ started: boolean; active: boolean }>('/session/start').then((r) => r.data),
  stopSession: () => api.post<{ stopped: boolean }>('/session/stop').then((r) => r.data),

  // Autopilot
  getAutopilotStatus: () => api.get<AutopilotStatus>('/autopilot/status').then((r) => r.data),

  // Hirist judge: internal rules instead of Claude Desktop, one standing resume
  hiristJudgeStatus: () =>
    api
      .get<{ enabled: boolean; resumeSource: string; resumeVerifiedAt: string | null; families: { mern: string[]; pythonAi: string[] }; otherStacks: string[]; baseScore: number; standingResumeUrl: string; sourceExists: boolean; waiting: number; awaitingDetails: number; judgedInScope: number; droppedOutOfScope: number; applicationsWaitingForYourResumeCheck: number; running: boolean; lastRun: { judged: number; inScope: number; outOfScope: number; at: string; examples: { title: string; company: string; verdict: 'apply' | 'drop'; why: string }[] } | null }>('/hirist-judge/status')
      .then((r) => r.data),
  hiristJudgeUpdate: (p: { enabled?: boolean; resumeSource?: string; baseScore?: number; families?: { mern?: string[]; pythonAi?: string[] } }) => api.post('/hirist-judge/settings', p).then((r) => r.data),
  hiristJudgeVerify: (verified: boolean) => api.post<{ applicationsUpdated: number }>('/hirist-judge/verify-resume', { verified }).then((r) => r.data),
  hiristJudgeRun: () => api.post<{ judged: number; inScope: number; outOfScope: number }>('/hirist-judge/run').then((r) => r.data),

  // Finish everything (drain): every job to applied or dropped, one lane per board
  drainStatus: () => api.get<{ lanes: DrainLaneStatus[]; anyRunning: boolean; dailyApplyCap: number; verificationRequired: boolean }>('/drain/status').then((r) => r.data),
  drainPreview: (lane: DrainLane) =>
    api.get<{ lane: DrainLane; counts: DrainLaneStatus['counts']; drops: { title: string; company: string; reason: string }[]; queue: number; byReason: Record<string, number> }>(`/drain/preview?lane=${lane}`).then((r) => r.data),
  drainStart: (lanes?: DrainLane[], dailyApplyCap?: number) =>
    api.post<{ started: DrainLane[]; alreadyRunning: DrainLane[]; dailyApplyCap: number }>('/drain/start', { lanes: lanes ?? 'all', dailyApplyCap }).then((r) => r.data),
  drainStop: (lanes?: DrainLane[]) => api.post<{ stopped: DrainLane[] }>('/drain/stop', { lanes: lanes ?? 'all' }).then((r) => r.data),
  runAutopilot: () => api.post<{ ok: boolean; started: boolean }>('/autopilot/run').then((r) => r.data),
  stopAutopilot: (disable = false) => api.post<{ stopped: boolean; enabled: boolean }>('/autopilot/stop', { disable }).then((r) => r.data),
  enableAutopilot: (enabled: boolean) => api.post<{ enabled: boolean }>('/autopilot/enable', { enabled }).then((r) => r.data),

  // Answer bank
  getAnswerBank: () => api.get<{ question: string; answer: string; source: string; uses: number; options?: string[] }[]>('/answers/bank').then((r) => r.data),
  upsertAnswer: (question: string, answer: string) => api.post('/answers/bank', { question, answer }).then((r) => r.data),
  deleteAnswer: (question: string) => api.delete('/answers/bank', { params: { question } }).then((r) => r.data),

  // Profile
  getProfileResume: () => api.get<string>('/profile/resume').then((r) => r.data),
  updateLinkedInProfile: (data: any) => api.post('/profile/linkedin', data).then((r) => r.data),
  syncGitHub: () => api.post('/profile/github/sync').then((r) => r.data),

  // Follow-ups
  getFollowUps: (params?: Record<string, string | number | undefined>) => api.get('/follow-ups', { params }).then((r) => r.data),
  getPendingFollowUps: () => api.get('/follow-ups/pending').then((r) => r.data),
  updateFollowUpStatus: (id: string, status: string) => api.patch(`/follow-ups/${id}/status`, { status }).then((r) => r.data),
  triggerFollowUps: () => api.post('/follow-ups/trigger').then((r) => r.data),

  // Analytics
  getAnalytics: () => api.get('/applications/analytics').then((r) => r.data),

  // Phone app (Android): what the phone needs to connect, and a test push
  phoneConnectionInfo: () => api.get<{ lan: string[]; port: number; token: string; urls: string[]; apk: { url: string; sizeMb: number; builtAt: string } | null; devices: number; fcm?: { configured: boolean; projectId: string | null; serviceAccountPath: string }; alertTarget?: 'pc' | 'phone' | 'both' }>('/push/connection-info').then((r) => r.data),
  phonePushTest: (alarm = false) => api.post<{ sent: number; skipped?: string }>('/push/test', { alarm }).then((r) => r.data),

  // Settings
  getSettings: () => api.get('/settings').then((r) => r.data),
  updateSettings: (data: any) => api.patch('/settings', data).then((r) => r.data),
};

export default api;
