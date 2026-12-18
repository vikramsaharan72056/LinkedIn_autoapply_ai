import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { ChevronDown, ChevronRight, ListChecks, Loader2, Play, Square } from 'lucide-react';
import { apiClient, type DrainLane, type DrainLaneStatus } from '../lib/api';
import { usePlatform, PLATFORMS } from '../lib/platform';
import { Link } from 'react-router-dom';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';

type LaneState = DrainLaneStatus['state'];
const STATE_BADGE: Record<LaneState, string> = { idle: 'pending', running: 'interview', waiting: 'shortlisted', paused: 'shortlisted', done: 'offer', stopped: 'rejected', unavailable: 'pending', error: 'rejected' };
const STATE_LABEL: Record<LaneState, string> = { idle: 'idle', running: 'running', waiting: 'your turn', paused: 'paused at the cap', done: 'done', stopped: 'stopped', unavailable: 'not available', error: 'error, retrying' };
const isActive = (s: LaneState) => s === 'running' || s === 'waiting' || s === 'paused' || s === 'error';

/**
 * "Finish everything": one trigger that drives every job of a board to applied or dropped and keeps going until
 * the list is empty, one lane per board (LinkedIn, Hirist, Job Search) running side by side. The card shows each
 * lane's state, live counts, what the next pass would drop, and the owner's pending turns.
 */
export const FinishCard: React.FC = () => {
  const qc = useQueryClient();
  const { platform } = usePlatform();
  const [cap, setCap] = useState<string>('');
  const [showLog, setShowLog] = useState(false);
  const status = useQuery({ queryKey: ['drain-status'], queryFn: apiClient.drainStatus, refetchInterval: (q) => (q.state.data?.anyRunning ? 5000 : 20000), retry: false });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['drain-status'] });
    qc.invalidateQueries({ queryKey: ['li-jobs'] });
    qc.invalidateQueries({ queryKey: ['autopilot'] });
  };
  const start = useMutation({
    mutationFn: (lanes?: DrainLane[]) => apiClient.drainStart(lanes, cap.trim() ? parseInt(cap, 10) : undefined),
    onSuccess: (r) => {
      toast.success(r.started.length ? `Finishing started: ${r.started.join(', ')}${r.alreadyRunning.length ? ` (already running: ${r.alreadyRunning.join(', ')})` : ''}. Daily cap ${r.dailyApplyCap}.` : 'Already running.');
      setCap('');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stop = useMutation({
    mutationFn: (lanes?: DrainLane[]) => apiClient.drainStop(lanes),
    onSuccess: (r) => {
      toast.success(r.stopped.length ? `Stopped: ${r.stopped.join(', ')}` : 'Nothing was running.');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = status.data;
  const lanes = d?.lanes || [];
  const ordered = [...lanes].sort((a, b) => (a.lane === platform ? -1 : b.lane === platform ? 1 : 0));
  const log = lanes
    .flatMap((l) => l.log.map((e) => ({ ...e, lane: l.label })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 10);
  const busy = start.isPending || stop.isPending;

  const chips = (l: DrainLaneStatus) => {
    const c = l.counts;
    if (l.lane === 'jobsearch') return `${c.applied} drafted · ${c.queued} to go${c.failed ? ` · ${c.failed} failed` : ''}`;
    const parts = [`to assess ${c.toAssess}`, `Desktop queue ${c.queued}`, `to verify ${c.toVerify}`, `ready ${c.ready}`];
    if (c.held) parts.push(`held ${c.held}`);
    parts.push(`applied ${c.applied} (today ${c.appliedToday})`);
    if (c.dropped) parts.push(`dropped ${c.dropped}`);
    if (!isActive(l.state) && c.willDrop) parts.push(`would drop ${c.willDrop}`);
    return parts.join(' · ');
  };

  return (
    <div className="card" style={d?.anyRunning ? { borderColor: 'var(--border-active)' } : undefined}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
        <ListChecks size={16} color={d?.anyRunning ? 'var(--accent-green)' : 'var(--text-muted)'} />
        <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Finish everything</span>
        <span className={`badge badge-${d?.anyRunning ? 'interview' : 'pending'}`}>{d?.anyRunning ? 'running' : 'idle'}</span>
        <span style={{ flex: 1 }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text-muted)' }} title="The daily apply cap for this run (persisted in Settings). Leave empty to keep the current cap.">
          Daily cap
          <input className="input" style={{ width: '64px', padding: '4px 6px', fontSize: '12px' }} placeholder={d ? String(d.dailyApplyCap) : ''} value={cap} onChange={(e) => setCap(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
        </label>
        {d?.anyRunning ? (
          <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => stop.mutate(undefined)}>
            {stop.isPending ? <Loader2 size={14} className="spin" /> : <Square size={14} />} Stop all
          </button>
        ) : (
          <button className="btn btn-primary btn-sm" disabled={busy || !d} onClick={() => start.mutate(undefined)} title="Start every lane: LinkedIn, Hirist and Job Search side by side">
            {start.isPending ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Start all
          </button>
        )}
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
        Drives every job to applied or dropped and keeps going until the lists are empty: drops what cannot be applied (closed, already applied, no Easy Apply, below the score floors), queues the rest for Claude Desktop, applies what you have verified, and tells you when it is your turn (the Desktop prompt, resume checks, held reviews). Lanes run side by side; the run survives restarts and pauses at the daily cap.
      </div>
      {status.isError && <div style={{ fontSize: '12px', color: 'var(--accent-red)' }}>{errMsg(status.error)}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {ordered.map((l) => (
          <div key={l.lane} style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', border: `1px solid ${l.lane === platform ? 'var(--border-active)' : 'transparent'}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <b style={{ fontSize: '12px' }}>{l.label}</b>
              <span className={`badge badge-${STATE_BADGE[l.state]}`}>{STATE_LABEL[l.state]}</span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{chips(l)}</span>
              <span style={{ flex: 1 }} />
              {l.counts.failed > 0 && l.lane !== 'jobsearch' && (
                <Link className="btn btn-ghost btn-sm" to={`${PLATFORMS.find((p) => p.id === l.lane)?.prefix ?? ''}/applications?status=failed`} title={`Open the ${l.counts.failed} failed ${l.label} application(s)`}>
                  View {l.counts.failed} failed
                </Link>
              )}
              {isActive(l.state) ? (
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => stop.mutate([l.lane])} title={`Stop the ${l.label} lane`}>
                  <Square size={12} /> Stop
                </button>
              ) : (
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => start.mutate([l.lane])} title={`Start the ${l.label} lane only`}>
                  <Play size={12} /> Start
                </button>
              )}
            </div>
            {l.message && <div style={{ fontSize: '11px', color: l.state === 'waiting' || l.state === 'paused' ? 'var(--accent-yellow)' : l.state === 'error' ? 'var(--accent-red)' : 'var(--text-secondary)' }}>{l.message}</div>}
          </div>
        ))}
      </div>
      {log.length > 0 && (
        <div style={{ marginTop: '8px' }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setShowLog((v) => !v)} style={{ padding: '2px 4px', fontSize: '11px' }}>
            {showLog ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Recent steps
          </button>
          {showLog && (
            <div style={{ fontFamily: 'monospace', fontSize: '11px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '4px' }}>
              {log.map((e, i) => (
                <div key={i}>
                  [{new Date(e.at).toLocaleTimeString()}] {e.lane}: {e.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
