import React, { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { RefreshCw, Save } from 'lucide-react';

const LinkedInIcon = ({ size = 18, color = '#0a66c2' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} xmlns="http://www.w3.org/2000/svg">
    <path d="M20.447 20.452H17.21v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.984V9h3.102v1.561h.046c.432-.818 1.487-1.681 3.061-1.681 3.273 0 3.876 2.154 3.876 4.956v6.616zM5.337 7.433a1.8 1.8 0 1 1 0-3.6 1.8 1.8 0 0 1 0 3.6zm1.554 13.019H3.783V9h3.108v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
  </svg>
);

const GithubIcon = ({ size = 18, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} xmlns="http://www.w3.org/2000/svg">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
); import { apiClient } from '../lib/api';
import toast from 'react-hot-toast';
import { AnswerBankEditor } from '../components/AnswerBankEditor';

export const ProfilePage: React.FC = () => {
  const [linkedInData, setLinkedInData] = useState({
    summary: '',
    skills: '',
    experience: '',
    resumeText: '',
  });

  const { data: resume, isLoading: resumeLoading, refetch } = useQuery({
    queryKey: ['resume'],
    queryFn: apiClient.getProfileResume,
  });

  const syncGitHubMutation = useMutation({
    mutationFn: apiClient.syncGitHub,
    onSuccess: () => {
      toast.success('GitHub profile synced! ✅');
      refetch();
    },
    onError: () => toast.error('GitHub sync failed'),
  });

  const updateLinkedInMutation = useMutation({
    mutationFn: () =>
      apiClient.updateLinkedInProfile({
        summary: linkedInData.summary,
        skills: linkedInData.skills.split(',').map((s) => s.trim()),
        experience: [],
        projects: [],
        education: [],
        resumeText: linkedInData.resumeText,
      }),
    onSuccess: () => {
      toast.success('LinkedIn profile updated! ✅');
      refetch();
    },
    onError: () => toast.error('Update failed'),
  });

  return (
    <div className="page-wrapper animate-fadeIn">
      <div className="page-header">
        <div>
          <h2 className="page-title">Profile</h2>
          <p className="page-subtitle">Manage your resume data — used by Claude to generate applications</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
        {/* LinkedIn Section */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
            <div style={{
              width: '36px', height: '36px', borderRadius: '8px',
              background: 'rgba(10,102,194,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center'
            }}>
              <LinkedInIcon size={18} color="#0a66c2" />
            </div>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600 }}>LinkedIn Profile</h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Paste your profile data manually</p>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Professional Summary</label>
            <textarea
              className="form-input"
              rows={4}
              placeholder="Full Stack Engineer with 3+ years building scalable AI-powered applications..."
              value={linkedInData.summary}
              onChange={(e) => setLinkedInData({ ...linkedInData, summary: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Skills (comma-separated)</label>
            <input
              type="text"
              className="form-input"
              placeholder="NestJS, React, TypeScript, AWS, LangChain, PostgreSQL..."
              value={linkedInData.skills}
              onChange={(e) => setLinkedInData({ ...linkedInData, skills: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Full Resume Text</label>
            <textarea
              className="form-input"
              rows={10}
              placeholder="Paste your complete resume text here — Claude will use this to tailor applications..."
              value={linkedInData.resumeText}
              onChange={(e) => setLinkedInData({ ...linkedInData, resumeText: e.target.value })}
            />
          </div>

          <button
            className="btn btn-primary"
            style={{ width: '100%' }}
            onClick={() => updateLinkedInMutation.mutate()}
            disabled={updateLinkedInMutation.isPending}
          >
            <Save size={14} />
            {updateLinkedInMutation.isPending ? 'Saving...' : 'Save Profile'}
          </button>
        </div>

        {/* GitHub Section */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <div style={{
                width: '36px', height: '36px', borderRadius: '8px',
                background: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}>
                <GithubIcon size={18} color="var(--text-primary)" />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 600 }}>GitHub Profile</h3>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Auto-sync repos & projects</p>
              </div>
            </div>

            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px', lineHeight: 1.7 }}>
              We'll fetch your top 30 repos, their READMEs, and pinned projects to build your tech narrative.
              Make sure <code style={{ background: 'var(--bg-secondary)', padding: '1px 6px', borderRadius: '4px' }}>GITHUB_USERNAME</code> is set in your <code style={{ background: 'var(--bg-secondary)', padding: '1px 6px', borderRadius: '4px' }}>.env</code>.
            </p>

            <button
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={() => syncGitHubMutation.mutate()}
              disabled={syncGitHubMutation.isPending}
            >
              <RefreshCw size={14} />
              {syncGitHubMutation.isPending ? 'Syncing...' : 'Sync GitHub Now'}
            </button>
          </div>

          {/* Master Resume Preview */}
          <div className="card">
            <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px' }}>
              📄 Master Resume Preview
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
              This is what Claude sees when generating your applications
            </p>
            {resumeLoading ? (
              <div className="loading-spinner" style={{ margin: '20px auto', width: '24px', height: '24px', borderWidth: '2px' }} />
            ) : resume ? (
              <div style={{
                background: 'var(--bg-secondary)',
                borderRadius: 'var(--radius-sm)',
                padding: '14px',
                fontSize: '12px',
                fontFamily: 'JetBrains Mono',
                color: 'var(--text-secondary)',
                whiteSpace: 'pre-wrap',
                maxHeight: '300px',
                overflowY: 'auto',
                lineHeight: 1.7,
              }}>
                {typeof resume === 'string' ? resume : JSON.stringify(resume, null, 2)}
              </div>
            ) : (
              <div className="empty-state" style={{ padding: '30px 0' }}>
                <p>No profile data yet. Add your LinkedIn data or sync GitHub above.</p>
              </div>
            )}
          </div>
        </div>
      </div>
      <div style={{ marginTop: '24px' }}>
        <AnswerBankEditor />
      </div>
    </div>
  );
};
