import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Filter,
  Link2,
  Bell,
  Zap,
  Save,
  Plus,
  X,
  Eye,
  EyeOff,
} from 'lucide-react';
import { apiClient, API_BASE } from '../lib/api';
import toast from 'react-hot-toast';

/** What the Android app needs: the PC's address, the API token and the APK download. */
function PhoneAppCard() {
  const info = useQuery({ queryKey: ['phone-connection-info'], queryFn: apiClient.phoneConnectionInfo, refetchInterval: 30_000, retry: false });
  const [reveal, setReveal] = useState(false);
  const testPush = useMutation({ mutationFn: (alarm: boolean) => apiClient.phonePushTest(alarm), onSuccess: (r) => toast(r.sent ? `Sent to ${r.sent} phone(s)` : r.skipped || 'No phone registered yet'), onError: () => toast.error('Push test failed') });
  const d = info.data;
  const copy = (text: string) => { navigator.clipboard?.writeText(text); toast('Copied'); };
  return (
    <div className="card">
      <SectionHeader icon={Bell} title="Phone app (Android)" description="The AutoApply app on your phone talks to this backend. Install the APK, then enter the address and the token below in the app's Connection screen." />
      {!d ? (
        <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Loading...</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Backend address for the phone (same Wi-Fi)</label>
            {d.urls.length ? d.urls.map((u) => (
              <div key={u} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <code style={{ fontSize: '13px', color: 'var(--text-primary)' }}>{u}</code>
                <button className="btn btn-ghost btn-sm" onClick={() => copy(u)}>Copy</button>
              </div>
            )) : <span style={{ fontSize: '12px', color: 'var(--accent-yellow)' }}>No LAN address found; use Tailscale.</span>}
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>Away from home: install Tailscale on both devices and use the PC's Tailscale address with port {d.port}.</p>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">API token (required from any other device)</label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <code style={{ fontSize: '13px', color: 'var(--text-primary)', wordBreak: 'break-all' }}>{reveal ? d.token : '•'.repeat(Math.min(24, d.token.length))}</code>
              <button className="btn btn-ghost btn-sm" onClick={() => setReveal((v) => !v)}>{reveal ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(d.token)}>Copy</button>
            </div>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">App download</label>
            {d.apk ? (
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                On the phone, open <code style={{ color: 'var(--text-primary)' }}>{d.urls[0] || API_BASE}{d.apk.url}</code> ({d.apk.sizeMb} MB, built {new Date(d.apk.builtAt).toLocaleString()}). Allow installs from the browser when Android asks.
              </div>
            ) : (
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>No APK built yet. Run android\\scripts\\build-apk.ps1 on this PC.</span>
            )}
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Phones registered for push: {d.devices}. Attention alarm goes to: {d.alertTarget || 'pc'}</label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button className="btn btn-secondary btn-sm" onClick={() => testPush.mutate(false)} disabled={testPush.isPending || !d.devices}>Send a test notification</button>
              <button className="btn btn-secondary btn-sm" onClick={() => testPush.mutate(true)} disabled={testPush.isPending || !d.devices}>Test the alarm</button>
            </div>
            <p style={{ fontSize: '12px', color: d.fcm?.configured ? 'var(--accent-green)' : 'var(--text-muted)', marginTop: '6px' }}>
              {d.fcm?.configured
                ? `Firebase push configured (project ${d.fcm.projectId}): the phone alarms even with the app closed.`
                : 'Without Firebase the phone alarms only while the app is open. To cover a closed app: create a free Firebase project, add an Android app with package com.autoapply.ai, save its google-services.json as android/google-services.json, save a service-account key (Project settings > Service accounts) as backend/data/firebase-service-account.json, then rebuild the APK.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

const GithubIcon = ({ size = 18, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} xmlns="http://www.w3.org/2000/svg">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

interface Settings {
  filters: {
    minSalaryLpa: number;
    requireRemote: boolean;
    targetTechStack: string[];
    targetRoles: string[];
  };
  sessions: {
    linkedinCookie: string;
    githubToken: string;
    githubUsername: string;
  };
  notifications: {
    dailyDigestHour: number;
    enablePushNotifications: boolean;
  };
  autoApply: {
    enabled: boolean;
    requireApprovalForScreeningQA: boolean;
  };
  chrome: { cdpUrl: string; cdpUrls: string[] };
  hirist: { enabled: boolean; cdpUrl: string; feedPages: number; maxDetailsPerScan: number; listUrls: string[] };
  assessment: { mode: 'claude-desktop' | 'claude-api'; apiModel: string; masterResumePath: string; minScoreToApply: number };
  apply: { autoSubmit: boolean; requireResumeVerification: boolean; uncheckFollowCompany: boolean; maxWizardSteps: number; confirmationTimeoutSec: number };
  autopilot: { enabled: boolean; assess: boolean; apply: boolean; minPreScoreToAssess: number; minScoreToApply: number; requireVerdictApply: boolean; allowLowConfidenceAnswers: boolean; dailyApplyCap: number; cycleMinutes: number; maxAssessPerCycle: number; maxApplyPerCycle: number; restartLinkedInAppWhenWedged: boolean; scanHiringContactsEveryHours: number; scanNotifications: boolean; scanNotificationsPageEveryHours: number };
  posts: { enabled: boolean; voicePath: string; topics: string[]; hashtags: string[]; productBlurb: string; rotation: string[] };
  schedule: { enabled: boolean; everyHours: number; windowMinutes: number; quietHoursStart: number; quietHoursEnd: number; searchUrls: string[]; maxJobsPerSearch: number };
  alerts: { target: 'pc' | 'phone' | 'both'; speak: boolean; toast: boolean; voice: string; repeat: number; intervalSec: number };
  emailAlerts: { enabled: boolean; pollMinutes: number; senders: string[]; folder: string; autoScan: boolean; captureLinkedJobs: boolean; maxJobsPerAlert: number; autoQueueMinPreScore: number; markSeen: boolean; lookbackDays: number; recentWindowMinutes: number };
}

const DEFAULT_SETTINGS: Settings = {
  filters: {
    minSalaryLpa: 0,
    requireRemote: false,
    targetTechStack: [],
    targetRoles: [],
  },
  sessions: {
    linkedinCookie: '',
    githubToken: '',
    githubUsername: '',
  },
  notifications: {
    dailyDigestHour: 9,
    enablePushNotifications: false,
  },
  autoApply: {
    enabled: false,
    requireApprovalForScreeningQA: true,
  },
  chrome: { cdpUrl: 'http://127.0.0.1:9333', cdpUrls: ['http://127.0.0.1:9222'] },
  hirist: { enabled: true, cdpUrl: 'http://127.0.0.1:9222', feedPages: 2, maxDetailsPerScan: 40, listUrls: [] },
  assessment: { mode: 'claude-desktop', apiModel: 'claude-sonnet-5-5', masterResumePath: '../resumes/Master_Resume.txt', minScoreToApply: 60 },
  apply: { autoSubmit: false, requireResumeVerification: true, uncheckFollowCompany: true, maxWizardSteps: 20, confirmationTimeoutSec: 900 },
  autopilot: { enabled: false, assess: true, apply: true, minPreScoreToAssess: 60, minScoreToApply: 75, requireVerdictApply: true, allowLowConfidenceAnswers: false, dailyApplyCap: 10, cycleMinutes: 10, maxAssessPerCycle: 5, maxApplyPerCycle: 3, restartLinkedInAppWhenWedged: true, scanHiringContactsEveryHours: 6, scanNotifications: true, scanNotificationsPageEveryHours: 2 },
  posts: { enabled: true, voicePath: '../resumes/voice.md', topics: [], hashtags: [], productBlurb: '', rotation: ['Opinion', 'Teach', 'Proof', 'Opinion', 'Teach', 'Story', 'Offer'] },
  schedule: { enabled: false, everyHours: 3, windowMinutes: 30, quietHoursStart: 23, quietHoursEnd: 7, searchUrls: [], maxJobsPerSearch: 25 },
  alerts: { target: 'pc', speak: true, toast: true, voice: '', repeat: 3, intervalSec: 40 },
  emailAlerts: { enabled: false, pollMinutes: 5, senders: ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com'], folder: 'INBOX', autoScan: true, captureLinkedJobs: true, maxJobsPerAlert: 25, autoQueueMinPreScore: 0, markSeen: true, lookbackDays: 2, recentWindowMinutes: 30 },
};

function SectionHeader({ icon: Icon, title, description }: {
  icon: React.ElementType;
  title: string;
  description: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '14px' }}>
      <div
        style={{
          width: '36px',
          height: '36px',
          borderRadius: '8px',
          background: 'var(--brand-glow)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Icon size={18} color="var(--brand-light)" />
      </div>
      <div>
        <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>{title}</h3>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>{description}</p>
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        cursor: 'pointer',
        userSelect: 'none',
      }}
    >
      <div
        onClick={() => onChange(!checked)}
        style={{
          width: '44px',
          height: '24px',
          borderRadius: '12px',
          background: checked ? 'var(--brand)' : 'var(--bg-secondary)',
          border: `1px solid ${checked ? 'var(--brand)' : 'var(--border)'}`,
          position: 'relative',
          transition: 'all 0.2s ease',
          flexShrink: 0,
          cursor: 'pointer',
        }}
      >
        <div
          style={{
            width: '18px',
            height: '18px',
            borderRadius: '50%',
            background: 'white',
            position: 'absolute',
            top: '2px',
            left: checked ? '22px' : '2px',
            transition: 'left 0.2s ease',
            boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
          }}
        />
      </div>
      {label && (
        <span style={{ fontSize: '14px', color: 'var(--text-primary)' }}>{label}</span>
      )}
    </label>
  );
}

function TagInput({
  tags,
  placeholder,
  onAdd,
  onRemove,
}: {
  tags: string[];
  placeholder: string;
  onAdd: (tag: string) => void;
  onRemove: (index: number) => void;
}) {
  const [input, setInput] = useState('');

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === ',') && input.trim()) {
      e.preventDefault();
      onAdd(input.trim());
      setInput('');
    }
  };

  return (
    <div
      style={{
        background: 'var(--bg-secondary)',
        border: '1px solid var(--border)',
        borderRadius: '8px',
        padding: '8px 12px',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px',
        alignItems: 'center',
        minHeight: '48px',
        transition: 'border-color 0.2s',
      }}
      onClick={(e) => {
        const input = (e.currentTarget as HTMLElement).querySelector('input');
        input?.focus();
      }}
    >
      {tags.map((tag, i) => (
        <span
          key={i}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '3px 10px',
            background: 'var(--brand-glow)',
            border: '1px solid var(--border-active)',
            borderRadius: '20px',
            fontSize: '12px',
            color: 'var(--brand-light)',
            fontWeight: 500,
          }}
        >
          {tag}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRemove(i); }}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              padding: 0,
            }}
          >
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        type="text"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={tags.length === 0 ? placeholder : 'Add more…'}
        style={{
          flex: 1,
          minWidth: '120px',
          background: 'transparent',
          border: 'none',
          outline: 'none',
          color: 'var(--text-primary)',
          fontSize: '13px',
          fontFamily: 'inherit',
        }}
      />
      {input.trim() && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ padding: '2px 8px', fontSize: '11px' }}
          onClick={() => { onAdd(input.trim()); setInput(''); }}
        >
          <Plus size={11} /> Add
        </button>
      )}
    </div>
  );
}

export const SettingsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Settings>(DEFAULT_SETTINGS);
  const [showLinkedIn, setShowLinkedIn] = useState(false);
  const [showGithubToken, setShowGithubToken] = useState(false);

  const { data: settingsData, isLoading } = useQuery<Settings>({
    queryKey: ['settings'],
    queryFn: apiClient.getSettings,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (settingsData) {
      setForm({
        filters: { ...DEFAULT_SETTINGS.filters, ...settingsData.filters },
        sessions: { ...DEFAULT_SETTINGS.sessions, ...settingsData.sessions },
        notifications: { ...DEFAULT_SETTINGS.notifications, ...settingsData.notifications },
        autoApply: { ...DEFAULT_SETTINGS.autoApply, ...settingsData.autoApply },
        chrome: { ...DEFAULT_SETTINGS.chrome, ...settingsData.chrome },
        hirist: { ...DEFAULT_SETTINGS.hirist, ...(settingsData.hirist || {}) },
        assessment: { ...DEFAULT_SETTINGS.assessment, ...settingsData.assessment },
        apply: { ...DEFAULT_SETTINGS.apply, ...settingsData.apply },
        emailAlerts: { ...DEFAULT_SETTINGS.emailAlerts, ...settingsData.emailAlerts },
        autopilot: { ...DEFAULT_SETTINGS.autopilot, ...settingsData.autopilot },
        schedule: { ...DEFAULT_SETTINGS.schedule, ...(settingsData as any).schedule },
        posts: { ...DEFAULT_SETTINGS.posts, ...(settingsData as any).posts },
        alerts: { ...DEFAULT_SETTINGS.alerts, ...(settingsData as any).alerts },
      });
    }
  }, [settingsData]);

  const saveMutation = useMutation({
    mutationFn: () => apiClient.updateSettings(form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.success('Settings saved successfully');
    },
    onError: () => toast.error('Failed to save settings'),
  });

  const setFilters = (patch: Partial<Settings['filters']>) =>
    setForm((f) => ({ ...f, filters: { ...f.filters, ...patch } }));
  const setSessions = (patch: Partial<Settings['sessions']>) =>
    setForm((f) => ({ ...f, sessions: { ...f.sessions, ...patch } }));
  const setNotifications = (patch: Partial<Settings['notifications']>) =>
    setForm((f) => ({ ...f, notifications: { ...f.notifications, ...patch } }));
  const setAutoApply = (patch: Partial<Settings['autoApply']>) =>
    setForm((f) => ({ ...f, autoApply: { ...f.autoApply, ...patch } }));
  const setChrome = (patch: Partial<Settings['chrome']>) =>
    setForm((f) => ({ ...f, chrome: { ...f.chrome, ...patch } }));
  const setHirist = (patch: Partial<Settings['hirist']>) =>
    setForm((f) => ({ ...f, hirist: { ...f.hirist, ...patch } }));
  const setAssessment = (patch: Partial<Settings['assessment']>) =>
    setForm((f) => ({ ...f, assessment: { ...f.assessment, ...patch } }));
  const setApply = (patch: Partial<Settings['apply']>) =>
    setForm((f) => ({ ...f, apply: { ...f.apply, ...patch } }));
  const setAuto = (patch: Partial<Settings['autopilot']>) =>
    setForm((f) => ({ ...f, autopilot: { ...f.autopilot, ...patch } }));
  const setPosts = (patch: Partial<Settings['posts']>) =>
    setForm((f) => ({ ...f, posts: { ...f.posts, ...patch } }));
  const setSchedule = (patch: Partial<Settings['schedule']>) =>
    setForm((f) => ({ ...f, schedule: { ...f.schedule, ...patch } }));
  const setAlerts = (patch: Partial<Settings['alerts']>) =>
    setForm((f) => ({ ...f, alerts: { ...f.alerts, ...patch } }));
  const setEmail = (patch: Partial<Settings['emailAlerts']>) =>
    setForm((f) => ({ ...f, emailAlerts: { ...f.emailAlerts, ...patch } }));

  if (isLoading) {
    return (
      <div className="page-wrapper animate-fadeIn">
        <div className="page-header">
          <div>
            <h2 className="page-title">Settings</h2>
            <p className="page-subtitle">Configure your AutoApply AI preferences</p>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton" style={{ height: '160px', borderRadius: '12px' }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrapper animate-fadeIn">
      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">Settings</h2>
          <p className="page-subtitle">Configure filters, sessions, automation, and notifications</p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
        >
          <Save size={16} />
          {saveMutation.isPending ? 'Saving…' : 'Save Settings'}
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>

        <PhoneAppCard />

        {/* Job Filters */}
        <div className="card">
          <SectionHeader
            icon={Filter}
            title="Job Filters"
            description="Define criteria for jobs AutoApply should target"
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            {/* Min Salary */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Minimum Salary (LPA)</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={form.filters.minSalaryLpa}
                  onChange={(e) => setFilters({ minSalaryLpa: Number(e.target.value) })}
                  style={{
                    flex: 1,
                    accentColor: 'var(--brand)',
                    cursor: 'pointer',
                  }}
                />
                <div
                  style={{
                    minWidth: '64px',
                    padding: '6px 12px',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontFamily: 'JetBrains Mono',
                    color: 'var(--accent-green)',
                    textAlign: 'center',
                  }}
                >
                  ₹{form.filters.minSalaryLpa} LPA
                </div>
              </div>
            </div>

            {/* Remote Toggle */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Remote Preference</label>
              <div
                style={{
                  padding: '12px 16px',
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                }}
              >
                <Toggle
                  checked={form.filters.requireRemote}
                  onChange={(v) => setFilters({ requireRemote: v })}
                  label="Require remote jobs only"
                />
              </div>
            </div>
          </div>

          {/* Tech Stack */}
          <div className="form-group" style={{ marginTop: '20px' }}>
            <label className="form-label">Target Tech Stack</label>
            <TagInput
              tags={form.filters.targetTechStack}
              placeholder="Type a technology and press Enter (e.g. React, Node.js, TypeScript)"
              onAdd={(tag) => setFilters({ targetTechStack: [...form.filters.targetTechStack, tag] })}
              onRemove={(i) =>
                setFilters({ targetTechStack: form.filters.targetTechStack.filter((_, idx) => idx !== i) })
              }
            />
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Press Enter or comma to add. Only jobs matching these will be targeted.
            </p>
          </div>

          {/* Target Roles */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Target Roles</label>
            <TagInput
              tags={form.filters.targetRoles}
              placeholder="Type a role and press Enter (e.g. Frontend Engineer, Full Stack Developer)"
              onAdd={(tag) => setFilters({ targetRoles: [...form.filters.targetRoles, tag] })}
              onRemove={(i) =>
                setFilters({ targetRoles: form.filters.targetRoles.filter((_, idx) => idx !== i) })
              }
            />
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Job titles that match your search. Leave empty to apply broadly.
            </p>
          </div>
        </div>

        {/* Platform Sessions */}
        <div className="card">
          <SectionHeader
            icon={Link2}
            title="Platform Sessions"
            description="Authentication credentials used to apply on your behalf"
          />

          <div className="form-group">
            <label className="form-label">LinkedIn Cookie</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showLinkedIn ? 'text' : 'password'}
                className="form-input"
                placeholder="Paste your LinkedIn li_at cookie value"
                value={form.sessions.linkedinCookie}
                onChange={(e) => setSessions({ linkedinCookie: e.target.value })}
                style={{ paddingRight: '48px', fontFamily: 'JetBrains Mono', fontSize: '13px' }}
              />
              <button
                type="button"
                onClick={() => setShowLinkedIn((v) => !v)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showLinkedIn ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
              Extract from your browser's developer tools → Application → Cookies → linkedin.com → li_at
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <GithubIcon size={13} /> GitHub Username
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="your-github-username"
                value={form.sessions.githubUsername}
                onChange={(e) => setSessions({ githubUsername: e.target.value })}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <GithubIcon size={13} /> GitHub Personal Access Token
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showGithubToken ? 'text' : 'password'}
                  className="form-input"
                  placeholder="ghp_xxxxxxxxxxxx"
                  value={form.sessions.githubToken}
                  onChange={(e) => setSessions({ githubToken: e.target.value })}
                  style={{ paddingRight: '48px', fontFamily: 'JetBrains Mono', fontSize: '13px' }}
                />
                <button
                  type="button"
                  onClick={() => setShowGithubToken((v) => !v)}
                  style={{
                    position: 'absolute',
                    right: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  {showGithubToken ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* LinkedIn Easy Apply engine */}
        <div className="card">
          <SectionHeader
            icon={Zap}
            title="LinkedIn Easy Apply engine"
            description="Chrome connection, Claude assessment mode and submission behaviour"
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div className="form-group">
              <label className="form-label">Preferred DevTools URL (9333 = LinkedIn app, 9222 = Chrome; the other is tried as fallback)</label>
              <input className="form-input" value={form.chrome.cdpUrl} onChange={(e) => setChrome({ cdpUrl: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Hirist: AutoApply Chrome DevTools URL (scripts/start-chrome.ps1 -Url https://www.hirist.tech/)</label>
              <input className="form-input" value={form.hirist.cdpUrl} onChange={(e) => setHirist({ cdpUrl: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Hirist: feed pages per scan (50 jobs each) / job pages read per scan</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input className="form-input" type="number" min={0} value={form.hirist.feedPages} onChange={(e) => setHirist({ feedPages: parseInt(e.target.value || '2', 10) })} />
                <input className="form-input" type="number" min={0} value={form.hirist.maxDetailsPerScan} onChange={(e) => setHirist({ maxDetailsPerScan: parseInt(e.target.value || '40', 10) })} />
              </div>
            </div>
            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label className="form-label">Hirist: extra list pages to scan after the feed, one URL per line (e.g. https://www.hirist.tech/c/full-stack-jobs)</label>
              <textarea className="form-input" rows={2} value={form.hirist.listUrls.join('\n')} onChange={(e) => setHirist({ listUrls: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Assessment mode</label>
              <select className="form-select" value={form.assessment.mode} onChange={(e) => setAssessment({ mode: e.target.value as 'claude-desktop' | 'claude-api' })}>
                <option value="claude-desktop">Claude Desktop (MCP server, queue jobs)</option>
                <option value="claude-api">Claude API (ANTHROPIC_API_KEY in backend/.env)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Claude API model</label>
              <input className="form-input" value={form.assessment.apiModel} onChange={(e) => setAssessment({ apiModel: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Master resume path (.txt or .pdf)</label>
              <input className="form-input" value={form.assessment.masterResumePath} onChange={(e) => setAssessment({ masterResumePath: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Max wizard steps</label>
              <input className="form-input" type="number" value={form.apply.maxWizardSteps} onChange={(e) => setApply({ maxWizardSteps: parseInt(e.target.value || '20', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Confirmation timeout (seconds)</label>
              <input className="form-input" type="number" value={form.apply.confirmationTimeoutSec} onChange={(e) => setApply({ confirmationTimeoutSec: parseInt(e.target.value || '900', 10) })} />
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--bg-secondary)', borderRadius: '10px', border: '1px solid var(--border)' }}>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600 }}>Auto-submit at the Review step</p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Off = the wizard pauses with a screenshot and waits for your confirmation (recommended).</p>
              </div>
              <Toggle checked={form.apply.autoSubmit} onChange={(v) => setApply({ autoSubmit: v })} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600 }}>Resume verification before any submission (compulsory)</p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Nothing is submitted, by you or by Autopilot, until you have opened the tailored PDF and pressed "Verified, apply now" on the job; that press also starts the application, so no separate Apply click is needed. A regenerated PDF needs a fresh check.</p>
              </div>
              <Toggle checked={form.apply.requireResumeVerification !== false} onChange={(v) => setApply({ requireResumeVerification: v })} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--bg-secondary)', borderRadius: '10px', border: '1px solid var(--border)' }}>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600 }}>Untick "Follow company" before submitting</p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>LinkedIn pre-ticks it on the review screen.</p>
              </div>
              <Toggle checked={form.apply.uncheckFollowCompany} onChange={(v) => setApply({ uncheckFollowCompany: v })} />
            </div>
          </div>
        </div>



        {/* Autopilot */}
        <div className="card">
          <SectionHeader
            icon={Zap}
            title="Autopilot (unattended mode)"
            description="Every cycle: assess new strong jobs, apply to assessed jobs that pass the guard rails, and keep the LinkedIn app healthy. Anything uncertain is held for your confirmation."
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--bg-secondary)', borderRadius: '10px', border: '1px solid var(--border)', marginBottom: '14px' }}>
            <div>
              <p style={{ fontSize: '14px', fontWeight: 600 }}>Enable Autopilot</p>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Runs every N minutes while the backend is up.</p>
            </div>
            <Toggle checked={form.autopilot.enabled} onChange={(v) => setAuto({ enabled: v })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
            <div className="form-group">
              <label className="form-label">Assess jobs with pre-score ≥</label>
              <input className="form-input" type="number" value={form.autopilot.minPreScoreToAssess} onChange={(e) => setAuto({ minPreScoreToAssess: parseInt(e.target.value || '60', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Auto-submit when Claude score ≥</label>
              <input className="form-input" type="number" value={form.autopilot.minScoreToApply} onChange={(e) => setAuto({ minScoreToApply: parseInt(e.target.value || '75', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Daily application cap</label>
              <input className="form-input" type="number" value={form.autopilot.dailyApplyCap} onChange={(e) => setAuto({ dailyApplyCap: parseInt(e.target.value || '10', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Cycle every (minutes)</label>
              <input className="form-input" type="number" min={2} value={form.autopilot.cycleMinutes} onChange={(e) => setAuto({ cycleMinutes: parseInt(e.target.value || '10', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Max assessments per cycle</label>
              <input className="form-input" type="number" value={form.autopilot.maxAssessPerCycle} onChange={(e) => setAuto({ maxAssessPerCycle: parseInt(e.target.value || '5', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Max applications per cycle</label>
              <input className="form-input" type="number" value={form.autopilot.maxApplyPerCycle} onChange={(e) => setAuto({ maxApplyPerCycle: parseInt(e.target.value || '3', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Scan hiring contacts every (hours, 0 = off)</label>
              <input className="form-input" type="number" min={0} value={form.autopilot.scanHiringContactsEveryHours} onChange={(e) => setAuto({ scanHiringContactsEveryHours: parseInt(e.target.value || '0', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Scan LinkedIn notifications every (hours, 0 = off)</label>
              <input className="form-input" type="number" min={0} value={form.autopilot.scanNotificationsPageEveryHours} onChange={(e) => setAuto({ scanNotificationsPageEveryHours: parseInt(e.target.value || '0', 10) })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
            <Toggle checked={form.autopilot.assess} onChange={(v) => setAuto({ assess: v })} label="Assess automatically" />
            <Toggle checked={form.autopilot.apply} onChange={(v) => setAuto({ apply: v })} label="Apply automatically" />
            <Toggle checked={form.autopilot.requireVerdictApply} onChange={(v) => setAuto({ requireVerdictApply: v })} label='Only verdict "apply"' />
            <Toggle checked={form.autopilot.allowLowConfidenceAnswers} onChange={(v) => setAuto({ allowLowConfidenceAnswers: v })} label="Submit even with low-confidence answers" />
            <Toggle checked={form.autopilot.restartLinkedInAppWhenWedged} onChange={(v) => setAuto({ restartLinkedInAppWhenWedged: v })} label="Restart LinkedIn app when stuck" />
          </div>
        </div>

        {/* Daily LinkedIn post */}
        <div className="card">
          <SectionHeader
            icon={Bell}
            title="Daily LinkedIn post"
            description="Claude Desktop writes one post a day from resumes/voice.md and the master resume, using 21 hook formulas. The backend strips AI fingerprints and scores it; you approve it on the Apply page and it is published through the LinkedIn app. Nothing goes out without your tap."
          />
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <Toggle checked={form.posts.enabled} onChange={(v) => setPosts({ enabled: v })} label="Ask for a post in the morning session" />
          </div>
          <div className="form-group">
            <label className="form-label">Topics to be known for (one per line)</label>
            <textarea className="form-input" rows={5} value={(form.posts.topics || []).join('\n')} onChange={(e) => setPosts({ topics: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Hashtags (comma separated)</label>
              <input className="form-input" value={(form.posts.hashtags || []).join(', ')} onChange={(e) => setPosts({ hashtags: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Post type by weekday (Sun..Sat, comma separated)</label>
              <input className="form-input" value={(form.posts.rotation || []).join(', ')} onChange={(e) => setPosts({ rotation: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Product blurb (Veltora)</label>
            <textarea className="form-input" rows={3} value={form.posts.productBlurb} onChange={(e) => setPosts({ productBlurb: e.target.value })} />
          </div>
          <div className="form-group">
            <label className="form-label">Voice file (relative to backend/)</label>
            <input className="form-input" value={form.posts.voicePath} onChange={(e) => setPosts({ voicePath: e.target.value })} />
          </div>
        </div>

        {/* Sessions + alerts */}
        <div className="card">
          <SectionHeader
            icon={Bell}
            title="Sessions & owner alerts"
            description="Every N hours a session runs the whole pipeline (email, notifications, hiring contacts, saved searches, Autopilot) for a fixed window. At the start you get a spoken alert that repeats until you press 'I'm here' on the Apply page; questions and 'run Claude Desktop' moments alert the same way."
          />
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <Toggle checked={form.schedule.enabled} onChange={(v) => setSchedule({ enabled: v })} label="Run sessions on a schedule" />
            <Toggle checked={form.alerts.speak} onChange={(v) => setAlerts({ speak: v })} label="Spoken alert" />
            <Toggle checked={form.alerts.toast} onChange={(v) => setAlerts({ toast: v })} label="Windows toast" />
          </div>
          <div className="form-group">
            <label className="form-label">Attention alarm goes to</label>
            <select className="form-select" value={form.alerts.target || 'pc'} onChange={(e) => setAlerts({ target: e.target.value as 'pc' | 'phone' | 'both' })}>
              <option value="pc">This PC (spoken alert + Windows toast)</option>
              <option value="phone">The phone app (alarm notification; needs Firebase for a closed app)</option>
              <option value="both">Both</option>
            </select>
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Session every (hours)</label>
              <input className="form-input" type="number" min={1} value={form.schedule.everyHours} onChange={(e) => setSchedule({ everyHours: parseInt(e.target.value || '3', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Session window (minutes)</label>
              <input className="form-input" type="number" min={5} value={form.schedule.windowMinutes} onChange={(e) => setSchedule({ windowMinutes: parseInt(e.target.value || '30', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Quiet hours start (0-23)</label>
              <input className="form-input" type="number" min={0} max={23} value={form.schedule.quietHoursStart} onChange={(e) => setSchedule({ quietHoursStart: parseInt(e.target.value || '0', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Quiet hours end (0-23, same as start = off)</label>
              <input className="form-input" type="number" min={0} max={23} value={form.schedule.quietHoursEnd} onChange={(e) => setSchedule({ quietHoursEnd: parseInt(e.target.value || '0', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Alert repeats until acknowledged</label>
              <input className="form-input" type="number" min={1} value={form.alerts.repeat} onChange={(e) => setAlerts({ repeat: parseInt(e.target.value || '3', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Seconds between repeats</label>
              <input className="form-input" type="number" min={10} value={form.alerts.intervalSec} onChange={(e) => setAlerts({ intervalSec: parseInt(e.target.value || '40', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Voice (installed Windows voice name, blank = default)</label>
              <input className="form-input" value={form.alerts.voice} onChange={(e) => setAlerts({ voice: e.target.value })} placeholder="Microsoft Zira Desktop" />
            </div>
            <div className="form-group">
              <label className="form-label">Max jobs per saved search</label>
              <input className="form-input" type="number" min={1} value={form.schedule.maxJobsPerSearch} onChange={(e) => setSchedule({ maxJobsPerSearch: parseInt(e.target.value || '25', 10) })} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">LinkedIn job search URLs scanned every session (one per line)</label>
            <textarea className="form-input" rows={3} value={(form.schedule.searchUrls || []).join('\n')} onChange={(e) => setSchedule({ searchUrls: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} placeholder="https://www.linkedin.com/jobs/search/?keywords=full%20stack%20engineer&f_AL=true&f_TPR=r86400" />
          </div>
        </div>

        {/* Email alerts */}
        <div className="card">
          <SectionHeader
            icon={Bell}
            title="LinkedIn email job alerts"
            description="Watch your mailbox for LinkedIn job-alert emails, open their 'See all jobs' link in the LinkedIn app and scan it. Credentials go in backend/.env (EMAIL_USER, EMAIL_APP_PASSWORD)."
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--bg-secondary)', borderRadius: '10px', border: '1px solid var(--border)', marginBottom: '14px' }}>
            <div>
              <p style={{ fontSize: '14px', fontWeight: 600 }}>Watch mailbox</p>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Polls the inbox on the interval below and processes new alerts automatically.</p>
            </div>
            <Toggle checked={form.emailAlerts.enabled} onChange={(v) => setEmail({ enabled: v })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
            <div className="form-group">
              <label className="form-label">Poll every (minutes)</label>
              <input className="form-input" type="number" min={1} value={form.emailAlerts.pollMinutes} onChange={(e) => setEmail({ pollMinutes: parseInt(e.target.value || '5', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Mailbox folder</label>
              <input className="form-input" value={form.emailAlerts.folder} onChange={(e) => setEmail({ folder: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">Max jobs per alert</label>
              <input className="form-input" type="number" min={1} value={form.emailAlerts.maxJobsPerAlert} onChange={(e) => setEmail({ maxJobsPerAlert: parseInt(e.target.value || '25', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Auto-queue for Claude Desktop when pre-score ≥ (0 = off)</label>
              <input className="form-input" type="number" min={0} max={100} value={form.emailAlerts.autoQueueMinPreScore} onChange={(e) => setEmail({ autoQueueMinPreScore: parseInt(e.target.value || '0', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Alert senders (comma separated)</label>
              <input className="form-input" value={form.emailAlerts.senders.join(', ')} onChange={(e) => setEmail({ senders: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Later runs: only emails from the last (minutes)</label>
              <input className="form-input" type="number" min={1} value={form.emailAlerts.recentWindowMinutes} onChange={(e) => setEmail({ recentWindowMinutes: parseInt(e.target.value || '30', 10) })} />
            </div>
            <div className="form-group">
              <label className="form-label">Look back (days, first run)</label>
              <input className="form-input" type="number" min={1} value={form.emailAlerts.lookbackDays} onChange={(e) => setEmail({ lookbackDays: parseInt(e.target.value || '2', 10) })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
            <Toggle checked={form.emailAlerts.autoScan} onChange={(v) => setEmail({ autoScan: v })} label="Open 'See all jobs' and scan" />
            <Toggle checked={form.emailAlerts.captureLinkedJobs} onChange={(v) => setEmail({ captureLinkedJobs: v })} label="Capture jobs linked in the email" />
            <Toggle checked={form.emailAlerts.markSeen} onChange={(v) => setEmail({ markSeen: v })} label="Mark alert emails as read" />
          </div>
        </div>

        {/* Auto-Apply */}
        <div className="card">
          <SectionHeader
            icon={Zap}
            title="Auto-Apply"
            description="Control how AutoApply AI submits applications on your behalf"
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 14px',
                background: 'var(--bg-secondary)',
                borderRadius: '10px',
                border: '1px solid var(--border)',
              }}
            >
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Enable Auto-Apply
                </p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Automatically submit applications for matching jobs without manual approval
                </p>
              </div>
              <Toggle
                checked={form.autoApply.enabled}
                onChange={(v) => setAutoApply({ enabled: v })}
              />
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 14px',
                background: 'var(--bg-secondary)',
                borderRadius: '10px',
                border: `1px solid ${!form.autoApply.enabled ? 'var(--border)' : 'var(--border)'}`,
                opacity: form.autoApply.enabled ? 1 : 0.5,
              }}
            >
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Require Approval for Screening Q&A
                </p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Pause and wait for your approval before submitting AI-generated screening answers
                </p>
              </div>
              <Toggle
                checked={form.autoApply.requireApprovalForScreeningQA}
                onChange={(v) => form.autoApply.enabled && setAutoApply({ requireApprovalForScreeningQA: v })}
              />
            </div>
          </div>
        </div>

        {/* Notifications */}
        <div className="card">
          <SectionHeader
            icon={Bell}
            title="Notifications"
            description="Configure how and when you receive updates about your applications"
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {/* Daily Digest Hour */}
            <div>
              <label className="form-label">Daily Digest Hour</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <input
                  type="range"
                  min={0}
                  max={23}
                  step={1}
                  value={form.notifications.dailyDigestHour}
                  onChange={(e) => setNotifications({ dailyDigestHour: Number(e.target.value) })}
                  style={{ flex: 1, accentColor: 'var(--brand)', cursor: 'pointer' }}
                />
                <div
                  style={{
                    minWidth: '80px',
                    padding: '8px 14px',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: '6px',
                    fontSize: '14px',
                    fontFamily: 'JetBrains Mono',
                    color: 'var(--brand-light)',
                    textAlign: 'center',
                  }}
                >
                  {String(form.notifications.dailyDigestHour).padStart(2, '0')}:00
                </div>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>
                Time (24h) to receive your daily application activity digest
              </p>
            </div>

            {/* Push Notifications */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 14px',
                background: 'var(--bg-secondary)',
                borderRadius: '10px',
                border: '1px solid var(--border)',
              }}
            >
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Push Notifications
                </p>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  Receive browser push notifications for status changes and new offers
                </p>
              </div>
              <Toggle
                checked={form.notifications.enablePushNotifications}
                onChange={(v) => setNotifications({ enablePushNotifications: v })}
              />
            </div>
          </div>
        </div>

        {/* Save Button (bottom) */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', paddingBottom: '16px' }}>
          <button
            className="btn btn-primary btn-lg"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
          >
            <Save size={18} />
            {saveMutation.isPending ? 'Saving…' : 'Save All Settings'}
          </button>
        </div>
      </div>
    </div>
  );
};
