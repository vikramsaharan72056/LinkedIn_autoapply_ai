import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Zap, Link2, CheckCircle2, AlertCircle, Loader2, ArrowRight } from 'lucide-react';
import { apiClient } from '../lib/api';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';

type Step =
  | 'idle'
  | 'scraping'
  | 'filtering'
  | 'ai_generating'
  | 'done'
  | 'filtered_out'
  | 'error';

interface ProcessResult {
  success: boolean;
  jobId?: string;
  applicationId?: string;
  filterPassed?: boolean;
  filterReason?: string;
  coverLetter?: string;
  error?: string;
}

const STEP_LABELS: Record<string, string> = {
  scraping: '🔍 Scraping job description...',
  filtering: '🎯 Applying your filters...',
  ai_generating: '🤖 Claude is generating your cover letter & resume tailoring...',
  done: '✅ Application materials ready!',
  filtered_out: '⚠️ Job did not pass your filters',
  error: '❌ Something went wrong',
};

export const ApplyPage: React.FC = () => {
  const [url, setUrl] = useState('');
  const [step, setStep] = useState<Step>('idle');
  const [result, setResult] = useState<ProcessResult | null>(null);
  const navigate = useNavigate();

  const POPULAR_PLATFORMS = [
    { icon: '🔗', name: 'LinkedIn', placeholder: 'https://linkedin.com/jobs/view/...' },
    { icon: '📋', name: 'Naukri', placeholder: 'https://naukri.com/job-listings-...' },
    { icon: '🚀', name: 'Wellfound', placeholder: 'https://wellfound.com/jobs/...' },
    { icon: '🦄', name: 'YC Jobs', placeholder: 'https://workatastartup.com/jobs/...' },
    { icon: '🔍', name: 'Indeed', placeholder: 'https://indeed.com/viewjob?jk=...' },
    { icon: '✂️', name: 'Cutshort', placeholder: 'https://cutshort.io/job/...' },
  ];

  const processMutation = useMutation({
    mutationFn: async (jobUrl: string): Promise<ProcessResult> => {
      setStep('scraping');
      await new Promise((r) => setTimeout(r, 800));
      setStep('filtering');
      await new Promise((r) => setTimeout(r, 600));
      setStep('ai_generating');
      const result = await apiClient.processJob(jobUrl);
      return result;
    },
    onSuccess: (data) => {
      setResult(data);
      if (!data.success) {
        setStep('error');
        toast.error(data.error || 'Processing failed');
      } else if (!data.filterPassed) {
        setStep('filtered_out');
        toast.error(`Filtered out: ${data.filterReason}`);
      } else {
        setStep('done');
        toast.success('Application materials generated!');
      }
    },
    onError: (err: any) => {
      setStep('error');
      setResult({ success: false, error: err.message });
      toast.error('Failed to process job URL');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return toast.error('Please enter a job URL');
    setResult(null);
    processMutation.mutate(url.trim());
  };

  const handleViewApplication = () => {
    if (result?.applicationId) {
      navigate(`/applications/${result.applicationId}`);
    }
  };

  const handleReset = () => {
    setStep('idle');
    setResult(null);
    setUrl('');
  };

  const isProcessing = ['scraping', 'filtering', 'ai_generating'].includes(step);

  return (
    <div className="page-wrapper animate-fadeIn">
      <div className="page-header">
        <div>
          <h2 className="page-title">Apply to a Job</h2>
          <p className="page-subtitle">
            Paste any job URL — we'll scrape, filter, and generate your application materials using Claude AI
          </p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: '24px', alignItems: 'start' }}>
        {/* Main panel */}
        <div>
          {/* URL Input */}
          <div className="card" style={{ marginBottom: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Link2 size={18} color="var(--brand-light)" /> Job URL
            </h3>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Paste the job listing URL</label>
                <input
                  id="job-url-input"
                  type="url"
                  className="form-input"
                  placeholder="https://linkedin.com/jobs/view/1234567890"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={isProcessing}
                />
              </div>
              <button
                id="process-job-btn"
                type="submit"
                className="btn btn-primary btn-lg"
                style={{ width: '100%' }}
                disabled={isProcessing || !url}
              >
                {isProcessing ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <Zap size={16} />
                    Process Job URL
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Processing Steps */}
          {step !== 'idle' && (
            <div className="card animate-fadeInUp">
              <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '16px', color: 'var(--text-secondary)' }}>
                Processing Pipeline
              </h3>
              <div className="process-steps">
                {(['scraping', 'filtering', 'ai_generating'] as const).map((s) => {
                  const stepOrder = ['scraping', 'filtering', 'ai_generating'];
                  const currentOrder = stepOrder.indexOf(step);
                  const thisOrder = stepOrder.indexOf(s);
                  const isDone = currentOrder > thisOrder || ['done', 'filtered_out', 'error'].includes(step);
                  const isActive = s === step && isProcessing;
                  const isPending = !isDone && !isActive;

                  return (
                    <div key={s} className="process-step">
                      <div className={`step-icon ${isDone ? 'done' : isActive ? 'loading' : 'pending'}`}>
                        {isDone ? '✅' : isActive ? <Loader2 size={14} color="var(--brand-light)" className="spin" /> : '⏳'}
                      </div>
                      <span className={`step-text ${isDone ? 'done' : isActive ? 'loading' : ''}`}>
                        {STEP_LABELS[s]}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Final result */}
              {step === 'done' && result?.coverLetter && (
                <div style={{ marginTop: '20px' }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 16px',
                    background: 'rgba(16,185,129,0.1)',
                    border: '1px solid rgba(16,185,129,0.3)',
                    borderRadius: 'var(--radius-sm)',
                    marginBottom: '16px',
                  }}>
                    <CheckCircle2 size={16} color="var(--accent-green)" />
                    <span style={{ fontSize: '13px', color: 'var(--accent-green)' }}>
                      Cover letter generated! Review before submitting.
                    </span>
                  </div>
                  <div style={{ marginBottom: '16px' }}>
                    <div className="form-label">Generated Cover Letter Preview</div>
                    <div className="cover-letter-box" style={{ maxHeight: '200px', overflow: 'auto' }}>
                      {result.coverLetter}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '12px' }}>
                    <button className="btn btn-primary" onClick={handleViewApplication}>
                      Review Full Application <ArrowRight size={14} />
                    </button>
                    <button className="btn btn-secondary" onClick={handleReset}>
                      Process Another Job
                    </button>
                  </div>
                </div>
              )}

              {step === 'filtered_out' && (
                <div style={{ marginTop: '16px' }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 16px',
                    background: 'rgba(245,158,11,0.1)',
                    border: '1px solid rgba(245,158,11,0.3)',
                    borderRadius: 'var(--radius-sm)',
                    marginBottom: '16px',
                  }}>
                    <AlertCircle size={16} color="var(--accent-yellow)" />
                    <span style={{ fontSize: '13px', color: 'var(--accent-yellow)' }}>
                      {result?.filterReason}
                    </span>
                  </div>
                  <button className="btn btn-secondary" onClick={handleReset}>
                    Try Another URL
                  </button>
                </div>
              )}

              {step === 'error' && (
                <div style={{ marginTop: '16px' }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 16px',
                    background: 'rgba(239,68,68,0.1)',
                    border: '1px solid rgba(239,68,68,0.3)',
                    borderRadius: 'var(--radius-sm)',
                    marginBottom: '16px',
                  }}>
                    <AlertCircle size={16} color="var(--accent-red)" />
                    <span style={{ fontSize: '13px', color: 'var(--accent-red)' }}>
                      {result?.error}
                    </span>
                  </div>
                  <button className="btn btn-secondary" onClick={handleReset}>
                    Try Again
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sidebar panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Supported platforms */}
          <div className="card">
            <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', color: 'var(--text-secondary)' }}>
              Supported Platforms
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {POPULAR_PLATFORMS.map((p) => (
                <div key={p.name} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '18px' }}>{p.icon}</span>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>{p.name}</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'JetBrains Mono' }}>
                      {p.placeholder.substring(0, 30)}...
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Active filters */}
          <div className="card">
            <h3 style={{ fontSize: '14px', fontWeight: 600, marginBottom: '14px', color: 'var(--text-secondary)' }}>
              Your Active Filters
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {[
                { label: '🌍 Remote Only', value: 'Required' },
                { label: '💰 Min Salary', value: '₹10 LPA' },
                { label: '🛠️ Tech Stack', value: 'NestJS, React, TS...' },
                { label: '👤 Role', value: 'Full Stack / AI' },
              ].map((f) => (
                <div key={f.label} style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                }}>
                  <span style={{ color: 'var(--text-secondary)' }}>{f.label}</span>
                  <span style={{ color: 'var(--brand-light)', fontWeight: 600 }}>{f.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .spin { animation: spin 0.8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
};
