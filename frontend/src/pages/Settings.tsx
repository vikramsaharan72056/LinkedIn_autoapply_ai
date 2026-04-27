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
import { apiClient } from '../lib/api';
import toast from 'react-hot-toast';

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
};

function SectionHeader({ icon: Icon, title, description }: {
  icon: React.ElementType;
  title: string;
  description: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '24px' }}>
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

  if (isLoading) {
    return (
      <div className="page-wrapper animate-fadeIn">
        <div className="page-header">
          <div>
            <h2 className="page-title">Settings</h2>
            <p className="page-subtitle">Configure your AutoApply AI preferences</p>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

        {/* Job Filters */}
        <div className="card">
          <SectionHeader
            icon={Filter}
            title="Job Filters"
            description="Define criteria for jobs AutoApply should target"
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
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

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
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

        {/* Auto-Apply */}
        <div className="card">
          <SectionHeader
            icon={Zap}
            title="Auto-Apply"
            description="Control how AutoApply AI submits applications on your behalf"
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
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
                padding: '16px 20px',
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

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Daily Digest Hour */}
            <div>
              <label className="form-label">Daily Digest Hour</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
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
                padding: '16px 20px',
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
