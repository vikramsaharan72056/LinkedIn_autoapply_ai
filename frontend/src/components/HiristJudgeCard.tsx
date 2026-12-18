import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CheckCircle2, FileDown, Gavel, Loader2, Play } from 'lucide-react';
import { API_BASE, apiClient } from '../lib/api';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';

/**
 * The internal judge for Hirist (owner rule): no Claude Desktop assessment and no per-job resume. In scope
 * (a MERN or Python/AI signal) means apply with the one standing resume the owner verified once; otherwise drop.
 */
export const HiristJudgeCard: React.FC = () => {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['hirist-judge'], queryFn: apiClient.hiristJudgeStatus, refetchInterval: 20000, retry: false });
  const [mern, setMern] = useState('');
  const [py, setPy] = useState('');
  const [editing, setEditing] = useState(false);
  const [pdfOpened, setPdfOpened] = useState(false);
  useEffect(() => {
    if (!editing && status.data) {
      setMern(status.data.families.mern.join(', '));
      setPy(status.data.families.pythonAi.join(', '));
    }
  }, [status.data, editing]);
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['hirist-judge'] });
    qc.invalidateQueries({ queryKey: ['li-jobs'] });
    qc.invalidateQueries({ queryKey: ['autopilot'] });
    qc.invalidateQueries({ queryKey: ['drain-status'] });
  };
  const update = useMutation({
    mutationFn: (p: Parameters<typeof apiClient.hiristJudgeUpdate>[0]) => apiClient.hiristJudgeUpdate(p),
    onSuccess: () => {
      toast.success('Judge settings saved.');
      setEditing(false);
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const verify = useMutation({
    mutationFn: (verified: boolean) => apiClient.hiristJudgeVerify(verified),
    onSuccess: (r, verified) => {
      toast.success(verified ? `Standing resume verified. ${r.applicationsUpdated} Hirist application(s) unlocked; autopilot applies to them from here.` : 'Verification withdrawn; Hirist applications wait again.');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const run = useMutation({
    mutationFn: () => apiClient.hiristJudgeRun(),
    onSuccess: (r) => {
      toast.success(r.judged ? `Judged ${r.judged}: ${r.inScope} in scope, ${r.outOfScope} dropped as out of scope.` : 'Nothing waiting for a verdict.');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = status.data;
  const verified = !!d?.resumeVerifiedAt;
  return (
    <div className="card" style={d?.enabled && !verified ? { borderColor: 'var(--accent-yellow)' } : undefined}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
        <Gavel size={16} color={d?.enabled ? 'var(--accent-green)' : 'var(--text-muted)'} />
        <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Hirist judge</span>
        <span className={`badge badge-${d?.enabled ? 'applied' : 'pending'}`}>{d?.enabled ? 'internal rules' : 'off (Claude Desktop)'}</span>
        <span style={{ flex: 1 }} />
        <button className="btn btn-secondary btn-sm" disabled={!d || run.isPending || !!d?.running} onClick={() => run.mutate()} title="Judge every waiting Hirist job now (autopilot also does this each cycle)">
          {run.isPending || d?.running ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Judge now{d?.waiting ? ` (${d.waiting} waiting)` : ''}
        </button>
        <button className="btn btn-ghost btn-sm" disabled={!d || update.isPending} onClick={() => update.mutate({ enabled: !d?.enabled })}>
          {d?.enabled ? 'Switch off' : 'Switch on'}
        </button>
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
        Hirist jobs are judged here, not by Claude Desktop: a job with a MERN or a Python/AI signal in its title or description is in scope and gets an application with your one standing resume; a job with neither is dropped as out of scope. Autopilot then applies to the in-scope ones on its own. LinkedIn keeps its full assessment and per-job resume.
      </div>
      {status.isError && <div style={{ fontSize: '12px', color: 'var(--accent-red)' }}>{errMsg(status.error)}</div>}
      {d && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', fontSize: '12px', marginBottom: '8px' }}>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Waiting for a verdict</div><b>{d.waiting}</b></div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>In scope</div><b style={{ color: 'var(--accent-green)' }}>{d.judgedInScope}</b></div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }}><div style={{ color: 'var(--text-muted)' }}>Dropped as out of scope</div><b>{d.droppedOutOfScope}</b></div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '8px' }} title="In-scope applications that cannot apply until the standing resume is verified"><div style={{ color: 'var(--text-muted)' }}>Blocked on resume check</div><b style={{ color: d.applicationsWaitingForYourResumeCheck ? 'var(--accent-yellow)' : undefined }}>{d.applicationsWaitingForYourResumeCheck}</b></div>
          </div>
          {d.awaitingDetails > 0 && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '8px' }}>
              {d.awaitingDetails} job{d.awaitingDetails === 1 ? '' : 's'} without a description yet (the Hirist scan fills them in; titles that name another stack were already dropped). They are kept out of the Claude Desktop queue.
            </div>
          )}
          <div style={{ padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: `1px solid ${verified ? 'var(--accent-green)' : 'var(--accent-yellow)'}`, background: 'var(--bg-secondary)', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
            {verified ? (
              <>
                <CheckCircle2 size={16} color="var(--accent-green)" />
                <span style={{ fontSize: '12px', flex: 1 }}>
                  Standing resume <code>{d.resumeSource}</code> verified {new Date(d.resumeVerifiedAt!).toLocaleString()}. Every in-scope Hirist job applies with it.
                </span>
                <a className="btn btn-secondary btn-sm" href={`${API_BASE}${d.standingResumeUrl}`} target="_blank" rel="noreferrer">
                  <FileDown size={14} /> Open the PDF
                </a>
                <button className="btn btn-ghost btn-sm" disabled={verify.isPending} onClick={() => verify.mutate(false)}>Withdraw</button>
              </>
            ) : (
              <>
                <span style={{ fontSize: '12px', flex: 1, color: 'var(--accent-yellow)' }}>
                  <b>One-time check.</b> The standing resume is <code>{d.resumeSource}</code>{d.sourceExists ? '' : ' (file missing: put your PDF there)'}. Open it, read it, then confirm once; from then on every in-scope Hirist job applies with it and nothing else waits for you. To use a different PDF, replace that file first.
                </span>
                <a className="btn btn-secondary btn-sm" href={`${API_BASE}${d.standingResumeUrl}`} target="_blank" rel="noreferrer" onClick={() => setPdfOpened(true)} style={!d.sourceExists ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
                  <FileDown size={14} /> Open the PDF
                </a>
                <button className="btn btn-primary btn-sm" disabled={verify.isPending || !pdfOpened || !d.sourceExists} title={pdfOpened ? '' : 'Open the PDF first'} onClick={() => verify.mutate(true)}>
                  {verify.isPending ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} This is my Hirist resume
                </button>
              </>
            )}
          </div>
          <details onToggle={(e) => setEditing((e.target as HTMLDetailsElement).open)}>
            <summary style={{ fontSize: '12px', cursor: 'pointer', color: 'var(--text-muted)' }}>In-scope keywords (MERN · Python/AI) and base score {d.baseScore}</summary>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '8px' }}>
              <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                MERN signals
                <textarea className="input" rows={3} value={mern} onChange={(e) => setMern(e.target.value)} style={{ width: '100%', fontSize: '12px', marginTop: '4px' }} />
              </label>
              <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Python / AI signals
                <textarea className="input" rows={3} value={py} onChange={(e) => setPy(e.target.value)} style={{ width: '100%', fontSize: '12px', marginTop: '4px' }} />
              </label>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
              <button className="btn btn-primary btn-sm" disabled={update.isPending} onClick={() => update.mutate({ families: { mern: mern.split(',').map((s) => s.trim()).filter(Boolean), pythonAi: py.split(',').map((s) => s.trim()).filter(Boolean) } })}>
                Save keywords
              </button>
            </div>
          </details>
          {d.lastRun && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px' }}>
              Last run {new Date(d.lastRun.at).toLocaleTimeString()}: {d.lastRun.judged} judged, {d.lastRun.inScope} in scope, {d.lastRun.outOfScope} dropped.
              {d.lastRun.examples.length > 0 && (
                <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                  {d.lastRun.examples.slice(0, 6).map((x, i) => (
                    <li key={i}>
                      {x.verdict === 'apply' ? 'apply' : 'drop'}: {x.title} @ {x.company} ({x.why})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
