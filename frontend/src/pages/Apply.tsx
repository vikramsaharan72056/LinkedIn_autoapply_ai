import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import {
  Globe,
  RefreshCw,
  Search,
  Crosshair,
  Brain,
  Sparkles,
  ChevronsUp,
  FileDown,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Check,
  ExternalLink,
  Terminal,
  ShieldAlert,
  Mail,
  Bot,
  Bell,
  Bookmark,
  Rss,
  Clock,
  PenLine,
  MessageSquare,
  Volume2,
  Hand,
  Users,
  Square,
  Power,
  RotateCcw,
  Ban,
} from 'lucide-react';
import { FeedLeadsCard } from '../components/FeedLeadsCard';
import { FinishCard } from '../components/FinishCard';
import { HiristJudgeCard } from '../components/HiristJudgeCard';
import { ResumeSummariesCard } from '../components/ResumeSummariesCard';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { OutreachBlock } from '../components/OutreachBlock';
import { CommandBar } from '../components/CommandBar';
import { usePlatform } from '../lib/platform';
import { apiClient, API_BASE, SOCKET_URL, socketOptions, type Job, type Application, type ScreeningAnswer, type JobAlert, type PendingQuestion, type ActiveAlert, type PostRecord } from '../lib/api';

interface LogLine {
  stage: string;
  status: string;
  timestamp: string;
}

interface ConfirmPayload {
  applicationId: string;
  jobId: string;
  company: string;
  title: string;
  screenshotUrl: string;
  answers: ScreeningAnswer[];
  resumePdf: string;
}

const verdictColor = (v?: string) =>
  v === 'apply' ? 'var(--accent-green)' : v === 'maybe' ? 'var(--accent-yellow)' : v === 'skip' ? 'var(--accent-red)' : 'var(--text-muted)';

const scoreColor = (s?: number) =>
  s === undefined || s === null ? 'var(--text-muted)' : s >= 75 ? 'var(--accent-green)' : s >= 50 ? 'var(--accent-yellow)' : 'var(--accent-red)';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';

export const ApplyPage: React.FC = () => {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { platform, isHirist } = usePlatform();
  const outreachAll = useQuery({ queryKey: ['outreach', 'all'], queryFn: apiClient.outreachList, refetchInterval: 30000, retry: false });
  const outreachWaiting = (outreachAll.data || []).filter((r) => !!r.contact && (r.status === 'draft' || r.status === 'sending')).length;
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  /** The "Resume to verify" list under the autopilot tiles (open by default whenever something waits). */
  const [showAwaiting, setShowAwaiting] = useState(true);
  const [confirm, setConfirm] = useState<ConfirmPayload | null>(null);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [showApplied, setShowApplied] = useState(false);
  const [maxJobs, setMaxJobs] = useState(25);
  const logEnd = useRef<HTMLDivElement>(null);

  const pushLog = (l: LogLine) => setLogs((prev) => [...prev.slice(-299), l]);

  // ---------------------------------------------------------------- data
  const browser = useQuery({ queryKey: ['browser-status'], queryFn: apiClient.getBrowserStatus, refetchInterval: 8000, retry: false });
  const jobs = useQuery({ queryKey: ['li-jobs', showApplied, platform], queryFn: () => apiClient.getLinkedInJobs(showApplied, platform === 'hirist' ? 'hirist' : 'linkedin'), refetchInterval: 10000 });
  const settings = useQuery({ queryKey: ['settings'], queryFn: apiClient.getSettings });
  const applyState = useQuery({ queryKey: ['apply-state'], queryFn: apiClient.getApplyState, refetchInterval: 4000 });
  const autopilot = useQuery({ queryKey: ['autopilot'], queryFn: apiClient.getAutopilotStatus, refetchInterval: (q) => (q.state.data?.running ? 4000 : 15000), retry: false });
  const emailStatus = useQuery({ queryKey: ['email-status'], queryFn: apiClient.getEmailAlertStatus, refetchInterval: 15000, retry: false });
  const emailAlerts = useQuery({ queryKey: ['email-alerts'], queryFn: () => apiClient.getEmailAlerts(8), refetchInterval: 15000, retry: false });

  const activeInList = useMemo(() => jobs.data?.find((j) => j.id === activeJobId) || null, [jobs.data, activeJobId]);
  // The list is one page (newest 200, filtered): a job outside it (an older assessed one, for instance) is fetched on
  // its own so the review panel can still open it from the autopilot list or a direct link.
  const activeJobById = useQuery({ queryKey: ['job-by-id', activeJobId], queryFn: () => apiClient.getJob(activeJobId!), enabled: !!activeJobId && !activeInList && !!jobs.data, retry: false });
  const activeJob: Job | null = activeInList || (activeJobById.data && activeJobById.data.id === activeJobId ? activeJobById.data : null);
  /** Straight to one application's review panel (tailored PDF + "Resume verified"), from the autopilot list. */
  const openForVerification = (jobId: string) => {
    setActiveJobId(jobId);
    setTimeout(() => document.getElementById('review-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const application = useQuery({
    queryKey: ['app-for-job', activeJobId],
    queryFn: () => apiClient.getApplicationForJob(activeJobId!),
    enabled: !!activeJobId && activeJob?.assessmentStatus === 'done',
    retry: false,
  });

  // ---------------------------------------------------------------- socket
  useEffect(() => {
    const socket = io(SOCKET_URL, socketOptions());
    socket.on('hunt:status', (d: LogLine) => pushLog(d));
    socket.on('jobs:scanned', () => qc.invalidateQueries({ queryKey: ['li-jobs'] }));
    socket.on('assessment:received', (d: any) => {
      toast.success(`Assessment for ${d.title} @ ${d.company}: ${Math.round(d.score)} (${d.verdict})`);
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
      setActiveJobId(d.jobId);
    });
    socket.on('apply:confirm_required', (d: ConfirmPayload) => setConfirm(d));
    socket.on('apply:question_required', (d: PendingQuestion) => setQuestion(d));
    socket.on('apply:question_answered', () => setQuestion(null));
    socket.on('post:update', () => qc.invalidateQueries({ queryKey: ['post-today'] }));
    socket.on('alert:raised', () => qc.invalidateQueries({ queryKey: ['alerts-status'] }));
    socket.on('alert:cleared', () => qc.invalidateQueries({ queryKey: ['alerts-status'] }));
    socket.on('session:update', () => { qc.invalidateQueries({ queryKey: ['session-status'] }); qc.invalidateQueries({ queryKey: ['li-jobs'] }); });
    socket.on('email:alerts', () => {
      qc.invalidateQueries({ queryKey: ['email-alerts'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    });
    socket.on('apply:status', (d: any) => {
      if (d.status === 'applied') toast.success(`Applied to ${d.company}`);
      if (d.status === 'failed') toast.error(d.error || 'Application failed');
      if (['applied', 'failed', 'skipped'].includes(d.status)) setConfirm(null);
      // Drop applied/closed jobs from the default list right away (the refetch below confirms it).
      if (d.jobId && (d.jobApplied || d.jobClosed || d.jobDropped)) {
        qc.setQueryData<Job[]>(['li-jobs', false, platform], (old) => (old ? old.filter((j) => j.id !== d.jobId) : old));
        setSelected((prev) => { const n = new Set(prev); n.delete(d.jobId); return n; });
      }
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
      qc.invalidateQueries({ queryKey: ['apply-state'] });
    });
    return () => {
      socket.disconnect();
    };
  }, [qc]);

  useEffect(() => {
    // Scroll the log box only (never the page), and only when the reader is already at its bottom.
    const box = logEnd.current?.parentElement;
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 80) box.scrollTop = box.scrollHeight;
  }, [logs]);

  // ---------------------------------------------------------------- actions
  const connect = useMutation({
    mutationFn: apiClient.connectBrowser,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['browser-status'] }),
    onError: (e) => toast.error(errMsg(e)),
  });

  const notifStatus = useQuery({ queryKey: ['notifications-status'], queryFn: apiClient.notificationsStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const notifRunning = !!notifStatus.data?.running;
  const scanNotifications = useMutation({
    mutationFn: () => apiClient.scanNotifications({ usePage: true }),
    onSuccess: (r) => {
      toast.success(r.started ? 'Reading LinkedIn notifications (Windows toasts + Notifications page)...' : 'A notifications scan is already running.');
      qc.invalidateQueries({ queryKey: ['notifications-status'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const savedStatus = useQuery({ queryKey: ['saved-jobs-status'], queryFn: apiClient.savedJobsStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const savedRunning = !!savedStatus.data?.running;
  const scanSaved = useMutation({
    mutationFn: () => apiClient.scanSavedJobs({}),
    onSuccess: (r) => {
      toast.success(r.started ? 'Reading your LinkedIn saved jobs (Job tracker: Saved + In Progress); the Easy Apply ones are queued for assessment...' : 'A saved-jobs scan is already running.');
      qc.invalidateQueries({ queryKey: ['saved-jobs-status'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const feedStatus = useQuery({ queryKey: ['feed-status'], queryFn: apiClient.feedStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const feedRunning = !!feedStatus.data?.running;
  const scanFeed = useMutation({
    mutationFn: () => apiClient.scanFeed({}),
    onSuccess: (r) => {
      toast.success(r.started ? 'Reading your LinkedIn home feed for hiring posts; linked jobs are imported, the rest land under "Feed leads"...' : 'A feed scan is already running.');
      qc.invalidateQueries({ queryKey: ['feed-status'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const postToday = useQuery({ queryKey: ['post-today'], queryFn: apiClient.postToday, refetchInterval: 30000, retry: false });
  const [postText, setPostText] = useState<string>('');
  const [postEditedFor, setPostEditedFor] = useState<string>('');
  useEffect(() => {
    const p = postToday.data?.today;
    if (p && p.id !== postEditedFor) {
      setPostText(p.text);
      setPostEditedFor(p.id);
    }
  }, [postToday.data, postEditedFor]);
  const postApprove = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => apiClient.postApprove(id, text),
    onSuccess: (r) => {
      if (r.status === 'published') toast.success('Posted on LinkedIn');
      else toast.error(r.error || `Post ${r.status}`);
      qc.invalidateQueries({ queryKey: ['post-today'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const postRescore = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => apiClient.postRescore(id, text),
    onSuccess: (r) => { toast(`Human score ${r.humanScore} (${r.verdict})`); setPostEditedFor(''); qc.invalidateQueries({ queryKey: ['post-today'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const postRegen = useMutation({
    mutationFn: (id: string) => apiClient.postRegenerateImage(id),
    onSuccess: () => { toast('Card image regenerated'); qc.invalidateQueries({ queryKey: ['post-today'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const postMarkPublished = useMutation({
    mutationFn: (id: string) => apiClient.postMarkPublished(id),
    onSuccess: () => { toast.success('Recorded as published'); qc.invalidateQueries({ queryKey: ['post-today'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const postSkip = useMutation({
    mutationFn: (id: string) => apiClient.postSkip(id),
    onSuccess: () => { toast("Today's post skipped"); qc.invalidateQueries({ queryKey: ['post-today'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const alertsStatus = useQuery({ queryKey: ['alerts-status'], queryFn: apiClient.alertsStatus, refetchInterval: 8000, retry: false });
  const sessionStatus = useQuery({ queryKey: ['session-status'], queryFn: apiClient.sessionStatus, refetchInterval: (q) => (q.state.data?.active ? 5000 : 30000), retry: false });
  const ackAlerts = useMutation({
    mutationFn: apiClient.ackAlerts,
    onSuccess: () => { toast.success('Acknowledged. Alerts stopped.'); qc.invalidateQueries({ queryKey: ['alerts-status'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const testAlert = useMutation({ mutationFn: () => apiClient.testAlert(), onSuccess: () => toast('Test alert sent (listen for the chime)'), onError: (e) => toast.error(errMsg(e)) });
  const startSession = useMutation({
    mutationFn: apiClient.startSession,
    onSuccess: (r) => { toast.success(r.started ? 'Session started' : 'A session is already running'); qc.invalidateQueries({ queryKey: ['session-status'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stopSession = useMutation({
    mutationFn: apiClient.stopSession,
    onSuccess: () => { toast('Session will end after the current step'); qc.invalidateQueries({ queryKey: ['session-status'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const hiringStatus = useQuery({ queryKey: ['hiring-status'], queryFn: apiClient.hiringStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 20000), retry: false });
  const hiringRunning = !!hiringStatus.data?.running;
  const scanHiring = useMutation({
    mutationFn: () => apiClient.scanHiringContacts({}),
    onSuccess: (r) => {
      toast.success(r.started ? 'Scanning all hiring contacts in the background; jobs appear in the table as they are found.' : 'A hiring-contacts scan is already running.');
      qc.invalidateQueries({ queryKey: ['hiring-status'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const scan = useMutation({
    mutationFn: () => apiClient.scanLinkedIn({ maxJobs, skipApplied: true, onlyEasyApply: true }),
    onSuccess: (r) => {
      toast.success(`Scanned ${r.scanned} cards, saved ${r.saved} Easy Apply jobs`);
      r.warnings.forEach((w) => pushLog({ stage: 'warning', status: w, timestamp: new Date().toLocaleTimeString() }));
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const captureActive = useMutation({
    mutationFn: () => (isHirist ? apiClient.hiristCaptureActive() : apiClient.captureActiveJob()),
    onSuccess: (j) => {
      toast.success(`Captured ${j.title} @ ${j.company}`);
      setActiveJobId(j.id);
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  // Hirist board: the internal judge replaces the Claude Desktop queue while it is switched on.
  const hiristJudge = useQuery({ queryKey: ['hirist-judge'], queryFn: apiClient.hiristJudgeStatus, enabled: isHirist, refetchInterval: 20000, retry: false });
  const judgeNow = useMutation({
    mutationFn: () => apiClient.hiristJudgeRun(),
    onSuccess: (r) => {
      toast.success(r.judged ? `Judged ${r.judged}: ${r.inScope} in scope, ${r.outOfScope} dropped as out of scope.` : 'Nothing waiting for a verdict.');
      qc.invalidateQueries({ queryKey: ['hirist-judge'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const queue = useMutation({
    mutationFn: (ids: string[]) => apiClient.queueAssessment(ids),
    onSuccess: (r) => {
      toast.success(`${r.length} job(s) queued for Claude Desktop. Ask Claude: "Assess my pending AutoApply jobs".`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const queueFirst = useMutation({
    mutationFn: (ids: string[]) => apiClient.queueAssessment(ids, true),
    onSuccess: (r) => {
      toast.success(`${r.length} job(s) moved to the top of the Claude Desktop queue.`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const prioritize = useMutation({
    mutationFn: ({ ids, first }: { ids: string[]; first: boolean }) => apiClient.prioritizeAssessment(ids, first),
    onSuccess: (r, v) => {
      toast.success(v.first ? `${r.length} job(s) moved to the top of the Claude Desktop queue.` : 'Back in normal queue order.');
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const assessApi = useMutation({
    mutationFn: (id: string) => apiClient.runApiAssessment(id),
    onSuccess: () => {
      toast.success('Queued for Claude Desktop. In Claude Desktop, ask: "Assess the pending AutoApply jobs".', { duration: 6000 });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const skip = useMutation({
    mutationFn: (id: string) => apiClient.skipAssessment(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['li-jobs'] }),
  });

  const hiristStatus = useQuery({ queryKey: ['hirist-status'], queryFn: apiClient.hiristStatus, refetchInterval: (q) => (q.state.data?.scanning ? 4000 : 30000), retry: false });
  const hiristScanning = !!hiristStatus.data?.scanning;
  const scanHirist = useMutation({
    mutationFn: () => apiClient.scanHirist({}),
    onSuccess: (r) => {
      toast.success(r.started ? 'Scanning the Hirist feed in the background; jobs appear in the table as they are read.' : 'A Hirist scan is already running.');
      qc.invalidateQueries({ queryKey: ['hirist-status'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const openInChrome = useMutation({
    mutationFn: (id: string) => {
      const j = jobs.data?.find((x) => x.id === id);
      return j?.platform === 'hirist' ? apiClient.hiristOpenJob(id) : apiClient.openJobInChrome(id);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const verifyResume = useMutation({
    mutationFn: ({ id, verified }: { id: string; verified: boolean }) => apiClient.verifyResume(id, verified),
    onSuccess: (r) => {
      if (!r.resumeVerifiedAt) toast.success('Verification withdrawn.');
      else if (r.autoApply?.started) toast.success('Resume verified. Applying now in LinkedIn...');
      else if (r.autoApply?.queued) toast.success(`Resume verified. It applies as soon as the engine is free (position ${r.autoApply.position || 1}).`);
      else toast.success(`Resume verified.${r.autoApply?.reason ? ` Not started: ${r.autoApply.reason}.` : ''}`);
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
      qc.invalidateQueries({ queryKey: ['autopilot'] });
      qc.invalidateQueries({ queryKey: ['apply-state'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.message || e.message),
  });
  const startApply = useMutation({
    mutationFn: (applicationId: string) => apiClient.startApply(applicationId),
    onSuccess: (r) => {
      if (r.success) toast.success(`Submitted (${r.steps} steps, confirmed by LinkedIn)`);
      else toast.error(r.error || 'Did not complete');
      setConfirm(null);
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const confirmApply = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'submit' | 'cancel' }) => apiClient.confirmApply(id, action),
    onSuccess: (_r, v) => {
      toast(v.action === 'submit' ? 'Submitting...' : 'Cancelled');
      setConfirm(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['autopilot'] });
    qc.invalidateQueries({ queryKey: ['li-jobs'] });
    qc.invalidateQueries({ queryKey: ['app-for-job'] });
    qc.invalidateQueries({ queryKey: ['apply-state'] });
  };
  const stopAutopilot = useMutation({
    mutationFn: (disable: boolean) => apiClient.stopAutopilot(disable),
    onSuccess: (r, disable) => {
      toast(r.stopped ? 'Stopping the current cycle...' : disable ? 'Autopilot switched off' : 'Nothing was running');
      invalidateAll();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const enableAutopilot = useMutation({
    mutationFn: (enabled: boolean) => apiClient.enableAutopilot(enabled),
    onSuccess: (r) => { toast.success(r.enabled ? 'Autopilot on' : 'Autopilot off'); invalidateAll(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stopApply = useMutation({
    mutationFn: apiClient.stopApply,
    onSuccess: (r) => { toast(r.stopped ? 'Stopping the Easy Apply run...' : 'No run in progress'); invalidateAll(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const resetApply = useMutation({
    mutationFn: (applicationId: string) => apiClient.resetApply(applicationId),
    onSuccess: () => { toast.success('Application reset; you can apply again'); invalidateAll(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const dropJob = useMutation({
    mutationFn: (jobId: string) => apiClient.dropJob(jobId),
    onSuccess: (r, jobId) => {
      toast.success(`Dropped ${r.job.company}${r.stopped ? ' (run stopped)' : r.dequeued ? ' (removed from the queue)' : ''}. It stays under "show skipped".`);
      qc.setQueryData<Job[]>(['li-jobs', false, platform], (old) => (old ? old.filter((j) => j.id !== jobId) : old));
      setSelected((prev) => { const n = new Set(prev); n.delete(jobId); return n; });
      setActiveJobId((cur) => (cur === jobId ? null : cur));
      invalidateAll();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const runAutopilot = useMutation({
    mutationFn: apiClient.runAutopilot,
    onSuccess: () => {
      toast.success('Autopilot cycle started. Progress shows in the console below.');
      qc.invalidateQueries({ queryKey: ['autopilot'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
      qc.invalidateQueries({ queryKey: ['app-for-job'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const checkEmail = useMutation({
    mutationFn: apiClient.checkEmailNow,
    onSuccess: (r) => {
      toast.success(`Mailbox: ${r.newAlerts} new alert(s), ${r.processed} processed`);
      r.errors.forEach((e) => toast.error(e));
      qc.invalidateQueries({ queryKey: ['email-alerts'] });
      qc.invalidateQueries({ queryKey: ['email-status'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const processAlert = useMutation({
    mutationFn: (id: string) => apiClient.processEmailAlert(id),
    onSuccess: (a) => {
      toast.success(`Processed "${a.subject}": ${a.jobsFound} job(s)`);
      qc.invalidateQueries({ queryKey: ['email-alerts'] });
      qc.invalidateQueries({ queryKey: ['li-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  useEffect(() => {
    const pq = applyState.data?.pendingQuestion;
    if (pq && (!question || question.id !== pq.id)) setQuestion(pq);
    if (!pq && question && applyState.data && !applyState.data.running) setQuestion(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyState.data]);

  const answerQuestion = useMutation({
    mutationFn: ({ applicationId, questionId, answer }: { applicationId: string; questionId: string; answer: string | null }) => apiClient.answerQuestion(applicationId, questionId, answer),
    onSuccess: (r, v) => {
      if (!r.ok) toast.error(r.error || 'Could not deliver the answer');
      else toast.success(v.answer ? 'Answer sent to the form' : 'Skipped; the engine will use its default');
      setQuestion(null);
      qc.invalidateQueries({ queryKey: ['apply-state'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const sortedJobs = useMemo(
    () =>
      [...(jobs.data || [])].sort((a, b) => {
        const order = (j: Job) => (j.assessmentStatus === 'done' ? 0 : j.assessmentStatus === 'pending' ? 1 : 2);
        if (order(a) !== order(b)) return order(a) - order(b);
        if ((b.assessPriority || 0) !== (a.assessPriority || 0)) return (b.assessPriority || 0) - (a.assessPriority || 0);
        return (b.assessmentScore ?? b.preScore ?? 0) - (a.assessmentScore ?? a.preScore ?? 0);
      }),
    [jobs.data],
  );

  const selectableIds = useMemo(() => sortedJobs.filter((j) => !j.alreadyApplied && !j.isClosed).map((j) => j.id), [sortedJobs]);
  /** Unassessed Easy Apply jobs in the list, best pre-score first: what "Queue top 10" / "Queue all" send to Claude Desktop. */
  const queueableIds = useMemo(
    () =>
      sortedJobs
        .filter((j) => j.assessmentStatus === 'none' && j.isEasyApply && !j.alreadyApplied && !j.isClosed)
        .sort((a, b) => (b.preScore ?? 0) - (a.preScore ?? 0))
        .map((j) => j.id),
    [sortedJobs],
  );

  const mode = settings.data?.assessment?.mode || 'claude-desktop';
  const connected = !!browser.data?.connected;
  const hasLinkedIn = !!browser.data?.linkedinTabUrl;
  const busy = scan.isPending || scanHiring.isPending || hiringRunning || notifRunning || savedRunning || feedRunning || captureActive.isPending || startApply.isPending || !!applyState.data?.running;

  // ---------------------------------------------------------------- render
  const activeAlerts: ActiveAlert[] = alertsStatus.data?.active || [];
  const sess = sessionStatus.data;
  const fmtClock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-');
  const minutesLeft = sess?.endsAt ? Math.max(0, Math.round((new Date(sess.endsAt).getTime() - Date.now()) / 60000)) : 0;

  return (
    <div className="page-wrapper animate-fadeIn">
      {activeAlerts.length > 0 && (
        <div className="aa-alert-banner">
          <Volume2 size={18} />
          <div style={{ flex: 1 }}>
            {activeAlerts.map((a) => (
              <div key={a.id} style={{ fontSize: '13px', fontWeight: 600 }}>{a.text}</div>
            ))}
          </div>
          <button className="btn btn-sm" style={{ background: '#fff', color: '#991b1b', fontWeight: 700 }} onClick={() => ackAlerts.mutate()} disabled={ackAlerts.isPending}>
            <Hand size={14} /> I'm here
          </button>
        </div>
      )}
      <CommandBar />
      <div className="page-header">
        <div>
          <h2 className="page-title">{isHirist ? 'Hirist' : 'LinkedIn Easy Apply'}</h2>
          <p className="page-subtitle">
            {isHirist
              ? 'Read your Hirist feed in the AutoApply Chrome, assess the jobs with Claude against your master resume, generate a tailored PDF, answer the recruiter questions, submit.'
              : 'Pick jobs from the LinkedIn app or tab you have open, assess them with Claude against your master resume, generate a tailored PDF, answer the wizard, submit.'}
          </p>
        </div>
        <div className="page-actions">
          <button className="btn btn-secondary" onClick={() => captureActive.mutate()} disabled={(isHirist ? !hiristStatus.data?.connected : !connected) || busy} title={isHirist ? 'Save the job open in the Hirist tab of the AutoApply Chrome' : 'Save the job open in the LinkedIn app'}>
            <Crosshair size={16} /> Capture open job
          </button>
          {!isHirist && (
          <button className="btn btn-primary" onClick={() => scan.mutate()} disabled={!connected || busy}>
            {scan.isPending ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
            Scan job list
          </button>
          )}
          {isHirist && (
          <button
            className="btn btn-primary"
            onClick={() => scanHirist.mutate()}
            disabled={scanHirist.isPending || hiristScanning || !hiristStatus.data?.connected}
            title={hiristStatus.data?.connected ? (hiristStatus.data?.loggedIn === false ? 'Log in to Hirist in the AutoApply Chrome first' : 'Read the Hirist feed (hirist.tech, recommended jobs) in the AutoApply Chrome and import new jobs') : hiristStatus.data?.error || 'Start the AutoApply Chrome: scripts/start-chrome.ps1 -Url https://www.hirist.tech/'}
          >
            {scanHirist.isPending || hiristScanning ? <Loader2 size={16} className="spin" /> : <Globe size={16} />}
            {hiristScanning ? 'Scanning Hirist...' : `Scan Hirist feed${hiristStatus.data?.connected ? (hiristStatus.data?.loggedIn === false ? ' (log in first)' : '') : ' (Chrome off)'}`}
          </button>
          )}
          {!isHirist && (<>
          <button className="btn btn-secondary" onClick={() => scanHiring.mutate()} disabled={!connected || busy || scanHiring.isPending || hiringRunning} title='My Network > "People who are hiring for your role": visits every contact and imports the jobs behind their Hiring banners'>
            {scanHiring.isPending || hiringRunning ? <Loader2 size={16} className="spin" /> : <Users size={16} />}
            {hiringRunning && hiringStatus.data?.progress
              ? `Hiring contacts: ${hiringStatus.data.progress.profilesVisited}/${hiringStatus.data.progress.profilesSeen - hiringStatus.data.progress.profilesSkipped} new, ${hiringStatus.data.progress.saved} jobs`
              : `Scan new hiring contacts${hiringStatus.data?.history?.contacts ? ` (${hiringStatus.data.history.contacts} checked)` : ''}`}
          </button>
          <button className="btn btn-secondary" onClick={() => scanNotifications.mutate()} disabled={!connected || busy || scanNotifications.isPending || notifRunning} title="Read the LinkedIn app's Windows notifications and its Notifications page; import the jobs they point to">
            {scanNotifications.isPending || notifRunning ? <Loader2 size={16} className="spin" /> : <Bell size={16} />}
            {notifRunning && notifStatus.data?.progress ? `Notifications: ${notifStatus.data.progress.saved} jobs` : `Scan notifications${notifStatus.data?.notificationsSeen ? ` (${notifStatus.data.notificationsSeen} seen)` : ''}`}
          </button>
          <button className="btn btn-secondary" onClick={() => scanSaved.mutate()} disabled={!connected || busy || scanSaved.isPending || savedRunning} title={savedStatus.data?.lastSummary ? `Last run: ${savedStatus.data.lastSummary}` : "Your LinkedIn Saved jobs and In Progress drafts (the app's Job tracker): import them and queue the Easy Apply ones for assessment"}>
            {scanSaved.isPending || savedRunning ? <Loader2 size={16} className="spin" /> : <Bookmark size={16} />}
            {savedRunning && savedStatus.data?.progress ? `Saved jobs: ${savedStatus.data.progress.saved} imported` : 'Scan saved jobs'}
          </button>
          <button className="btn btn-secondary" onClick={() => scanFeed.mutate()} disabled={!connected || busy || scanFeed.isPending || feedRunning} title={feedStatus.data?.lastSummary ? `Last run: ${feedStatus.data.lastSummary}` : 'Read your LinkedIn home feed: hiring posts that link a job are imported, the others become leads (author, email, link) below the jobs list'}>
            {scanFeed.isPending || feedRunning ? <Loader2 size={16} className="spin" /> : <Rss size={16} />}
            {feedRunning && feedStatus.data?.progress ? `Feed: ${feedStatus.data.progress.postsSeen} posts, ${feedStatus.data.progress.hiringPosts} hiring` : `Scan feed${feedStatus.data?.leads?.new ? ` (${feedStatus.data.leads.new} leads)` : ''}`}
          </button>
          <button className="btn btn-secondary" onClick={() => navigate('/outreach')} title="Every HR message in one place: drafts waiting for your Send, missing contacts, sent">
            <MessageSquare size={16} /> HR messages{outreachWaiting ? ` (${outreachWaiting} waiting)` : ''}
          </button>
          </>)}
        </div>
      </div>

      {/* Step 1: the browser that holds the platform */}
      {isHirist && (
        <div className="card" style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <Globe size={22} color={hiristStatus.data?.connected ? (hiristStatus.data?.loggedIn === false ? 'var(--accent-yellow)' : 'var(--accent-green)') : 'var(--accent-red)'} />
          <div style={{ flex: 1, minWidth: '260px' }}>
            <div style={{ fontWeight: 600, fontSize: '14px' }}>
              {hiristStatus.data?.connected ? 'Connected to the AutoApply Chrome (Hirist)' : 'AutoApply Chrome for Hirist not running'}
              <span style={{ color: 'var(--text-muted)', fontWeight: 400, marginLeft: '8px', fontFamily: 'JetBrains Mono', fontSize: '11px' }}>{hiristStatus.data?.tabUrl || ''}</span>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              {hiristStatus.data?.connected
                ? hiristStatus.data?.loggedIn === false
                  ? 'Not logged in to Hirist: log in once in that Chrome window; the session is kept.'
                  : `Logged in.${hiristStatus.data?.lastSummary ? ` Last scan: ${hiristStatus.data.lastSummary}.` : ''}${hiristStatus.data?.apply?.running ? ' Applying now.' : ''}`
                : hiristStatus.data?.error || 'Run scripts/start-chrome.ps1 -Url https://www.hirist.tech/ (or scripts/start-all.ps1), then log in to Hirist there.'}
            </div>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => qc.invalidateQueries({ queryKey: ['hirist-status'] })}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      )}
      {!isHirist && (
      <div className="card" style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <Globe size={22} color={connected ? 'var(--accent-green)' : 'var(--accent-red)'} />
        <div style={{ flex: 1, minWidth: '260px' }}>
          <div style={{ fontWeight: 600, fontSize: '14px' }}>
            {connected
              ? browser.data?.kind === 'linkedin-app'
                ? 'Connected to the LinkedIn Windows app'
                : `Connected to your ${browser.data?.kind === 'edge' ? 'Edge' : 'Chrome'}`
              : 'LinkedIn app / Chrome not connected'}
            <span style={{ color: 'var(--text-muted)', fontWeight: 400, marginLeft: '8px', fontFamily: 'JetBrains Mono', fontSize: '11px' }}>
              {browser.data?.cdpUrl}
            </span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
            {connected
              ? hasLinkedIn
                ? `LinkedIn view: ${browser.data?.linkedinTabTitle || browser.data?.linkedinTabUrl} ${browser.data?.loggedIn ? '(logged in)' : '(NOT logged in)'}`
                : 'No LinkedIn page open. Open Jobs in the connected app or window.'
              : browser.data?.error || 'Run scripts/start-linkedin-app.ps1 (LinkedIn app) or scripts/start-chrome.ps1 (Chrome), then open Jobs.'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Max jobs{' '}
            <input className="form-input" type="number" min={1} max={100} value={maxJobs} onChange={(e) => setMaxJobs(parseInt(e.target.value || '25', 10))} style={{ width: '70px', padding: '6px 8px', display: 'inline-block' }} />
          </label>
          <button className="btn btn-secondary btn-sm" onClick={() => connect.mutate()} disabled={connect.isPending}>
            <RefreshCw size={14} className={connect.isPending ? 'spin' : ''} /> {connected ? 'Refresh' : 'Connect'}
          </button>
        </div>
      </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(360px, 1fr)', gap: '12px', alignItems: 'start' }}>
        {/* Step 2: Jobs */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 }}>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px', flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Brain size={18} color="var(--brand-light)" /> {isHirist ? 'Hirist jobs' : 'Scanned jobs'}
                <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>({sortedJobs.length})</span>
              </h3>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <label style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input type="checkbox" checked={showApplied} onChange={(e) => setShowApplied(e.target.checked)} /> {isHirist ? 'show applied / closed / skipped' : 'show applied / closed / skipped / non-Easy Apply'}
                </label>
                {isHirist && hiristJudge.data?.enabled ? (
                  <button className="btn btn-primary btn-sm" disabled={judgeNow.isPending || !!hiristJudge.data?.running} onClick={() => judgeNow.mutate()} title="Hirist jobs are judged by the internal rules (MERN or Python/AI in scope), not by Claude Desktop">
                    {judgeNow.isPending ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Judge now{hiristJudge.data?.waiting ? ` (${hiristJudge.data.waiting} waiting)` : ''}
                  </button>
                ) : mode === 'claude-desktop' ? (
                  <>
                    <button className="btn btn-primary btn-sm" disabled={selected.size === 0 || queue.isPending} onClick={() => queue.mutate([...selected])}>
                      <Sparkles size={14} /> Queue {selected.size || ''} for Claude Desktop
                    </button>
                    <button className="btn btn-secondary btn-sm" disabled={selected.size === 0 || queueFirst.isPending} onClick={() => queueFirst.mutate([...selected])} title="Queue the selected jobs at the top of the list Claude Desktop reads">
                      {queueFirst.isPending ? <Loader2 size={14} className="spin" /> : <ChevronsUp size={14} />} Assess first
                    </button>
                    <button className="btn btn-secondary btn-sm" disabled={queue.isPending || queueableIds.length === 0} onClick={() => queue.mutate(queueableIds.slice(0, 10))} title="Queue the 10 best unassessed Easy Apply jobs in this list (by pre-score), no ticking needed">
                      <Sparkles size={14} /> Queue top 10
                    </button>
                    <button className="btn btn-secondary btn-sm" disabled={queue.isPending || queueableIds.length === 0} onClick={() => queue.mutate(queueableIds)} title="Queue every unassessed Easy Apply job in this list">
                      <Sparkles size={14} /> Queue all ({queueableIds.length})
                    </button>
                  </>
                ) : (
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={selected.size === 0 || assessApi.isPending}
                    onClick={async () => {
                      for (const id of selected) await assessApi.mutateAsync(id);
                      setSelected(new Set());
                    }}
                  >
                    {assessApi.isPending ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Queue {selected.size || ''} for Claude Desktop
                  </button>
                )}
              </div>
            </div>

            {jobs.isLoading ? (
              <div className="skeleton" style={{ height: '200px' }} />
            ) : sortedJobs.length === 0 ? (
              <div className="empty-state">
                <div className="empty-state-icon">🔍</div>
                <h3>No jobs scanned yet</h3>
                <p>Open a LinkedIn Jobs search in the connected LinkedIn app or Chrome and click "Scan job list", or open one job and "Capture open job".</p>
              </div>
            ) : (
              <div className="table-container" style={{ maxHeight: '560px', overflow: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '28px' }}>
                        <input
                          type="checkbox"
                          title="Select all listed jobs"
                          checked={selectableIds.length > 0 && selectableIds.every((id) => selected.has(id))}
                          onChange={(e) => setSelected(e.target.checked ? new Set(selectableIds) : new Set())}
                        />
                      </th>
                      <th>Job</th>
                      <th>Pre</th>
                      <th>Claude</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedJobs.map((j) => (
                      <tr
                        key={j.id}
                        onClick={() => setActiveJobId(j.id)}
                        style={{ cursor: 'pointer', background: j.id === activeJobId ? 'var(--bg-card-hover)' : undefined }}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selected.has(j.id)} onChange={() => toggle(j.id)} disabled={j.alreadyApplied} />
                        </td>
                        <td>
                          <div className="td-role" style={{ fontSize: '13px' }}>{j.title}</div>
                          <div className="td-company" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                            {j.source === 'email' && <span className="aa-chip" style={{ color: 'var(--accent-blue)' }}>email</span>}
                            {j.platform === 'hirist' && <span className="aa-chip" style={{ color: '#f59e0b' }} title="From hirist.tech (applied in the AutoApply Chrome)">hirist</span>}
                            {j.guardRisk === 'high' && <span className="aa-chip" style={{ color: 'var(--accent-red)' }} title={`Posting guard: instruction-like text aimed at the screening model. Autopilot does not queue it; queue by hand if you still want it assessed.\n${(j.guardFindings || []).join('\n')}`}>⚠ injection</span>}
                            {j.source === 'network' && <span className="aa-chip" style={{ color: '#a78bfa' }}>network</span>}
                            {j.source === 'notification' && <span className="aa-chip" style={{ color: '#f59e0b' }}>notification</span>}
                            {j.company} · {j.location} {j.applicantsText ? `· ${j.applicantsText}` : ''}
                            {!j.jdText && <span style={{ color: 'var(--accent-yellow)' }}> · details pending</span>}
                          </div>
                        </td>
                        <td>
                          <span title={(j.preScoreReasons || []).join('\n')} style={{ fontWeight: 700, color: scoreColor(j.preScore) }}>
                            {j.preScore ?? '-'}
                          </span>
                        </td>
                        <td>
                          {j.assessmentStatus === 'done' ? (
                            <span style={{ fontWeight: 700, color: scoreColor(j.assessmentScore) }}>
                              {j.assessmentScore} <span style={{ fontSize: '10px', color: verdictColor(j.assessmentVerdict), textTransform: 'uppercase' }}>{j.assessmentVerdict}</span>
                            </span>
                          ) : j.assessmentStatus === 'pending' ? (
                            <span className="badge badge-pending" title={j.assessPriority ? 'At the top of the Claude Desktop queue' : 'Queued for Claude Desktop, in pre-score order'}>{j.assessPriority ? 'first' : 'queued'}</span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>-</span>
                          )}
                        </td>
                        <td>
                          {j.isClosed ? (
                            <span className="badge badge-rejected">closed</span>
                          ) : j.alreadyApplied ? (
                            <span className="badge badge-applied">applied</span>
                          ) : !j.jdText ? (
                            <span className="badge badge-pending">unknown</span>
                          ) : !j.isEasyApply ? (
                            <span className="badge badge-rejected">no easy apply</span>
                          ) : (
                            <span className="badge badge-viewed">{j.platform === 'hirist' ? 'apply on hirist' : 'easy apply'}</span>
                          )}
                        </td>
                        <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                          <button className="btn btn-ghost btn-sm" title={isHirist ? 'Open in the AutoApply Chrome' : 'Open in LinkedIn'} onClick={() => openInChrome.mutate(j.id)}>
                            <ExternalLink size={14} />
                          </button>
                          {!j.alreadyApplied && !j.isClosed && j.assessmentStatus !== 'pending' && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title={j.assessmentStatus === 'done' ? 'Send to Claude Desktop again for a fresh assessment' : 'Send this job to Claude Desktop for assessment'}
                              onClick={() => queue.mutate([j.id])}
                              disabled={queue.isPending}
                              style={{ color: 'var(--brand-light)' }}
                            >
                              <Sparkles size={14} />
                            </button>
                          )}
                          {mode === 'claude-desktop' && !j.alreadyApplied && !j.isClosed && j.assessmentStatus !== 'done' && (
                            <button
                              className="btn btn-ghost btn-sm"
                              title={j.assessPriority ? 'Back to normal queue order' : 'Assess first: queue it at the top of the list Claude Desktop reads'}
                              onClick={() => prioritize.mutate({ ids: [j.id], first: !j.assessPriority })}
                              style={j.assessPriority ? { color: 'var(--brand-light)' } : undefined}
                            >
                              <ChevronsUp size={14} />
                            </button>
                          )}
                          {j.assessmentStatus === 'pending' && (
                            <button className="btn btn-ghost btn-sm" title="Skip" onClick={() => skip.mutate(j.id)}>
                              <X size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {mode === 'claude-desktop' && sortedJobs.some((j) => j.assessmentStatus === 'pending') && (
              <div style={{ marginTop: '12px', padding: '12px 14px', borderRadius: 'var(--radius-sm)', background: 'rgba(99,102,241,0.08)', border: '1px solid var(--border-active)', fontSize: '12px', color: 'var(--text-secondary)' }}>
                <b style={{ color: 'var(--brand-light)' }}>Claude Desktop:</b> jobs are queued. In Claude Desktop say
                <code style={{ margin: '0 6px', color: 'var(--text-primary)' }}>Assess my pending AutoApply jobs, 10 at a time</code>
                and the results will appear here.
              </div>
            )}
          </div>
          {!isHirist && (<>
          <FeedLeadsCard />
          {/* Email alerts */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <Mail size={16} color={emailStatus.data?.enabled && emailStatus.data?.configured ? 'var(--accent-green)' : 'var(--text-muted)'} />
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>LinkedIn email alerts</span>
              <button className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => checkEmail.mutate()} disabled={checkEmail.isPending || !emailStatus.data?.configured}>
                {checkEmail.isPending ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check now
              </button>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
              {!emailStatus.data?.configured
                ? 'Not configured. Set EMAIL_USER and EMAIL_APP_PASSWORD in backend/.env, then enable in Settings.'
                : !emailStatus.data?.enabled
                  ? `Configured for ${emailStatus.data?.user}. Watching is off (enable in Settings) but "Check now" works.`
                  : `Watching ${emailStatus.data?.user} every ${emailStatus.data?.pollMinutes} min. ${emailStatus.data?.lastResult ? `Last: ${emailStatus.data.lastResult}` : ''}${emailStatus.data?.nextCheckInSec !== undefined ? ` Next in ${Math.round((emailStatus.data.nextCheckInSec || 0) / 60)} min.` : ''}`}
            </div>
            {(emailAlerts.data || []).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflow: 'auto' }}>
                {(emailAlerts.data || []).map((a: JobAlert) => (
                  <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', padding: '6px 8px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
                    <span className={`badge badge-${a.status === 'processed' ? 'applied' : a.status === 'failed' ? 'rejected' : 'pending'}`}>{a.status.replace('_', ' ')}</span>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.error || a.subject}>{a.subject}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{a.jobIds.length} links · {a.jobsFound} saved</span>
                    <button className="btn btn-ghost btn-sm" title="Re-process" onClick={() => processAlert.mutate(a.id)} disabled={processAlert.isPending}>
                      <RefreshCw size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          </>)}
        </div>

        {/* Step 3-5: Review and apply */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="card" id="review-panel">
            {!activeJob ? (
              <div className="empty-state" style={{ padding: '24px 0' }}>
                <div className="empty-state-icon">👈</div>
                <h3>Select a job</h3>
                <p>Pick a scanned job to see Claude's assessment, the tailored resume and the answers.</p>
              </div>
            ) : (
              <>
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontSize: '15px', fontWeight: 700 }}>{activeJob.title}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {activeJob.company} · {activeJob.location} · {activeJob.postedText}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{(activeJob.preScoreReasons || []).join(' · ')}</div>
                </div>

                {activeJob.assessmentStatus !== 'done' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                      {activeJob.assessmentStatus === 'pending'
                        ? `Queued. Waiting for Claude Desktop to submit the assessment.${activeJob.assessmentScore != null ? ` Its previous assessment (${activeJob.assessmentScore}, ${activeJob.assessmentVerdict}) is on hold until the fresh one lands.` : ''}`
                        : activeJob.assessmentStatus === 'skipped'
                          ? `Skipped.${activeJob.assessmentScore != null ? ` Its previous assessment (${activeJob.assessmentScore}, ${activeJob.assessmentVerdict}) is on hold.` : ''} Queue it again to assess it.`
                          : 'Not assessed yet.'}
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {activeJob.assessmentStatus !== 'pending' && (
                        <button className="btn btn-primary btn-sm" onClick={() => queue.mutate([activeJob.id])} disabled={queue.isPending}>
                          {queue.isPending ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Queue for Claude Desktop
                        </button>
                      )}
                    </div>
                    <details>
                      <summary style={{ fontSize: '12px', cursor: 'pointer', color: 'var(--text-muted)' }}>Job description</summary>
                      <div className="cover-letter-box" style={{ maxHeight: '260px', overflow: 'auto', fontSize: '12px', whiteSpace: 'pre-wrap' }}>{activeJob.jdText}</div>
                    </details>
                  </div>
                ) : (
                  <AssessmentPanel
                    job={activeJob}
                    application={application.data || null}
                    onApply={() => application.data && startApply.mutate(application.data.id)}
                    applying={startApply.isPending || !!applyState.data?.running}
                    onReassess={() => assessApi.mutate(activeJob.id)}
                    onStop={() => stopApply.mutate()}
                    onReset={() => application.data && resetApply.mutate(application.data.id)}
                    onDrop={() => dropJob.mutate(activeJob.id)}
                    engineBusyWithThis={!!applyState.data?.running && applyState.data?.applicationId === application.data?.id}
                    onVerifyResume={(verified) => application.data && verifyResume.mutate({ id: application.data.id, verified })}
                    verifying={verifyResume.isPending}
                  />
                )}
              </>
            )}
          </div>

          {/* Session scheduler */}
          {!isHirist && (<>
          <div className="card" style={sess?.active ? { borderColor: 'var(--accent-yellow)' } : undefined}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Clock size={16} color={sess?.enabled ? 'var(--accent-green)' : 'var(--text-muted)'} />
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Sessions</span>
              <span className={`badge ${sess?.active ? 'badge-applied' : sess?.enabled ? 'badge-pending' : 'badge-rejected'}`}>{sess?.active ? `running: ${sess.phase}` : sess?.enabled ? 'scheduled' : 'off'}</span>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                {sess?.active ? (
                  <button className="btn btn-danger btn-sm" onClick={() => stopSession.mutate()} disabled={stopSession.isPending}><Square size={14} /> End session</button>
                ) : (
                  <button className="btn btn-secondary btn-sm" onClick={() => startSession.mutate()} disabled={startSession.isPending}><Sparkles size={14} /> Start session now</button>
                )}
                <button className="btn btn-ghost btn-sm" title="Speak a test alert" onClick={() => testAlert.mutate()} disabled={testAlert.isPending}><Volume2 size={14} /></button>
              </div>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {sess?.active
                ? `Started ${fmtClock(sess.startedAt)}, ends ${fmtClock(sess.endsAt)} (${minutesLeft} min left). Phase: ${sess.phase}.`
                : sess?.enabled
                  ? `Every ${sess.everyHours} h for ${sess.windowMinutes} min. Next: ${sess.inQuietHours ? 'after quiet hours' : fmtClock(sess.nextAt)}.`
                  : 'Off. Enable in Settings > Sessions, or start one now.'}
              {sess?.lastSummary && (
                <span>
                  {' '}Last: {sess.lastSummary.jobsAfter - sess.lastSummary.jobsBefore} new jobs, {sess.lastSummary.queuedForDesktop} for Desktop, {sess.lastSummary.appliedAfter - sess.lastSummary.appliedBefore} applied.
                </span>
              )}
            </div>
            {sess?.active && (sess.log || []).length > 0 && (
              <div style={{ marginTop: '6px', fontSize: '11px', color: 'var(--text-muted)', maxHeight: '70px', overflow: 'auto' }}>
                {sess.log.slice(-4).map((l, i) => (
                  <div key={i}>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {l.message}</div>
                ))}
              </div>
            )}
          </div>

          {/* Today's LinkedIn post */}
          {(() => {
            const p: PostRecord | null | undefined = postToday.data?.today;
            const busyPost = postApprove.isPending || p?.status === 'publishing';
            const color = p ? (p.verdict === 'PASS' ? 'var(--accent-green)' : p.verdict === 'REVIEW' ? 'var(--accent-yellow)' : 'var(--accent-red)') : 'var(--text-muted)';
            return (
              <div className="card" style={p && (p.status === 'draft' || p.status === 'needs_input' || p.status === 'needs_rewrite') ? { borderColor: 'var(--accent-yellow)' } : undefined}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <PenLine size={16} color={p ? color : 'var(--text-muted)'} />
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Today's post</span>
                  {p && <span className={`badge ${p.status === 'published' ? 'badge-applied' : p.status === 'failed' || p.status === 'skipped' ? 'badge-rejected' : 'badge-pending'}`}>{p.status.replace(/_/g, ' ')}</span>}
                  {p && <span style={{ fontSize: '11px', color }}>human score {p.humanScore} {p.verdict}{p.hookName ? ` · ${p.hookName}` : ''}{p.type ? ` · ${p.type}` : ''}</span>}
                </div>
                {!p ? (
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Not written yet. The morning session asks Claude Desktop for it; or ask Claude Desktop now: "Write today's LinkedIn post".</div>
                ) : (
                  <>
                    <textarea
                      className="form-input"
                      rows={9}
                      value={postText}
                      onChange={(e) => setPostText(e.target.value)}
                      readOnly={p.status === 'published' || busyPost}
                      style={{ fontSize: '12px', lineHeight: 1.4, fontFamily: 'inherit' }}
                    />
                    {p.imageUrl && (
                      <img src={`${API_BASE}${p.imageUrl}`} alt="Post card" style={{ width: '100%', maxWidth: '420px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', marginTop: '8px' }} />
                    )}
                    {p.flags.length > 0 && p.status !== 'published' && (
                      <div style={{ fontSize: '11px', color: 'var(--accent-yellow)', marginTop: '4px' }}>{p.flags.slice(0, 3).join(' · ')}</div>
                    )}
                    {p.error && <div style={{ fontSize: '11px', color: 'var(--accent-red)', marginTop: '4px' }}>{p.error}</div>}
                    {p.trace && p.trace.length > 0 && (
                      <details open={p.status === 'failed' || p.status === 'publishing'} style={{ marginTop: '6px' }}>
                        <summary style={{ fontSize: '11px', cursor: 'pointer', color: 'var(--text-muted)' }}>
                          Publish trace: attempt {p.attempts}, {p.trace.length} step{p.trace.length === 1 ? '' : 's'}{p.status === 'publishing' ? ', running' : ''}
                        </summary>
                        <div style={{ fontSize: '11px', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          {p.trace.map((s, i) => (
                            <div key={i} style={{ color: s.ok ? 'var(--text-secondary)' : 'var(--accent-red)' }}>
                              <span style={{ color: 'var(--text-muted)' }}>{new Date(s.at).toLocaleTimeString()}</span> {s.ok ? '\u2713' : '\u2717'} <b>{s.stage}</b> {s.detail}
                            </div>
                          ))}
                        </div>
                        {p.traceShot && (
                          <a href={`${API_BASE}${p.traceShot}`} target="_blank" rel="noreferrer" title="LinkedIn view when the step failed (opens full size)">
                            <img src={`${API_BASE}${p.traceShot}`} alt="LinkedIn view at failure" style={{ width: '100%', maxWidth: '420px', marginTop: '6px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--accent-red)' }} />
                          </a>
                        )}
                      </details>
                    )}
                    {p.notes && <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{p.notes}</div>}
                    <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                      {p.status !== 'published' && p.status !== 'skipped' && (
                        <button className="btn btn-primary btn-sm" onClick={() => postApprove.mutate({ id: p.id, text: postText })} disabled={busyPost || /\{\{[^}]+\}\}/.test(postText)}>
                          {busyPost ? <Loader2 size={14} className="spin" /> : <Send size={14} />} {p.status === 'failed' ? 'Retry post' : 'Approve & post'}
                        </button>
                      )}
                      {p.status !== 'published' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => postRescore.mutate({ id: p.id, text: postText })} disabled={postRescore.isPending || busyPost}>Re-score</button>
                      )}
                      {p.status !== 'published' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => postRegen.mutate(p.id)} disabled={postRegen.isPending || busyPost} title="Re-render the card image from the current text">Regenerate image</button>
                      )}
                      {p.status !== 'published' && p.status !== 'skipped' && (
                        <button className="btn btn-ghost btn-sm" onClick={() => postSkip.mutate(p.id)} disabled={busyPost}>Skip today</button>
                      )}
                      {p.status === 'failed' && (p.trace || []).some((s) => s.stage === 'confirm' || s.stage === 'post') && (
                        <button className="btn btn-ghost btn-sm" onClick={() => postMarkPublished.mutate(p.id)} disabled={busyPost || postMarkPublished.isPending} title="Post was clicked but LinkedIn never confirmed: use this if the post is visible in your feed">
                          Mark published
                        </button>
                      )}
                      {p.status === 'published' && <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Published {p.publishedAt ? new Date(p.publishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span>}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          </>)}
          {/* Hirist: the internal judge (no Claude Desktop, one standing resume) */}
          {isHirist && <HiristJudgeCard />}
          {/* LinkedIn: the headline + summary versions the local judge picks from */}
          {!isHirist && <ResumeSummariesCard />}

          {/* Finish everything: every job to applied or dropped, lanes side by side */}
          <FinishCard />

          {/* Autopilot */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <Bot size={16} color={autopilot.data?.enabled ? 'var(--accent-green)' : 'var(--text-muted)'} />
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Autopilot</span>
              <span className={`badge ${autopilot.data?.enabled ? 'badge-applied' : 'badge-pending'}`}>{autopilot.data?.enabled ? (autopilot.data?.running ? 'running' : 'on') : 'off'}</span>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                {autopilot.data?.running ? (
                  <button className="btn btn-danger btn-sm" title="Stop the running cycle (the current Easy Apply draft is discarded)" onClick={() => stopAutopilot.mutate(false)} disabled={stopAutopilot.isPending || !!autopilot.data?.stopRequested}>
                    {autopilot.data?.stopRequested ? <Loader2 size={14} className="spin" /> : <Square size={14} />} {autopilot.data?.stopRequested ? 'Stopping...' : 'Stop'}
                  </button>
                ) : (
                  <button className="btn btn-secondary btn-sm" onClick={() => runAutopilot.mutate()} disabled={runAutopilot.isPending || !autopilot.data?.enabled}>
                    {runAutopilot.isPending ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Run cycle now
                  </button>
                )}
                <button
                  className={`btn btn-sm ${autopilot.data?.enabled ? 'btn-ghost' : 'btn-primary'}`}
                  title={autopilot.data?.enabled ? 'Turn Autopilot off (also stops a running cycle)' : 'Turn Autopilot on'}
                  onClick={() => (autopilot.data?.enabled ? stopAutopilot.mutate(true) : enableAutopilot.mutate(true))}
                  disabled={stopAutopilot.isPending || enableAutopilot.isPending}
                >
                  <Power size={14} /> {autopilot.data?.enabled ? 'Turn off' : 'Turn on'}
                </button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px', fontSize: '12px', marginBottom: '8px' }}>
              <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Applied today</div><b>{autopilot.data?.appliedToday ?? 0} / {autopilot.data?.dailyApplyCap ?? '-'}</b></div>
              <button
                type="button"
                onClick={() => setShowAwaiting((v) => !v)}
                disabled={!(autopilot.data?.awaitingResumeVerification ?? 0)}
                title={(autopilot.data?.awaitingResumeVerification ?? 0) > 0 ? `${showAwaiting ? 'Hide' : 'List'} the applications that pass the guard rails but wait for your resume check` : 'Nothing waits for your resume check'}
                style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px', border: `1px solid ${showAwaiting && (autopilot.data?.awaitingResumeVerification ?? 0) > 0 ? 'var(--border-active)' : 'transparent'}`, textAlign: 'left', cursor: (autopilot.data?.awaitingResumeVerification ?? 0) > 0 ? 'pointer' : 'default', color: 'inherit', font: 'inherit' }}
              >
                <div style={{ color: 'var(--text-muted)' }}>Resume to verify</div>
                <b style={{ color: (autopilot.data?.awaitingResumeVerification ?? 0) > 0 ? 'var(--accent-yellow)' : undefined }}>{autopilot.data?.awaitingResumeVerification ?? 0}</b>
              </button>
              <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Ready to apply</div><b>{autopilot.data?.readyToApply ?? 0}</b></div>
              <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Held for you</div><b style={{ color: (autopilot.data?.heldForReview ?? 0) > 0 ? 'var(--accent-yellow)' : undefined }}>{autopilot.data?.heldForReview ?? 0}</b></div>
              <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Queued (Desktop)</div><b>{autopilot.data?.queuedForDesktop ?? 0}</b></div>
            </div>
            {showAwaiting && (autopilot.data?.awaitingVerification || []).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '8px' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Waiting for your resume check. Click one: the review panel opens with the tailored PDF and the "Resume verified" button; verified ones apply on their own.</div>
                {(autopilot.data?.awaitingVerification || []).map((w) => (
                  <button
                    key={w.applicationId}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ justifyContent: 'space-between', width: '100%', background: w.jobId === activeJobId ? 'var(--bg-card-hover)' : undefined }}
                    onClick={() => openForVerification(w.jobId)}
                    title="Open this application for the resume check"
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.title} @ {w.company}</span>
                    <span style={{ color: 'var(--accent-yellow)', flexShrink: 0 }}>{w.score ?? '-'}</span>
                  </button>
                ))}
              </div>
            )}
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {autopilot.data?.assessMode === 'claude-api'
                ? autopilot.data?.apiConfigured ? 'Assessing with the Claude API.' : 'Claude API mode but no key configured.'
                : 'Assessment mode: Claude Desktop. Autopilot queues jobs; say "Assess my pending AutoApply jobs" in Claude Desktop, then it applies to the ones that pass.'}
              {autopilot.data?.lastSummary ? ` Last cycle: ${autopilot.data.lastSummary}.` : ''}
              {autopilot.data?.enabled && autopilot.data?.nextCycleInSec !== undefined ? ` Next in ${Math.round((autopilot.data.nextCycleInSec || 0) / 60)} min.` : ''}
            </div>
            {(autopilot.data?.recent || []).length > 0 && (
              <div style={{ marginTop: '8px', maxHeight: '120px', overflow: 'auto', fontFamily: 'JetBrains Mono', fontSize: '11px', lineHeight: 1.5 }}>
                {(autopilot.data?.recent || []).slice(0, 8).map((e, i) => (
                  <div key={i} style={{ color: e.level === 'error' ? 'var(--accent-red)' : e.level === 'warn' ? 'var(--accent-yellow)' : 'var(--text-secondary)' }}>
                    [{new Date(e.at).toLocaleTimeString()}] {e.message}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Console */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
              <Terminal size={14} /> Engine log
              {applyState.data?.running && (
                <span style={{ marginLeft: 'auto', color: 'var(--brand-light)', textTransform: 'none', fontWeight: 500 }}>
                  <Loader2 size={12} className="spin" /> {applyState.data.stepTitle || applyState.data.stage}
                </span>
              )}
            </div>
            <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: '10px', height: '220px', overflow: 'auto', fontFamily: 'JetBrains Mono', fontSize: '11px', lineHeight: 1.6 }}>
              {logs.length === 0 ? (
                <span style={{ color: 'var(--text-muted)' }}>Waiting for activity...</span>
              ) : (
                logs.map((l, i) => (
                  <div key={i} style={{ display: 'flex', gap: '8px' }}>
                    <span style={{ color: 'var(--text-muted)' }}>[{l.timestamp}]</span>
                    <span style={{ color: l.stage === 'error' ? 'var(--accent-red)' : l.stage === 'completed' ? 'var(--accent-green)' : 'var(--brand-light)', minWidth: '110px' }}>
                      {l.stage}
                    </span>
                    <span style={{ color: 'var(--text-secondary)' }}>{l.status}</span>
                  </div>
                ))
              )}
              <div ref={logEnd} />
            </div>
          </div>
        </div>
      </div>

      {question && (
        <QuestionModal
          data={question}
          pending={answerQuestion.isPending}
          onAnswer={(answer) => answerQuestion.mutate({ applicationId: question.applicationId, questionId: question.id, answer })}
        />
      )}

      {confirm && !question && (
        <ConfirmModal
          data={confirm}
          onSubmit={() => confirmApply.mutate({ id: confirm.applicationId, action: 'submit' })}
          onCancel={() => confirmApply.mutate({ id: confirm.applicationId, action: 'cancel' })}
          pending={confirmApply.isPending}
        />
      )}

      <style>{`
        .spin { animation: spin 0.8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .aa-alert-banner { position: sticky; top: 8px; z-index: 900; display: flex; align-items: center; gap: 12px; padding: 10px 14px; margin-bottom: 12px; border-radius: var(--radius-md); background: #b91c1c; color: #fff; box-shadow: 0 6px 24px rgba(185,28,28,0.45); animation: aaPulse 1.2s ease-in-out infinite; }
        @keyframes aaPulse { 0%, 100% { box-shadow: 0 6px 24px rgba(185,28,28,0.45); } 50% { box-shadow: 0 6px 34px rgba(239,68,68,0.9); } }
        .aa-chip { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; margin:2px 4px 2px 0; border:1px solid var(--border); background: var(--bg-secondary); }
      `}</style>
    </div>
  );
};

// ---------------------------------------------------------------------------

const AssessmentPanel: React.FC<{
  job: Job;
  application: Application | null;
  onApply: () => void;
  applying: boolean;
  onReassess: () => void;
  onStop: () => void;
  onReset: () => void;
  onDrop: () => void;
  engineBusyWithThis: boolean;
  onVerifyResume: (verified: boolean) => void;
  verifying: boolean;
}> = ({ job, application, onApply, applying, onReassess, onStop, onReset, onDrop, engineBusyWithThis, onVerifyResume, verifying }) => {
  const { isHirist } = usePlatform();
  const a = job.assessment || {};
  const [tab, setTab] = useState<'summary' | 'resume' | 'cover' | 'answers'>('summary');
  const [pdfOpened, setPdfOpened] = useState(false);
  const status = application?.status;
  const resumeVerified = !!application?.resumeVerifiedAt;
  const canApply = !!application && job.isEasyApply && !job.alreadyApplied && !job.isClosed && status !== 'applied' && status !== 'applying' && status !== 'awaiting_confirmation';
  const showVerification = !!application?.resumePdf && status !== 'applied' && !job.alreadyApplied;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '12px' }}>
        <div style={{ fontSize: '32px', fontWeight: 800, color: scoreColor(job.assessmentScore) }}>{job.assessmentScore}</div>
        <div>
          <div style={{ fontWeight: 700, textTransform: 'uppercase', color: verdictColor(job.assessmentVerdict), fontSize: '12px' }}>{job.assessmentVerdict}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            by {job.assessedBy} · {job.assessedAt ? new Date(job.assessedAt).toLocaleString() : ''}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
          {application?.resumePdf && (
            <a className="btn btn-secondary btn-sm" href={`${API_BASE}${application.resumePdf}`} target="_blank" rel="noreferrer">
              <FileDown size={14} /> Resume PDF
            </a>
          )}
          {application?.resumeCheck && (
            <span
              title={[...(application.resumeCheck.problems || []), application.resumeCheck.missing?.length ? `Posting keywords not in the PDF: ${application.resumeCheck.missing.slice(0, 8).join(', ')}` : ''].filter(Boolean).join('\n') || 'All checks passed'}
              style={{ fontSize: '11px', color: application.resumeCheck.ok ? 'var(--accent-green)' : 'var(--accent-red)', alignSelf: 'center' }}
            >
              {application.resumeCheck.ok ? '\u2713' : '\u2717'} PDF check: {application.resumeCheck.pages} page{application.resumeCheck.pages === 1 ? '' : 's'}, contact {application.resumeCheck.contactOk ? 'ok' : 'missing'}
              {typeof application.resumeCheck.coverage === 'number' ? `, ${Math.round(application.resumeCheck.coverage * 100)}% of posting keywords` : ''}
            </span>
          )}
          <button className="btn btn-ghost btn-sm" title="Re-assess (queue for Claude Desktop again)" onClick={onReassess}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {status && (
        <div style={{ fontSize: '12px', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
          Status: <span className={`badge badge-${status === 'applied' ? 'applied' : status === 'failed' ? 'rejected' : 'pending'}`}>{status.replace(/_/g, ' ')}</span>
          {application?.submissionConfirmed && <CheckCircle2 size={14} color="var(--accent-green)" />}
          {application?.notes && <span style={{ color: 'var(--accent-yellow)' }}>{application.notes}</span>}
        </div>
      )}

      <div style={{ display: 'flex', gap: '4px', marginBottom: '10px' }}>
        {(['summary', 'resume', 'cover', 'answers'] as const).map((t) => (
          <button key={t} className={`filter-chip ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)} style={{ textTransform: 'capitalize' }}>
            {t}
          </button>
        ))}
      </div>

      <div className="cover-letter-box" style={{ maxHeight: '300px', overflow: 'auto', fontSize: '12px', whiteSpace: 'pre-wrap' }}>
        {tab === 'summary' && (
          <div>
            <p style={{ marginBottom: '8px' }}>{a.summary}</p>
            {a.reasons?.length > 0 && (
              <ul style={{ paddingLeft: '16px', marginBottom: '8px' }}>
                {a.reasons.map((r: string, i: number) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            <div style={{ marginBottom: '6px' }}>
              <b style={{ color: 'var(--accent-green)' }}>Matched:</b> {(a.matchedSkills || []).map((s: string) => <span className="aa-chip" key={s}>{s}</span>)}
            </div>
            <div style={{ marginBottom: '6px' }}>
              <b style={{ color: 'var(--accent-yellow)' }}>Gaps:</b> {(a.gaps || []).map((s: string) => <span className="aa-chip" key={s}>{s}</span>)}
            </div>
            {a.redFlags?.length > 0 && (
              <div>
                <b style={{ color: 'var(--accent-red)' }}>Red flags:</b> {a.redFlags.join('; ')}
              </div>
            )}
            {a.coverage && <CoverageReport c={a.coverage} />}
          </div>
        )}
        {tab === 'resume' && application?.resumeJson && <ResumePreview resume={application.resumeJson} />}
        {tab === 'cover' && (application?.coverLetter || a.coverLetter || '(no cover letter)')}
        {tab === 'answers' && (
          <div>
            {(application?.screeningQA || []).length === 0 ? (
              <span style={{ color: 'var(--text-muted)' }}>No answers yet. They are filled during Easy Apply.</span>
            ) : (
              (application?.screeningQA || []).map((q, i) => (
                <div key={i} style={{ marginBottom: '8px' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>{q.question}</div>
                  <div>
                    <b>{q.answer}</b> <span style={{ color: 'var(--text-muted)', fontSize: '10px' }}>{q.source}{q.confidence !== undefined ? ` · ${Math.round(q.confidence * 100)}%` : ''}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {showVerification && (
        <div style={{ marginTop: '12px', padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: `1px solid ${resumeVerified ? 'var(--accent-green)' : 'var(--accent-yellow)'}`, background: 'var(--bg-secondary)', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {resumeVerified ? (
            <>
              <CheckCircle2 size={16} color="var(--accent-green)" />
              <span style={{ fontSize: '12px', flex: 1 }}>Resume verified {application?.resumeVerifiedAt ? new Date(application.resumeVerifiedAt).toLocaleString() : ''}. The application runs on its own from here.</span>
              <button className="btn btn-ghost btn-sm" disabled={verifying} onClick={() => onVerifyResume(false)}>Withdraw</button>
            </>
          ) : (
            <>
              <span style={{ fontSize: '12px', flex: 1, color: 'var(--accent-yellow)' }}><b>Resume not verified.</b> Open the tailored PDF, read it, then confirm. Confirming starts the application; nothing is submitted before that, not even by Autopilot.</span>
              <a className="btn btn-secondary btn-sm" href={`${API_BASE}${application?.resumePdf}`} target="_blank" rel="noreferrer" onClick={() => setPdfOpened(true)}>
                <FileDown size={14} /> Open the PDF
              </a>
              <button className="btn btn-primary btn-sm" disabled={verifying || !pdfOpened} title={pdfOpened ? '' : 'Open the PDF first'} onClick={() => onVerifyResume(true)}>
                {verifying ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} Verified, apply now
              </button>
            </>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
        <button className="btn btn-primary btn-lg" style={{ flex: 1 }} disabled={!canApply || applying || (showVerification && !resumeVerified)} title={showVerification && !resumeVerified ? 'Verify the resume first' : ''} onClick={onApply}>
          {applying ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
          {status === 'applied' ? 'Already applied' : applying ? (isHirist ? 'Filling the Hirist form...' : 'Filling Easy Apply in LinkedIn...') : showVerification && !resumeVerified ? 'Verify the resume to unlock Apply' : isHirist ? 'Apply on Hirist' : 'Apply in LinkedIn (Easy Apply)'}
        </button>
        {engineBusyWithThis && (
          <button className="btn btn-danger btn-lg" title="Stop this run (draft discarded, application reset)" onClick={onStop}>
            <Square size={16} /> Stop
          </button>
        )}
        {!engineBusyWithThis && (status === 'applying' || status === 'awaiting_confirmation' || status === 'failed' || status === 'skipped') && !job.alreadyApplied && !job.isClosed && (
          <button className="btn btn-secondary btn-lg" title="Reset to 'assessed' so it can be applied again" onClick={onReset}>
            <RotateCcw size={16} /> Reset
          </button>
        )}
        {status !== 'applied' && !job.alreadyApplied && (
          <button className="btn btn-ghost btn-lg" title="Drop this job: no application (queue or run cancelled) and removed from the list; find it again under show skipped" onClick={onDrop}>
            <Ban size={16} /> Drop
          </button>
        )}
      </div>
      <OutreachBlock jobId={job.id} applied={status === 'applied' || !!job.alreadyApplied} />
      {!job.isEasyApply && <div style={{ fontSize: '11px', color: 'var(--accent-yellow)', marginTop: '6px' }}>This job is not Easy Apply.</div>}
    </div>
  );
};

const ResumePreview: React.FC<{ resume: any }> = ({ resume }) => (
  <div style={{ fontSize: '12px' }}>
    <div style={{ fontWeight: 700, fontSize: '14px' }}>{resume.name}</div>
    <div style={{ color: 'var(--text-secondary)', marginBottom: '8px' }}>{resume.headline}</div>
    {resume.summary && <p style={{ marginBottom: '8px' }}>{resume.summary}</p>}
    {(resume.skills || []).map((g: any) => (
      <div key={g.category}>
        <b>{g.category}:</b> {(g.items || []).join(', ')}
      </div>
    ))}
    {(resume.experience || []).map((e: any, i: number) => (
      <div key={i} style={{ marginTop: '8px' }}>
        <b>{e.role}</b> · {e.company} <span style={{ color: 'var(--text-muted)' }}>{e.duration}</span>
        <ul style={{ paddingLeft: '16px' }}>
          {(e.bullets || []).map((b: string, k: number) => (
            <li key={k}>{b}</li>
          ))}
        </ul>
      </div>
    ))}
    {(resume.projects || []).map((p: any, i: number) => (
      <div key={i} style={{ marginTop: '6px' }}>
        <b>{p.name}</b> <span style={{ color: 'var(--text-muted)' }}>{(p.tech || []).join(', ')}</span>
        <ul style={{ paddingLeft: '16px' }}>
          {(p.bullets || []).map((b: string, k: number) => (
            <li key={k}>{b}</li>
          ))}
        </ul>
      </div>
    ))}
  </div>
);

const QuestionModal: React.FC<{ data: PendingQuestion; pending: boolean; onAnswer: (answer: string | null) => void }> = ({ data, pending, onAnswer }) => {
  const [value, setValue] = useState(data.suggested || '');
  useEffect(() => setValue(data.suggested || ''), [data.id, data.suggested]);
  const hasOptions = !!data.options && data.options.length > 0;
  const isNumber = data.type === 'number';
  return (
    <div className="modal-overlay animate-fadeIn" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
      <div className="card animate-fadeInUp" style={{ maxWidth: '560px', width: '95%' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
          <AlertCircle color="var(--accent-yellow)" size={22} />
          <h2 style={{ fontSize: '17px', fontWeight: 700 }}>LinkedIn is asking something I can't answer</h2>
        </div>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
          {data.title} @ {data.company}. Your answer is filled into the form now and remembered for future applications.
        </p>
        {data.context && <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>Where: {data.context}</div>}
        <div className="form-label" style={{ fontSize: '14px', marginBottom: '8px' }}>{data.question}{data.required ? ' *' : ''}</div>
        {hasOptions ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '320px', overflow: 'auto' }}>
            {data.options!.map((o) => (
              <label key={o} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer', padding: '6px 8px', borderRadius: 'var(--radius-sm)', background: value === o ? 'var(--bg-secondary)' : undefined }}>
                <input type="radio" name="aa-question" checked={value === o} onChange={() => setValue(o)} /> {o}
              </label>
            ))}
          </div>
        ) : data.type === 'textarea' ? (
          <textarea className="form-input" rows={5} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        ) : (
          <input
            className="form-input"
            type={isNumber ? 'number' : 'text'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) onAnswer(value); }}
            autoFocus
          />
        )}
        {data.suggested && <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>Engine's guess: {data.suggested}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
          <button className="btn btn-secondary" onClick={() => onAnswer(null)} disabled={pending} title="Leave it to the engine's default">Skip</button>
          <button className="btn btn-primary" onClick={() => onAnswer(value)} disabled={pending || !value.trim()}>
            {pending ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Use this answer
          </button>
        </div>
      </div>
    </div>
  );
};

const ConfirmModal: React.FC<{ data: ConfirmPayload; onSubmit: () => void; onCancel: () => void; pending: boolean }> = ({ data, onSubmit, onCancel, pending }) => (
  <div className="modal-overlay animate-fadeIn" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
    <div className="card animate-fadeInUp" style={{ maxWidth: '960px', width: '95%', maxHeight: '92vh', overflow: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
        <ShieldAlert color="var(--brand-light)" size={22} />
        <h2 style={{ fontSize: '18px', fontWeight: 700 }}>Review before submitting</h2>
      </div>
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        {data.title} @ {data.company}. The Easy Apply form is filled and waiting at the Review step in your LinkedIn app or browser. Nothing is sent until you click Submit.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div>
          <div className="form-label">Form screenshot</div>
          {data.screenshotUrl ? (
            <img src={`${API_BASE}${data.screenshotUrl}`} alt="Review step" style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }} />
          ) : (
            <div className="cover-letter-box" style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              No screenshot (the LinkedIn window was hidden). The form is at the Review step in the LinkedIn app; check it there and confirm below.
            </div>
          )}
        </div>
        <div>
          <div className="form-label">Answers entered ({data.answers.length})</div>
          <div className="cover-letter-box" style={{ maxHeight: '420px', overflow: 'auto', fontSize: '12px' }}>
            {data.answers.map((q, i) => (
              <div key={i} style={{ marginBottom: '8px' }}>
                <div style={{ color: 'var(--text-secondary)' }}>{q.question}</div>
                <div>
                  <b>{q.answer}</b>{' '}
                  <span style={{ color: q.source === 'default' ? 'var(--accent-yellow)' : 'var(--text-muted)', fontSize: '10px' }}>
                    {q.source}
                    {q.source === 'default' ? ' (low confidence, check in Chrome)' : ''}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <a className="btn btn-secondary btn-sm" style={{ marginTop: '10px' }} href={`${API_BASE}${data.resumePdf}`} target="_blank" rel="noreferrer">
            <FileDown size={14} /> Resume that was uploaded
          </a>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
        <button className="btn btn-secondary" onClick={onCancel} disabled={pending}>
          <X size={16} /> Cancel and discard
        </button>
        <button className="btn btn-primary" onClick={onSubmit} disabled={pending}>
          <Check size={16} /> Submit application
        </button>
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '10px', display: 'flex', gap: '6px', alignItems: 'center' }}>
        <AlertCircle size={12} /> You can also edit any field directly in LinkedIn before clicking Submit here.
      </div>
    </div>
  </div>
);

const WHERE_LABEL: Record<string, string> = { title: 'title', core: 'required', preferred: 'nice to have', about: 'company blurb' };

/** The local judge's job-description coverage report (backend local-judge/jd-analysis.ts). */
const CoverageReport = ({ c }: { c: any }) => {
  const must = (c.matched || []).filter((m: any) => m.weight >= 1);
  const extra = (c.matched || []).filter((m: any) => m.weight < 1);
  const tip = (m: any) => `${WHERE_LABEL[m.where] || m.where}${m.count > 1 ? `, named ${m.count} times` : ''}`;
  return (
    <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--border)' }}>
      <div style={{ marginBottom: '6px' }}>
        <b>Coverage:</b> {c.mustMatched} of {c.mustTotal} required tools ({Math.round((c.coverage || 0) * 100)}%)
        {c.summaryVersion && <> · summary: {c.summaryVersion}</>}
        {c.domainMatch?.length > 0 && <> · same domain: {c.domainMatch.join(', ')}</>}
        {c.backfilled && <span style={{ color: 'var(--text-muted)' }}> · added after this job was judged</span>}
      </div>
      <div style={{ marginBottom: '4px' }}>
        <b style={{ color: 'var(--accent-green)' }}>Required, you have:</b>{' '}
        {must.map((m: any) => <span className="aa-chip" key={m.term} title={tip(m)}>{m.term}</span>)}
      </div>
      {extra.length > 0 && (
        <div style={{ marginBottom: '4px' }}>
          <b style={{ color: 'var(--text-secondary)' }}>Nice to have / mentioned, you have:</b>{' '}
          {extra.map((m: any) => <span className="aa-chip" key={m.term} title={tip(m)}>{m.term}</span>)}
        </div>
      )}
      {(c.missing || []).length > 0 && (
        <div style={{ marginBottom: '4px' }}>
          <b style={{ color: 'var(--accent-red)' }}>Missing:</b>{' '}
          {c.missing.map((m: any) => (
            <span
              className="aa-chip"
              key={m.term}
              title={tip(m)}
              style={m.alt || m.weight < 1 ? { opacity: 0.6 } : m.hard ? { borderColor: 'var(--accent-red)', color: 'var(--accent-red)' } : undefined}
            >
              {m.term}
              {m.hard ? ' · not in your experience' : ''}
              {m.alt ? ` · or ${m.alt} (you have it)` : m.weight < 1 ? ' · optional' : ''}
            </span>
          ))}
        </div>
      )}
      {c.parts?.length > 0 && (
        <div style={{ color: 'var(--text-muted)' }}>
          Score {c.score}: 40 base, {c.parts.join(', ')}
        </div>
      )}
    </div>
  );
};
