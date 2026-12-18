import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import { Search, ListOrdered, FileText, GraduationCap, Square, Loader2, ExternalLink, Terminal, FolderOpen, RefreshCw, Send, BookOpen } from 'lucide-react';
import { apiClient, API_BASE, SOCKET_URL, socketOptions, type JobSearchRunLine } from '../lib/api';

const errMsg = (e: any) => e?.response?.data?.message || e?.message || 'Request failed';
const dot = (ok: boolean | undefined) => <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: ok ? 'var(--accent-green)' : 'var(--accent-red)', marginRight: 6 }} />;

/**
 * The ai-job-search framework as its own board: scrape its portals, rank, draft a CV + cover letter
 * per posting (LaTeX, reviewed, PDF-verified), prep interviews, record outcomes. Everything runs
 * headless through Claude Code in the vendored workspace; this page shows the stream and the results.
 */
export const JobSearchPage: React.FC = () => {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['js-status'], queryFn: apiClient.jobSearchStatus, refetchInterval: (q) => (q.state.data?.running ? 5000 : 20000), retry: false });
  const jobs = useQuery({ queryKey: ['js-jobs'], queryFn: apiClient.jobSearchJobs, refetchInterval: 30000, retry: false });
  const apps = useQuery({ queryKey: ['js-apps'], queryFn: apiClient.jobSearchApplications, refetchInterval: 30000, retry: false });
  const runs = useQuery({ queryKey: ['js-runs'], queryFn: apiClient.jobSearchRuns, refetchInterval: 15000, retry: false });
  const [lines, setLines] = useState<(JobSearchRunLine & { runId?: string })[]>([]);
  const [custom, setCustom] = useState('');
  const [outcomeFor, setOutcomeFor] = useState<{ dir: string; company: string } | null>(null);
  const [outcomeText, setOutcomeText] = useState('');
  const [filter, setFilter] = useState<'all' | 'scored' | 'new'>('all');
  const logEnd = useRef<HTMLDivElement>(null);

  const running = !!status.data?.running;
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['js-status'] });
    qc.invalidateQueries({ queryKey: ['js-runs'] });
  };

  useEffect(() => {
    const socket = io(SOCKET_URL, socketOptions());
    socket.on('jobsearch:run', (d: { id: string; status: string; line?: JobSearchRunLine }) => {
      if (d.line) setLines((prev) => [...prev.slice(-399), { ...d.line!, runId: d.id }]);
      if (d.status !== 'running') {
        invalidate();
        qc.invalidateQueries({ queryKey: ['js-jobs'] });
        qc.invalidateQueries({ queryKey: ['js-apps'] });
      }
    });
    return () => {
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // Scroll the log box only (never the page), and only when the reader is already at its bottom.
    const box = logEnd.current?.parentElement;
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 80) box.scrollTop = box.scrollHeight;
  }, [lines]);

  const start = useMutation({
    mutationFn: (p: { command: string; args?: string; prompt?: string }) => apiClient.jobSearchRun(p),
    onSuccess: (r) => {
      toast.success(`Started ${r.command}${r.args ? ` ${r.args}` : ''}`);
      setLines([]);
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const drain = useQuery({ queryKey: ['js-drain'], queryFn: apiClient.jobSearchDrainStatus, refetchInterval: (q) => (q.state.data?.running ? 5000 : 30000), retry: false });
  const startDrain = useMutation({
    mutationFn: () => apiClient.jobSearchDrain({ maxApply: 5 }),
    onSuccess: (d) => { toast.success(`Drain started: scrape, rank, then draft up to ${d.maxApply} jobs scoring ${d.minScore}+`); invalidate(); qc.invalidateQueries({ queryKey: ['js-drain'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stopDrain = useMutation({
    mutationFn: apiClient.jobSearchDrainStop,
    onSuccess: () => { toast('Drain stopping'); invalidate(); qc.invalidateQueries({ queryKey: ['js-drain'] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const stop = useMutation({
    mutationFn: apiClient.jobSearchStop,
    onSuccess: (r) => {
      toast(r.stopped ? 'Run stopped' : 'Nothing was running');
      invalidate();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const s = status.data;
  const tc = s?.toolchain;
  const ready = !!s?.dirOk && !!tc?.claude && !!s?.profileReady;
  const list = (jobs.data || []).filter((j) => (filter === 'all' ? true : filter === 'scored' ? typeof j.score === 'number' : !j.status || j.status === 'new'));
  const busy = running || start.isPending;

  return (
    <div className="page-wrapper animate-fadeIn">
      <div className="page-header">
        <div>
          <h2 className="page-title">Job Search framework</h2>
          <p className="page-subtitle">
            The open-source ai-job-search workflow, running headless in Claude Code: scrape its portals, rank, draft a reviewed LaTeX CV and cover letter per posting, prep interviews, record outcomes. Separate from the LinkedIn and Hirist pipelines.
          </p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={() => start.mutate({ command: 'scrape' })} disabled={!ready || busy} title="Search the installed portals (LinkedIn public search, FreeHire) with the profile's queries; dedupes against earlier runs">
            <Search size={16} /> Scrape
          </button>
          <button className="btn btn-secondary" onClick={() => start.mutate({ command: 'rank' })} disabled={!ready || busy} title="Score the new postings against the fit rubric and build a shortlist">
            <ListOrdered size={16} /> Rank
          </button>
          <button className="btn btn-secondary" onClick={() => start.mutate({ command: 'upskill' })} disabled={!ready || busy} title="Skill-gap heatmap and learning plan from the tracked postings">
            <GraduationCap size={16} /> Upskill
          </button>
          {drain.data?.running ? (
            <button className="btn btn-danger" onClick={() => stopDrain.mutate()} disabled={stopDrain.isPending} title="Stop the drain and the run in progress">
              <Square size={16} /> Stop drain ({drain.data.phase}{drain.data.queue.length ? `, ${drain.data.queue.length} left` : ''})
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => startDrain.mutate()} disabled={!ready || busy || startDrain.isPending} title="One trigger for this lane: scrape, rank, then draft a CV + cover letter for every job scoring at or above the auto-apply threshold (up to 5). Nothing is submitted; you apply on the portal with the PDFs.">
              <Send size={16} /> Drain: scrape, rank, draft all
            </button>
          )}
          {running && !drain.data?.running && (
            <button className="btn btn-danger" onClick={() => stop.mutate()} disabled={stop.isPending}>
              <Square size={16} /> Stop
            </button>
          )}
        </div>
      </div>

      {/* Workspace + toolchain */}
      <div className="card" style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <FolderOpen size={22} color={ready ? 'var(--accent-green)' : 'var(--accent-yellow)'} />
        <div style={{ flex: 1, minWidth: '280px' }}>
          <div style={{ fontWeight: 600, fontSize: '14px' }}>
            {s?.dirOk ? `Workspace ready${s.frameworkVersion ? ` (framework ${s.frameworkVersion})` : ''}` : 'Framework workspace not found'}
            <span style={{ color: 'var(--text-muted)', fontWeight: 400, marginLeft: '8px', fontFamily: 'JetBrains Mono', fontSize: '11px' }}>{s?.dir}</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px', display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
            <span title="Claude Code CLI runs the commands">{dot(!!tc?.claude)}Claude Code {tc?.claude ? tc.claude.replace(/\s*\(Claude Code\)/, '') : 'missing'}</span>
            <span title="Bun runs the portal search CLIs">{dot(tc?.bun)}Bun</span>
            <span title="LaTeX compiles the CV and cover letter">{dot(tc?.lualatex && tc?.xelatex)}LaTeX</span>
            <span title="pdftotext checks the PDF text layer (ATS)">{dot(tc?.pdftotext)}pdftotext</span>
            <span title="Profile files filled from the master resume">{dot(s?.profileReady)}Profile {s?.profileReady ? 'filled' : `${s?.placeholdersLeft ?? '?'} placeholders left`}</span>
          </div>
          {drain.data && drain.data.phase !== 'idle' && (
            <div style={{ fontSize: '12px', color: drain.data.running ? 'var(--accent-yellow)' : drain.data.phase === 'failed' ? 'var(--accent-red)' : 'var(--text-secondary)', marginTop: '4px' }}>
              Drain {drain.data.phase}{drain.data.note ? `: ${drain.data.note}` : ''} · drafted {drain.data.done.length}, failed {drain.data.failed.length}, queued {drain.data.queue.length}
            </div>
          )}
          {s?.running && (
            <div style={{ fontSize: '12px', color: 'var(--accent-yellow)', marginTop: '4px' }}>
              <Loader2 size={12} className="spin" /> Running {s.running.command} {s.running.args} since {new Date(s.running.startedAt).toLocaleTimeString()}
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, auto)', gap: '8px', fontSize: '12px' }}>
          <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '6px 10px' }}><div style={{ color: 'var(--text-muted)' }}>Scraped</div><b>{s?.seenJobs ?? 0}</b></div>
          <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '6px 10px' }}><div style={{ color: 'var(--text-muted)' }}>Ranked</div><b>{s?.scoredJobs ?? 0}</b></div>
          <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', padding: '6px 10px' }}><div style={{ color: 'var(--text-muted)' }}>Tracked</div><b>{s?.tracker?.rows ?? 0}</b></div>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => { status.refetch(); jobs.refetch(); apps.refetch(); }}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(360px, 1fr)', gap: '12px', alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 }}>
          {/* Scraped + ranked jobs */}
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '10px', flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Search size={18} color="var(--brand-light)" /> Scraped jobs <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>({list.length})</span>
              </h3>
              <select className="form-select" style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as any)}>
                <option value="all">all</option>
                <option value="scored">ranked</option>
                <option value="new">new (not ranked)</option>
              </select>
            </div>
            {!list.length ? (
              <div className="empty-state" style={{ padding: '20px 0' }}>
                <div className="empty-state-icon">🔎</div>
                <h3>Nothing scraped yet</h3>
                <p>{ready ? 'Press Scrape: the framework searches its portals with the queries derived from your master resume, then Rank scores the finds.' : 'Finish the toolchain and profile first (see the status card).'}</p>
              </div>
            ) : (
              <div className="table-container" style={{ maxHeight: '520px', overflow: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Job</th>
                      <th>Score</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((j) => (
                      <tr key={j.key}>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '13px' }}>{j.title}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                            {j.company}{j.location ? ` · ${j.location}` : ''}{j.portal ? ` · ${j.portal}` : ''}{j.deadline ? ` · deadline ${j.deadline}` : ''}
                          </div>
                          {(j.strengths?.length || j.gaps?.length) ? (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                              {j.strengths?.slice(0, 2).map((x) => <span key={x} style={{ color: 'var(--accent-green)', marginRight: 6 }}>+ {x}</span>)}
                              {j.gaps?.slice(0, 2).map((x) => <span key={x} style={{ color: 'var(--accent-yellow)', marginRight: 6 }}>- {x}</span>)}
                            </div>
                          ) : null}
                        </td>
                        <td style={{ fontWeight: 700, color: typeof j.score === 'number' ? (j.score >= 75 ? 'var(--accent-green)' : j.score >= 50 ? 'var(--accent-yellow)' : 'var(--accent-red)') : 'var(--text-muted)' }}>
                          {typeof j.score === 'number' ? j.score : '-'}
                          {j.verdict && <div style={{ fontSize: '10px', fontWeight: 500, textTransform: 'uppercase' }}>{j.verdict}</div>}
                        </td>
                        <td>
                          <span className={`badge ${j.tracker ? 'badge-applied' : j.status === 'expired' ? 'badge-rejected' : j.status === 'scored' ? 'badge-viewed' : 'badge-pending'}`}>{j.tracker ? j.tracker.status : j.status || 'new'}</span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <a className="btn btn-ghost btn-sm" href={j.url} target="_blank" rel="noreferrer" title="Open the posting">
                            <ExternalLink size={14} />
                          </a>
                          <button className="btn btn-ghost btn-sm" title="Draft the application: fit evaluation, tailored LaTeX CV + cover letter, reviewer pass, PDF and ATS checks. Nothing is submitted." onClick={() => start.mutate({ command: 'apply', args: j.url })} disabled={!ready || busy}>
                            <FileText size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Application archives */}
          <div className="card">
            <h3 style={{ fontSize: '15px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <FolderOpen size={18} color="var(--brand-light)" /> Drafted applications <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>({apps.data?.length ?? 0})</span>
            </h3>
            {!apps.data?.length ? (
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>No drafts yet. Press the document icon on a scraped job (or paste a posting URL below) to draft a CV and cover letter for it.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {apps.data.map((a) => (
                  <div key={a.dir} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: '8px 10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <b style={{ fontSize: '13px' }}>{a.company}</b>
                      <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{a.role}</span>
                      {a.tracker && <span className="badge badge-pending">{a.tracker.status}{a.tracker.fit_rating ? ` · fit ${a.tracker.fit_rating}` : ''}</span>}
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                        <button className="btn btn-ghost btn-sm" title="Interview prep pack for this application" onClick={() => start.mutate({ command: 'interview', args: a.company })} disabled={!ready || busy}>
                          <BookOpen size={14} /> Interview prep
                        </button>
                        <button className="btn btn-ghost btn-sm" title="Record what happened (interview, offer, rejection, no response)" onClick={() => { setOutcomeFor({ dir: a.dir, company: a.company }); setOutcomeText(''); }} disabled={busy}>
                          <Send size={14} /> Outcome
                        </button>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px', fontSize: '12px' }}>
                      {a.files.map((f) => (
                        <a key={f.name} href={`${API_BASE}/jobsearch/applications/${encodeURIComponent(a.dir)}/files/${encodeURIComponent(f.name)}`} target="_blank" rel="noreferrer" className={`badge ${f.kind === 'pdf' ? 'badge-applied' : 'badge-viewed'}`} title={`${Math.round(f.size / 1024)} KB, ${new Date(f.modifiedAt).toLocaleString()}`}>
                          {f.name}
                        </a>
                      ))}
                    </div>
                    {outcomeFor?.dir === a.dir && (
                      <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                        <input className="form-input" placeholder={`e.g. "first interview on 3 Nov" or "rejected"`} value={outcomeText} onChange={(e) => setOutcomeText(e.target.value)} />
                        <button className="btn btn-primary btn-sm" disabled={!outcomeText.trim() || busy} onClick={() => { start.mutate({ command: 'outcome', args: `${a.company}: ${outcomeText.trim()}` }); setOutcomeFor(null); }}>Record</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setOutcomeFor(null)}>Cancel</button>
                      </div>
                    )}
                    {a.outcome && <details style={{ marginTop: '6px', fontSize: '11px', color: 'var(--text-secondary)' }}><summary style={{ cursor: 'pointer' }}>outcome notes</summary><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{a.outcome.slice(0, 1500)}</pre></details>}
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: '6px', marginTop: '10px' }}>
              <input className="form-input" placeholder="Paste a posting URL to draft an application for it, or type a request for the framework" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) { /^https?:\/\//i.test(custom.trim()) ? start.mutate({ command: 'apply', args: custom.trim() }) : start.mutate({ command: 'custom', prompt: custom.trim() }); setCustom(''); } }} />
              <button className="btn btn-secondary btn-sm" disabled={!custom.trim() || !ready || busy} onClick={() => { /^https?:\/\//i.test(custom.trim()) ? start.mutate({ command: 'apply', args: custom.trim() }) : start.mutate({ command: 'custom', prompt: custom.trim() }); setCustom(''); }}>
                <Send size={14} /> Run
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Live run */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <Terminal size={16} />
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Framework run</span>
              {running && <span className="badge badge-pending">running</span>}
            </div>
            <div style={{ background: 'var(--bg-primary)', borderRadius: 'var(--radius-sm)', padding: '8px', height: '360px', overflow: 'auto', fontFamily: 'JetBrains Mono', fontSize: '11px' }}>
              {!lines.length && <div style={{ color: 'var(--text-muted)' }}>Waiting for activity... Each command streams its steps here: tools it calls, what it decided, the final report.</div>}
              {lines.map((l, i) => (
                <div key={i} style={{ color: l.kind === 'error' ? 'var(--accent-red)' : l.kind === 'result' ? 'var(--accent-green)' : l.kind === 'tool' ? 'var(--text-muted)' : 'var(--text-primary)', whiteSpace: 'pre-wrap', marginBottom: '3px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>[{new Date(l.at).toLocaleTimeString()}]</span> {l.kind === 'tool' ? '▸ ' : ''}{l.text}
                </div>
              ))}
              <div ref={logEnd} />
            </div>
          </div>

          {/* Recent runs */}
          <div className="card">
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600, marginBottom: '8px' }}>Recent runs</div>
            {!runs.data?.length ? (
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>None yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                {runs.data.slice(0, 8).map((r) => (
                  <div key={r.id} style={{ display: 'flex', gap: '8px', alignItems: 'baseline' }}>
                    <span className={`badge ${r.status === 'done' ? 'badge-applied' : r.status === 'running' ? 'badge-pending' : 'badge-rejected'}`}>{r.status}</span>
                    <b>{r.command}</b>
                    <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={r.result || r.error}>{r.args || r.result?.slice(0, 60) || r.error || ''}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{new Date(r.startedAt).toLocaleTimeString()}{r.turns ? ` · ${r.turns} turns` : ''}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
