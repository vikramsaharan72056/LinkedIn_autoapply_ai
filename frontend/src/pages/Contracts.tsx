import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Copy, ExternalLink, Plus, RefreshCw, Send } from 'lucide-react';
import api from '../lib/api';

interface Lead {
  id: string;
  source: string;
  company: string;
  title: string;
  url: string;
  applyUrl: string | null;
  pay: string;
  eligibility: string;
  description: string;
  tier: string;
  inScope: boolean;
  score: number;
  why: string;
  status: string;
  postedAt: string | null;
  deadline: string | null;
  appliedAt: string | null;
  followUpAt: string | null;
  notes: string;
  engine: { status: string; error?: string; questions: number } | null;
}
interface Status {
  byStatus: Record<string, number>;
  lastHuntAt?: string;
  lastHuntSummary?: string;
  hunting: boolean;
  lastXingAt?: string;
  lastXingSummary?: string;
  xingRunning?: boolean;
}
interface Template {
  group: string;
  name: string;
  file: string;
  text: string;
}

const STATUSES = ['new', 'shortlisted', 'applied', 'interview', 'won', 'lost', 'skipped'];
const SOURCE: Record<string, string> = { himalayas: 'Himalayas', hn: 'Hacker News', xing: 'XING', import: 'Google Jobs', manual: 'Added', upwork: 'Upwork' };
const isFullTime = (l: Lead) => /^full[- ]?time\b(?! contract)/i.test(l.pay || '');
const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const daysLeft = (iso: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null);

/**
 * Contracts board: freelance / contract leads from the owner's Google Jobs kit, Himalayas (Contractor roles) and
 * Hacker News "Who is hiring?". Judged by the same rules as Hirist (MERN or Python/AI, excluded stacks, under 5
 * years asked, open to India). Leads with an employer page can go to the apply engine (review-first still applies);
 * Hacker News and Upwork leads are applied by hand with the kit's proposals.
 */
export const ContractsPage: React.FC = () => {
  const qc = useQueryClient();
  const [tab, setTab] = useState('open');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | 'full-time' | 'contract'>('all');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ company: '', title: '', url: '', pay: '' });
  const statusQ = useQuery<Status>({ queryKey: ['contracts-status'], queryFn: () => api.get('/contracts/status').then((r) => r.data), refetchInterval: 30000 });
  const list = useQuery<Lead[]>({
    queryKey: ['contracts', tab, q],
    queryFn: () => api.get('/contracts', { params: { status: tab === 'open' ? undefined : tab, q: q || undefined } }).then((r) => r.data),
    refetchInterval: 30000,
  });
  const shown = (list.data || []).filter((l) => kind === 'all' || isFullTime(l) === (kind === 'full-time'));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['contracts'] });
    qc.invalidateQueries({ queryKey: ['contracts-status'] });
  };
  const hunt = useMutation({ mutationFn: () => api.post('/contracts/hunt').then((r) => r.data), onSuccess: (r: any) => (toast.success(r.summary), refresh()), onError: (e) => toast.error(errMsg(e)) });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: string; body: any }) => api.patch(`/contracts/${id}`, body).then((r) => r.data), onSuccess: refresh, onError: (e) => toast.error(errMsg(e)) });
  const engine = useMutation({
    mutationFn: (id: string) => api.post(`/contracts/${id}/engine`).then((r) => r.data),
    onSuccess: () => (toast.success('Sent to the apply engine; it shows on the WhatsApp page for review'), refresh()),
    onError: (e) => toast.error(errMsg(e)),
  });
  const add = useMutation({
    mutationFn: () => api.post('/contracts', form).then((r) => r.data),
    onSuccess: (r: any) => (toast.success(r.added ? (r.inScope ? 'Lead added' : 'Added, but out of scope (see Skipped)') : 'Already on the board'), setAdding(false), setForm({ company: '', title: '', url: '', pay: '' }), refresh()),
    onError: (e) => toast.error(errMsg(e)),
  });
  const s = statusQ.data;
  const n = (k: string) => s?.byStatus?.[k] || 0;
  const open = n('new') + n('shortlisted') + n('applied') + n('interview');

  return (
    <div className="page-content">
      <div className="page-header" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <div>
          <h2>Remote and contract leads</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
            Contract roles from your Google Jobs kit, Himalayas and Hacker News, plus full-time remote roles from Himalayas (open to India) and XING, judged by the MERN / Python-AI rules. {s?.lastHuntAt ? `Last hunt ${day(s.lastHuntAt)}: ${s.lastHuntSummary}` : 'Not hunted yet.'}{s?.xingRunning ? ' Reading XING now...' : s?.lastXingSummary ? ` ${s.lastXingSummary} (${day(s.lastXingAt || null)}).` : ''}
          </p>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
          <button className="btn btn-secondary btn-sm" onClick={() => setAdding((a) => !a)}>
            <Plus size={13} /> Add lead
          </button>
          <button className="btn btn-primary btn-sm" disabled={hunt.isPending || s?.hunting} onClick={() => hunt.mutate()}>
            <RefreshCw size={13} /> {hunt.isPending || s?.hunting ? 'Hunting...' : 'Hunt now'}
          </button>
        </div>
      </div>

      {adding && (
        <div className="card" style={{ marginBottom: '12px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {(['company', 'title', 'url', 'pay'] as const).map((k) => (
            <input key={k} className="input" style={{ flex: k === 'url' ? 2 : 1, minWidth: '140px' }} placeholder={k === 'url' ? 'Posting URL (Upwork, job page...)' : k === 'pay' ? 'Pay / rate (optional)' : k[0].toUpperCase() + k.slice(1)} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          ))}
          <button className="btn btn-primary btn-sm" disabled={!form.company || !form.title || add.isPending} onClick={() => add.mutate()}>
            Save
          </button>
        </div>
      )}

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px', alignItems: 'center' }}>
        {[['open', `Open (${open})`], ...STATUSES.map((x) => [x, `${x[0].toUpperCase()}${x.slice(1)} (${n(x)})`])].map(([k, label]) => (
          <button key={k} className={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
        <select className="input" aria-label="Kind of role" style={{ marginLeft: 'auto', maxWidth: '150px' }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="all">All roles</option>
          <option value="full-time">Full-time</option>
          <option value="contract">Contract</option>
        </select>
        <input className="input" style={{ maxWidth: '240px' }} placeholder="Search company, title, stack" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {list.isError && <p style={{ color: 'var(--accent-red)' }}>Could not load leads: {errMsg(list.error)}</p>}
      {list.isSuccess && !shown.length && <p style={{ color: 'var(--text-muted)' }}>No leads here.</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {shown.map((l) => (
          <LeadCard key={l.id} l={l} onPatch={(body) => patch.mutate({ id: l.id, body })} onEngine={() => engine.mutate(l.id)} busy={patch.isPending || engine.isPending} />
        ))}
      </div>
    </div>
  );
};

const LeadCard: React.FC<{ l: Lead; onPatch: (b: any) => void; onEngine: () => void; busy: boolean }> = ({ l, onPatch, onEngine, busy }) => {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(l.notes);
  const left = daysLeft(l.deadline);
  const canEngine = !!(l.applyUrl || l.url) && !/news\.ycombinator|upwork\.com/i.test(l.applyUrl || l.url) && l.source !== 'hn' && l.source !== 'xing';
  return (
    <div className="card" style={{ padding: '10px 12px', opacity: l.inScope ? 1 : 0.65 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        {l.tier && <span className="badge" title="Tier from the Google Jobs kit">Tier {l.tier}</span>}
        <b>{l.company}</b>
        <span>{l.title}</span>
        <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>{SOURCE[l.source] || l.source}</span>
        {l.inScope ? <span style={{ color: 'var(--accent-green)', fontSize: '12px' }}>score {l.score}</span> : <span style={{ color: 'var(--accent-red)', fontSize: '12px' }}>out of scope</span>}
        <span style={{ marginLeft: 'auto', fontSize: '12px', color: left !== null && left <= 3 ? 'var(--accent-red)' : 'var(--text-muted)' }}>
          {l.deadline ? `deadline ${day(l.deadline)}${left !== null ? ` (${left < 0 ? 'passed' : `${left} d`})` : ''}` : l.postedAt ? `posted ${day(l.postedAt)}` : ''}
        </span>
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
        {[l.pay, l.eligibility].filter(Boolean).join(' · ')}
        {l.why ? ` · ${l.why}` : ''}
      </div>
      <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <a className="btn btn-secondary btn-sm" href={l.url} target="_blank" rel="noreferrer">
          <ExternalLink size={13} /> Posting
        </a>
        {l.applyUrl && l.applyUrl !== l.url && (
          <a className="btn btn-secondary btn-sm" href={l.applyUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={13} /> Apply page
          </a>
        )}
        {canEngine && !['applied', 'interview', 'won', 'lost'].includes(l.status) && (
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={onEngine} title="The employer-site engine fills the form; the review-first rule and guardrails apply">
            <Send size={13} /> Apply via engine
          </button>
        )}
        {l.engine && (
          <span style={{ fontSize: '12px', color: l.engine.status === 'applied' ? 'var(--accent-green)' : 'var(--text-muted)' }}>
            engine: {l.engine.status.replace('_', ' ')}
            {l.engine.questions ? `, ${l.engine.questions} question(s) for you` : ''}
            {l.engine.error ? ` (${l.engine.error.slice(0, 80)})` : ''}
          </span>
        )}
        <select className="input" style={{ width: 'auto', marginLeft: 'auto' }} value={l.status} onChange={(e) => onPatch({ status: e.target.value })}>
          {STATUSES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen((o) => !o)}>
          {open ? 'Less' : 'Details'}
        </button>
      </div>
      {open && (
        <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ fontSize: '12px', whiteSpace: 'pre-wrap', color: 'var(--text-secondary)', maxHeight: '220px', overflow: 'auto' }}>{l.description || 'No description captured.'}</div>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12px' }}>
            Follow up on
            <input type="date" className="input" style={{ width: 'auto' }} value={l.followUpAt ? l.followUpAt.slice(0, 10) : ''} onChange={(e) => onPatch({ followUpAt: e.target.value || null })} />
            {l.appliedAt && <span style={{ color: 'var(--text-muted)' }}>applied {day(l.appliedAt)}</span>}
          </div>
          <textarea className="input" rows={3} placeholder="Notes (proposal angle, rate offered, replies...)" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== l.notes && onPatch({ notes })} />
        </div>
      )}
    </div>
  );
};

/** The kit's proposals, resume variants and playbooks, one click to copy. */
export const ContractTemplatesPage: React.FC = () => {
  const t = useQuery<Template[]>({ queryKey: ['contract-templates'], queryFn: () => api.get('/contracts/templates').then((r) => r.data) });
  const [openFile, setOpenFile] = useState<string | null>(null);
  const groups = [...new Set((t.data || []).map((x) => x.group))];
  return (
    <div className="page-content">
      <div className="page-header">
        <h2>Proposals & playbooks</h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>From your Google Jobs kit. Every number in them must also be in the master resume before you send it.</p>
      </div>
      {t.isError && <p style={{ color: 'var(--accent-red)' }}>Could not load: {errMsg(t.error)}</p>}
      {groups.map((g) => (
        <div key={g} className="card" style={{ marginBottom: '12px' }}>
          <b>{g}</b>
          {(t.data || [])
            .filter((x) => x.group === g)
            .map((x) => (
              <div key={x.file} style={{ borderTop: '1px solid var(--border)', marginTop: '8px', paddingTop: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>{x.name}</span>
                  <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setOpenFile(openFile === x.file ? null : x.file)}>
                    {openFile === x.file ? 'Hide' : 'Read'}
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => navigator.clipboard.writeText(x.text).then(() => toast.success('Copied'))}>
                    <Copy size={13} /> Copy
                  </button>
                </div>
                {openFile === x.file && <pre style={{ whiteSpace: 'pre-wrap', fontSize: '12px', marginTop: '6px', maxHeight: '400px', overflow: 'auto' }}>{x.text}</pre>}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
};
