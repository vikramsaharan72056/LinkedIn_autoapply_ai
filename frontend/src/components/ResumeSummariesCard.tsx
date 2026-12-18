import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CheckCircle2, FileText, Save } from 'lucide-react';
import api from '../lib/api';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';

interface Variant {
  id: string;
  label: string;
  headline: string;
  summary: string;
  focus: string[];
  requireDomain?: string[];
  approved: boolean;
  approvedAt?: string;
  problems: string[];
  wouldPick: number;
}
interface Report {
  variants: Variant[];
  masterHeadline: string;
  masterSummary: string;
}

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

const VariantEditor: React.FC<{ v: Variant; onSaved: () => void }> = ({ v, onSaved }) => {
  const [headline, setHeadline] = useState(v.headline);
  const [summary, setSummary] = useState(v.summary);
  useEffect(() => {
    setHeadline(v.headline);
    setSummary(v.summary);
  }, [v.headline, v.summary]);
  const dirty = headline.trim() !== v.headline || summary.trim() !== v.summary;
  const save = useMutation({
    mutationFn: (body: { headline?: string; summary?: string; approved?: boolean }) => api.post(`/local-judge/summaries/${v.id}`, body).then((r) => r.data),
    onSuccess: (_d, body) => {
      toast.success(body.approved === true ? `${v.label} approved` : body.approved === false ? `${v.label} no longer used` : 'Saved; approve it again to use it');
      onSaved();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', padding: '10px', marginBottom: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
        <b>{v.label}</b>
        {v.approved ? (
          <span style={{ color: 'var(--accent-green)', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <CheckCircle2 size={13} /> Approved{v.approvedAt ? ` ${new Date(v.approvedAt).toLocaleDateString()}` : ''}
          </span>
        ) : (
          <span style={{ color: 'var(--accent-yellow)', fontSize: '12px' }}>Not approved: never used</span>
        )}
        <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
          {v.requireDomain ? `only for ${v.requireDomain.join(', ')} jobs · ` : ''}would fit {v.wouldPick} of the jobs applied to so far
        </span>
      </div>
      <label className="form-label">Headline</label>
      <input className="form-input" value={headline} onChange={(e) => setHeadline(e.target.value)} style={{ width: '100%', marginBottom: '6px' }} />
      <label className="form-label">Summary ({words(summary)} words)</label>
      <textarea className="form-input" value={summary} onChange={(e) => setSummary(e.target.value)} rows={6} style={{ width: '100%', fontFamily: 'inherit' }} />
      {v.problems.length > 0 && !dirty && (
        <div style={{ color: 'var(--accent-red)', fontSize: '12px', marginTop: '4px' }}>{v.problems.join(' · ')}</div>
      )}
      <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
        {dirty && (
          <button className="btn btn-secondary btn-sm" disabled={save.isPending} onClick={() => save.mutate({ headline, summary })}>
            <Save size={13} /> Save edits
          </button>
        )}
        {!dirty && !v.approved && (
          <button className="btn btn-primary btn-sm" disabled={save.isPending || v.problems.length > 0} onClick={() => save.mutate({ approved: true })}>
            <CheckCircle2 size={13} /> Approve
          </button>
        )}
        {!dirty && v.approved && (
          <button className="btn btn-ghost btn-sm" disabled={save.isPending} onClick={() => save.mutate({ approved: false })}>
            Stop using
          </button>
        )}
      </div>
    </div>
  );
};

/**
 * Headline + summary versions for LinkedIn resumes (owner choice 2026-10-31): approved once here, then the local judge
 * picks the one that fits each job; with none approved the master's own headline and summary stay.
 */
export const ResumeSummariesCard: React.FC = () => {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const report = useQuery<Report>({ queryKey: ['resume-summaries'], queryFn: () => api.get('/local-judge/summaries').then((r) => r.data), enabled: open, retry: false });
  const approved = report.data?.variants.filter((v) => v.approved).length;
  return (
    <div className="card" style={{ marginBottom: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }} onClick={() => setOpen((o) => !o)}>
        <FileText size={16} />
        <b>Resume headline &amp; summary versions</b>
        <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
          {open && report.data ? `${approved} of ${report.data.variants.length} approved · ` : ''}each job gets the approved version that fits it best
        </span>
        <span style={{ marginLeft: 'auto', fontSize: '12px' }}>{open ? 'Hide' : 'Show'}</span>
      </div>
      {open && (
        <div style={{ marginTop: '10px', fontSize: '13px' }}>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '10px' }}>
            Written only from your master resume. A version is used only after you approve it, and it can't be approved while it names a tool or a number your master doesn't have. Editing a version un-approves it. Jobs that fit no approved version keep your master's own headline and summary.
          </p>
          {report.isLoading && <p>Loading...</p>}
          {report.data?.variants.map((v) => (
            <VariantEditor key={v.id} v={v} onSaved={() => qc.invalidateQueries({ queryKey: ['resume-summaries'] })} />
          ))}
          {report.data && (
            <details style={{ color: 'var(--text-muted)' }}>
              <summary>Your master's own headline and summary (used when no version fits)</summary>
              <p style={{ marginTop: '6px' }}><b>{report.data.masterHeadline}</b></p>
              <p>{report.data.masterSummary}</p>
            </details>
          )}
        </div>
      )}
    </div>
  );
};
