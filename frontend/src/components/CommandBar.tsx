import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, Loader2, Send, Terminal, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, type CommandRecord } from '../lib/api';
import { requestError } from '../lib/outreach';

const statusClass = (s: CommandRecord['status']) =>
  s === 'done' ? 'badge-applied' : s === 'failed' ? 'badge-rejected' : s === 'pending' ? 'badge-shortlisted' : s === 'rejected' ? 'badge-viewed' : 'badge-pending';

const EXAMPLES = ['status', 'scan everything', 'show jobs above 70', 'apply to jobs above 60, top 3', 'prepare HR messages', 'check my connection requests', "publish today's post"];

/**
 * The command bar: type what the system should do. Safe actions run at once; outward ones
 * (messages, connection requests, posts, profile edits) appear below as pending until confirmed.
 */
export const CommandBar: React.FC = () => {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [last, setLast] = useState<{ explanation: string; suggestions?: string[]; recordId?: string } | null>(null);
  const commands = useQuery({ queryKey: ['commands'], queryFn: () => apiClient.commandsList(12), refetchInterval: 4000, retry: false });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['commands'] });
    qc.invalidateQueries({ queryKey: ['li-jobs'] });
    qc.invalidateQueries({ queryKey: ['outreach'] });
    qc.invalidateQueries({ queryKey: ['autopilot'] });
  };
  const run = useMutation({
    mutationFn: (t: string) => apiClient.commandRun(t),
    onSuccess: (r) => {
      if (!r.record) {
        setLast({ explanation: r.parsed.explanation, suggestions: r.parsed.suggestions });
        return;
      }
      setLast({ explanation: r.parsed.explanation, recordId: r.record.id });
      setText('');
      if (r.record.status === 'pending') toast(`Needs your confirmation below: ${r.parsed.explanation}`);
      else toast.success(r.parsed.explanation);
      refresh();
    },
    onError: (e) => toast.error(requestError(e)),
  });
  const confirm = useMutation({ mutationFn: (id: string) => apiClient.commandConfirm(id), onSuccess: () => { toast('Running...'); refresh(); }, onError: (e) => toast.error(requestError(e)) });
  const reject = useMutation({ mutationFn: (id: string) => apiClient.commandReject(id), onSuccess: refresh, onError: (e) => toast.error(requestError(e)) });

  const all = commands.data || [];
  const pending = all.filter((c) => c.status === 'pending');
  const running = all.filter((c) => c.status === 'running');
  const lastRecord = last?.recordId ? all.find((c) => c.id === last.recordId) : undefined;
  const history = all.filter((c) => c.status !== 'pending').slice(0, 6);

  return (
    <div className="card" style={{ marginBottom: '16px', padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <Terminal size={18} color="var(--brand-light)" />
        <input
          className="form-input"
          style={{ flex: 1 }}
          placeholder='Tell the system what to do, e.g. "apply to jobs above 60" or "send the HR message to Quik Hire"'
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && text.trim() && !run.isPending) run.mutate(text.trim()); }}
        />
        <button className="btn btn-primary" onClick={() => text.trim() && run.mutate(text.trim())} disabled={run.isPending || !text.trim()}>
          {run.isPending ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Run
        </button>
      </div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
        {EXAMPLES.map((ex) => (
          <button key={ex} className="btn btn-ghost btn-sm" style={{ padding: '2px 8px', fontSize: '11px' }} onClick={() => setText(ex)}>{ex}</button>
        ))}
        <button className="btn btn-ghost btn-sm" style={{ padding: '2px 8px', fontSize: '11px' }} onClick={() => run.mutate('help')}>help</button>
      </div>

      {last && !last.recordId && (
        <div style={{ marginTop: '8px', fontSize: '12px', color: 'var(--accent-yellow)' }}>
          {last.explanation}.{last.suggestions?.length ? <> Try: {last.suggestions.map((s) => <button key={s} className="btn btn-ghost btn-sm" style={{ padding: '0 6px' }} onClick={() => setText(s)}>{s}</button>)}</> : null}
        </div>
      )}
      {lastRecord && (
        <div style={{ marginTop: '8px', fontSize: '12px' }}>
          <span className={`badge ${statusClass(lastRecord.status)}`}>{lastRecord.status}</span> <b>{last?.explanation}</b>
          {lastRecord.result && <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0', fontSize: '12px', color: 'var(--text-secondary)', maxHeight: '220px', overflow: 'auto' }}>{lastRecord.result}</pre>}
          {lastRecord.status === 'running' && <span style={{ color: 'var(--text-muted)' }}> working...</span>}
        </div>
      )}
      {running.filter((c) => c.id !== lastRecord?.id).map((c) => (
        <div key={c.id} style={{ marginTop: '6px', fontSize: '12px', color: 'var(--text-muted)' }}><Loader2 size={12} className="spin" /> {c.text}</div>
      ))}

      {pending.length > 0 && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600, marginBottom: '6px' }}>Waiting for your confirmation</div>
          {pending.map((c) => (
            <div key={c.id} style={{ border: '1px solid var(--accent-yellow)', borderRadius: 'var(--radius-sm)', padding: '10px', marginBottom: '8px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>You said: "{c.text}"</div>
              <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0', fontSize: '12px' }}>{c.preview}</pre>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button className="btn btn-primary btn-sm" onClick={() => confirm.mutate(c.id)} disabled={confirm.isPending}><Check size={14} /> Confirm and run</button>
                <button className="btn btn-ghost btn-sm" onClick={() => reject.mutate(c.id)} disabled={reject.isPending}><X size={14} /> Drop</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: '10px' }}>
          <button className="btn btn-ghost btn-sm" style={{ padding: '0 4px', fontSize: '11px' }} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />} recent commands ({history.length})
          </button>
          {showHistory && history.map((c) => (
            <div key={c.id} style={{ fontSize: '11px', marginTop: '4px', color: 'var(--text-secondary)' }}>
              <span className={`badge ${statusClass(c.status)}`}>{c.status}</span> {new Date(c.createdAt).toLocaleTimeString()} · {c.text}
              {c.result && <span style={{ color: 'var(--text-muted)' }}> · {c.result.split('\n')[0].slice(0, 140)}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
