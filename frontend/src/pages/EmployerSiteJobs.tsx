import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CheckCircle2, EyeOff, ExternalLink, Globe, RefreshCw, Undo2 } from 'lucide-react';
import api from '../lib/api';

interface ExternalJob {
  id: string;
  title: string;
  company: string;
  location: string;
  isRemote: boolean;
  postedText: string;
  applicantsText: string;
  salaryRaw: string;
  preScore: number | null;
  preScoreReasons: string[];
  source: string;
  scrapedAt: string;
  linkedinUrl: string;
  employerUrl: string | null;
}

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';
const scoreColor = (s: number | null) => (s == null ? 'var(--text-muted)' : s >= 60 ? 'var(--accent-green)' : s >= 40 ? 'var(--accent-yellow)' : 'var(--text-muted)');

/**
 * LinkedIn jobs that apply on the employer's own site (owner request 2026-11-09). AutoApply cannot submit these, so
 * they are listed apart with direct links: the employer's form when LinkedIn shows it, else the LinkedIn job page
 * (its Apply button goes to the employer). Mark one applied once done, or hide it.
 */
export const EmployerSiteJobsPage: React.FC = () => {
  const qc = useQueryClient();
  const [days, setDays] = useState(14);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'open' | 'applied' | 'hidden'>('open');
  const [minScore, setMinScore] = useState(40);
  const list = useQuery<ExternalJob[]>({
    queryKey: ['external-jobs', days, q, show],
    queryFn: () => api.get('/linkedin/external-jobs', { params: { days, q: q || undefined, show } }).then((r) => r.data),
  });
  const mark = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'applied' | 'hide' | 'unhide' }) => api.post(`/linkedin/external-jobs/${id}/mark`, { action }).then((r) => r.data),
    onSuccess: (_d, v) => {
      toast.success(v.action === 'applied' ? 'Marked as applied' : v.action === 'hide' ? 'Hidden' : 'Back in the list');
      qc.invalidateQueries({ queryKey: ['external-jobs'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const rows = (list.data || []).filter((j) => show !== 'open' || (j.preScore ?? 0) >= minScore);

  return (
    <div className="page-wrapper animate-fadeIn">
      <div className="page-header">
        <div>
          <h2 className="page-title">Employer-site jobs</h2>
          <p className="page-subtitle">LinkedIn jobs without Easy Apply: apply on the company's own site. {rows.length} shown.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => list.refetch()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="filter-bar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <input className="form-input" style={{ width: '220px' }} placeholder="Search title, company, city" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="form-select" style={{ width: 'auto' }} value={days} onChange={(e) => setDays(parseInt(e.target.value, 10))}>
          {[1, 3, 7, 14, 30].map((d) => (
            <option key={d} value={d}>
              Found in the last {d} day{d === 1 ? '' : 's'}
            </option>
          ))}
        </select>
        {show === 'open' && (
          <select className="form-select" style={{ width: 'auto' }} value={minScore} onChange={(e) => setMinScore(parseInt(e.target.value, 10))}>
            {[0, 30, 40, 50, 60, 70].map((s) => (
              <option key={s} value={s}>
                Pre-score {s}+
              </option>
            ))}
          </select>
        )}
        <select className="form-select" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value as any)}>
          <option value="open">To apply</option>
          <option value="applied">Applied by you</option>
          <option value="hidden">Hidden</option>
        </select>
      </div>

      {list.isLoading && <p>Loading...</p>}
      {list.isError && <p style={{ color: 'var(--accent-red)' }}>{errMsg(list.error)}</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {rows.map((j) => (
          <div key={j.id} className="card" style={{ padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, color: scoreColor(j.preScore), minWidth: '28px' }} title={(j.preScoreReasons || []).join('\n')}>
                {j.preScore ?? '-'}
              </span>
              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <a href={j.employerUrl || j.linkedinUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                  {j.title}
                </a>
                <div style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
                  {j.company} · {j.location || 'location not given'}
                  {j.isRemote ? ' · remote' : ''}
                  {j.salaryRaw ? ` · ${j.salaryRaw}` : ''}
                </div>
                <div style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                  {[j.postedText, j.applicantsText, `found ${new Date(j.scrapedAt).toLocaleDateString()} via ${j.source}`].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {j.employerUrl && (
                  <a className="btn btn-primary btn-sm" href={j.employerUrl} target="_blank" rel="noreferrer">
                    <Globe size={13} /> Employer site
                  </a>
                )}
                <a className={`btn btn-sm ${j.employerUrl ? 'btn-secondary' : 'btn-primary'}`} href={j.linkedinUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} /> LinkedIn job
                </a>
                {show === 'open' ? (
                  <>
                    <button className="btn btn-secondary btn-sm" disabled={mark.isPending} onClick={() => mark.mutate({ id: j.id, action: 'applied' })}>
                      <CheckCircle2 size={13} /> I applied
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => mark.mutate({ id: j.id, action: 'hide' })}>
                      <EyeOff size={13} /> Hide
                    </button>
                  </>
                ) : (
                  <button className="btn btn-ghost btn-sm" disabled={mark.isPending} onClick={() => mark.mutate({ id: j.id, action: 'unhide' })}>
                    <Undo2 size={13} /> Back to list
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
        {list.isSuccess && !rows.length && <p style={{ color: 'var(--text-muted)' }}>No jobs match these filters.</p>}
      </div>
    </div>
  );
};
