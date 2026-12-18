import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ExternalLink,
  CheckCircle2,
  Edit3,
} from 'lucide-react';
import { apiClient, type Application } from '../lib/api';
import toast from 'react-hot-toast';

const STATUS_OPTIONS = [
  'applied', 'viewed', 'shortlisted',
  'interview_scheduled', 'interview_done', 'offer', 'rejected', 'withdrawn',
];

export const ApplicationDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editingCoverLetter, setEditingCoverLetter] = useState(false);
  const [coverLetterText, setCoverLetterText] = useState('');

  const { data: app, isLoading } = useQuery<Application>({
    queryKey: ['application', id],
    queryFn: () => apiClient.getApplication(id!),
    enabled: !!id,
  });

  useEffect(() => {
    if (app) setCoverLetterText(app.coverLetter || '');
  }, [app]);

  const approveMutation = useMutation({
    mutationFn: () => apiClient.approveApplication(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['application', id] });
      qc.invalidateQueries({ queryKey: ['applications'] });
      toast.success('Application approved and marked as Applied! ✅');
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: (status: string) => apiClient.updateApplicationStatus(id!, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['application', id] });
      toast.success('Status updated');
    },
  });

  if (isLoading) {
    return (
      <div className="page-wrapper">
        <div className="loading-spinner" />
      </div>
    );
  }

  if (!app) return <div className="page-wrapper"><p>Application not found</p></div>;

  const job = app.job;

  return (
    <div className="page-wrapper animate-fadeIn">
      {/* Back */}
      <button
        className="btn btn-ghost btn-sm"
        style={{ marginBottom: '12px' }}
        onClick={() => navigate('/applications')}
      >
        <ArrowLeft size={14} /> Back to Applications
      </button>

      {/* Header */}
      <div className="page-header">
        <div>
          <h2 className="page-title">{job?.company || 'Unknown Company'}</h2>
          <p className="page-subtitle">{job?.title}</p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          {job?.url && (
            <a href={job.url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              <ExternalLink size={14} /> View Job
            </a>
          )}
          {app.status === 'pending_review' && (
            <button
              id="approve-application-btn"
              className="btn btn-primary"
              onClick={() => approveMutation.mutate()}
              disabled={approveMutation.isPending}
            >
              <CheckCircle2 size={16} />
              {approveMutation.isPending ? 'Approving...' : 'Approve & Submit'}
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: '12px', alignItems: 'start' }}>
        {/* Left column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Cover Letter */}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600 }}>✉️ Cover Letter</h3>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setEditingCoverLetter(!editingCoverLetter)}
              >
                <Edit3 size={13} /> {editingCoverLetter ? 'Preview' : 'Edit'}
              </button>
            </div>
            {editingCoverLetter ? (
              <textarea
                className="form-input"
                value={coverLetterText}
                onChange={(e) => setCoverLetterText(e.target.value)}
                style={{ minHeight: '300px' }}
              />
            ) : (
              <div className="cover-letter-box">{app.coverLetter || 'No cover letter generated.'}</div>
            )}
          </div>

          {/* Screening Q&A */}
          {app.screeningQA && app.screeningQA.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>
                🤖 Screening Answers (Claude Generated)
              </h3>
              <div className="qa-list">
                {app.screeningQA.map((qa, i) => (
                  <div key={i} className="qa-item">
                    <div className="qa-question">Q{i + 1}: {qa.question}</div>
                    <div className="qa-answer">{qa.answer}</div>
                    {qa.confidence && (
                      <div className="qa-confidence">
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          Confidence: {qa.confidence}/10
                        </span>
                        <div className="confidence-bar">
                          <div
                            className="confidence-fill"
                            style={{ width: `${qa.confidence * 10}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Job Description */}
          {job?.jdText && (
            <div className="card">
              <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px' }}>📄 Job Description</h3>
              <div style={{
                background: 'var(--bg-secondary)',
                borderRadius: 'var(--radius-sm)',
                padding: '16px',
                fontSize: '13px',
                lineHeight: '1.8',
                color: 'var(--text-secondary)',
                whiteSpace: 'pre-wrap',
                maxHeight: '400px',
                overflowY: 'auto',
              }}>
                {job.jdText}
              </div>
            </div>
          )}
        </div>

        {/* Right sidebar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Job Info */}
          <div className="card">
            <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', color: 'var(--text-secondary)' }}>
              Job Details
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {[
                { label: 'Platform', value: job?.platform },
                { label: 'Remote', value: job?.isRemote ? '✅ Yes' : '❌ No' },
                { label: 'Salary', value: job?.salaryRaw || '—' },
                { label: 'Location', value: job?.location || '—' },
                { label: 'Applied', value: new Date(app.appliedAt || app.createdAt || app.updatedAt).toLocaleDateString('en-IN') },
              ].map((item) => (
                <div key={item.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>{item.label}</span>
                  <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Status Update */}
          <div className="card">
            <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', color: 'var(--text-secondary)' }}>
              Update Status
            </h3>
            <select
              className="form-select"
              value={app.status}
              onChange={(e) => updateStatusMutation.mutate(e.target.value)}
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())}
                </option>
              ))}
            </select>
          </div>

          {/* Tech Stack */}
          {job?.techStack && job.techStack.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', color: 'var(--text-secondary)' }}>
                Tech Stack
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {job.techStack.map((tech: string) => (
                  <span
                    key={tech}
                    style={{
                      padding: '3px 10px',
                      background: 'var(--brand-glow)',
                      border: '1px solid var(--border-active)',
                      borderRadius: '20px',
                      fontSize: '11px',
                      color: 'var(--brand-light)',
                      fontWeight: 600,
                    }}
                  >
                    {tech}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
