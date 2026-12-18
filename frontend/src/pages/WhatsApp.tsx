import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Briefcase, Check, ChevronDown, Loader2, Lock, MessageCircle, MoreVertical, Plus, Search, User, Users, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiClient, type ExternalRecord, type ExternalStatus, type WhatsAppChat, type WhatsAppLead, type WhatsAppLeadStatus, type WhatsAppMessage } from '../lib/api';
import { requestError } from '../lib/outreach';
import './WhatsApp.css';

// ------------------------------------------------------------------ helpers

const AVATAR_COLORS = ['#00a884', '#53bdeb', '#7f66ff', '#fc9775', '#e26ab6', '#a5b337', '#d3a7ff', '#ffbc38', '#ff72a1', '#06cf9c'];
const SENDER_COLORS = ['#53bdeb', '#fc9775', '#25d366', '#d3a7ff', '#ffd279', '#ff72a1', '#a5b337', '#06cf9c', '#e26ab6', '#7f66ff'];
const hash = (s: string) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const initials = (name: string) => {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '#';
  return (words[0][0] + (words[1]?.[0] || '')).toUpperCase();
};

const Avatar: React.FC<{ name: string; group?: boolean; small?: boolean }> = ({ name, group, small }) => (
  <span className={`wa-avatar${small ? ' sm' : ''}`} style={{ background: group ? '#6a7175' : AVATAR_COLORS[hash(name) % AVATAR_COLORS.length] }}>
    {group ? <Users size={small ? 20 : 24} /> : initials(name)}
  </span>
);

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (s: number) => Math.round((dayStart(new Date()) - dayStart(new Date(s * 1000))) / 86400000);
const clock = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
/** Chat list time, as WhatsApp shows it: time today, "Yesterday", weekday this week, else the date. */
const listTime = (s: number) => {
  const n = daysAgo(s);
  if (n <= 0) return clock(s);
  if (n === 1) return 'Yesterday';
  if (n < 7) return new Date(s * 1000).toLocaleDateString([], { weekday: 'long' });
  return new Date(s * 1000).toLocaleDateString('en-GB');
};
const dayLabel = (s: number) => {
  const n = daysAgo(s);
  if (n <= 0) return 'Today';
  if (n === 1) return 'Yesterday';
  if (n < 7) return new Date(s * 1000).toLocaleDateString([], { weekday: 'long' });
  return new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

const LINK_RE = /(https?:\/\/[^\s<>"')]+)/g;
const STYLE_RE = /(```[\s\S]+?```|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
/** WhatsApp formatting: *bold*, _italic_, ~strike~, ```mono``` and clickable links. */
const formatText = (text: string): React.ReactNode[] =>
  text.split(LINK_RE).flatMap((part, i) => {
    if (i % 2 === 1) {
      return [
        <a key={`l${i}`} href={part} target="_blank" rel="noreferrer">
          {part}
        </a>,
      ];
    }
    return part.split(STYLE_RE).map((seg, j) => {
      const k = `${i}-${j}`;
      if (j % 2 === 0) return seg;
      if (seg.startsWith('```')) return <code key={k}>{seg.slice(3, -3)}</code>;
      const inner = seg.slice(1, -1);
      if (seg[0] === '*') return <strong key={k}>{inner}</strong>;
      if (seg[0] === '_') return <em key={k}>{inner}</em>;
      return <s key={k}>{inner}</s>;
    });
  });
const plain = (t: string) => t.replace(/[*_~`]/g, '').replace(/\s+/g, ' ');

const STATUS_TEXT: Record<WhatsAppLeadStatus, string> = { new: 'New', imported: 'Queued on LinkedIn', applied: 'Applied', dismissed: 'Dismissed' };

/** Lead actions (Applied / Dismiss / Restore), shared by the bubble strip and the job posts list. */
const useLeadStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: string; to: WhatsAppLeadStatus }) => apiClient.whatsappLeadStatus(id, to),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['wa-leads'] }),
    onError: (e) => toast.error(requestError(e)),
  });
};

const EXT_TEXT: Record<ExternalStatus, string> = {
  queued: 'Auto-apply queued',
  working: 'Applying now…',
  review: 'Filled · waiting for your review',
  approved: 'Approved · submitting',
  needs_you: 'Needs your answer',
  waiting_login: 'Needs you to log in',
  applied: 'Applied ✓',
  unconfirmed: 'Submitted · not confirmed',
  failed: 'Apply failed',
  skipped: 'Not auto-applied',
};
const EXT_CLASS: Partial<Record<ExternalStatus, string>> = { applied: ' done', review: ' fit', needs_you: ' out', waiting_login: ' out', failed: ' out', unconfirmed: ' out' };

/** Applications to employer forms (shared by the bubble strips and the job posts list). */
const useExternal = () =>
  useQuery({ queryKey: ['wa-ext'], queryFn: apiClient.externalStatus, refetchInterval: (q) => (q.state.data?.busy ? 4000 : 15000) });

const LeadActions: React.FC<{ lead: WhatsAppLead }> = ({ lead }) => {
  const mark = useLeadStatus();
  const ext = useExternal().data?.records.find((r) => r.leadId === lead.id);
  return (
    <>
      {ext && <span className={`wa-tag${EXT_CLASS[ext.status] || ''}`} title={ext.error || ext.trace[ext.trace.length - 1]}>{EXT_TEXT[ext.status]}</span>}
      <span className={`wa-tag ${lead.inScope ? 'fit' : 'out'}`} title={lead.summary}>
        {lead.inScope ? `Fits you · ${lead.score}` : 'Out of scope'}
      </span>
      <span className={`wa-tag${lead.status === 'applied' || lead.status === 'imported' ? ' done' : ''}`}>{STATUS_TEXT[lead.status]}</span>
      {lead.importedJobIds.length > 0 && (
        <Link to="/apply" className="wa-tag done" style={{ textDecoration: 'none' }}>
          Open in Apply
        </Link>
      )}
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
        {lead.links[0] && lead.status !== 'applied' && (
          <a className="wa-mini-btn primary" href={lead.links[0]} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }} title="Open the application page">
            Apply ↗
          </a>
        )}
        {lead.status !== 'applied' && (
          <button className="wa-mini-btn" disabled={mark.isPending} onClick={() => mark.mutate({ id: lead.id, to: 'applied' })} title="I applied to this one: mark it">
            Mark applied
          </button>
        )}
        {lead.status !== 'dismissed' ? (
          <button className="wa-mini-btn" disabled={mark.isPending} onClick={() => mark.mutate({ id: lead.id, to: 'dismissed' })}>
            Dismiss
          </button>
        ) : (
          <button className="wa-mini-btn" disabled={mark.isPending} onClick={() => mark.mutate({ id: lead.id, to: 'new' })}>
            Restore
          </button>
        )}
      </span>
    </>
  );
};

// ------------------------------------------------------------------ page

/**
 * Read-only WhatsApp in the WhatsApp Web layout: the owner's account linked as a device. Messages are kept only for
 * the chats picked here; nothing is ever sent and no read receipts go out. Job posts get a fit strip under the bubble.
 */
export const WhatsAppPage: React.FC = () => {
  const qc = useQueryClient();
  /** '' = none picked yet (the only reading chat opens by itself), null = closed on purpose. */
  const [openJid, setOpenJid] = useState<string | null>('');
  const [view, setView] = useState<'chats' | 'jobs'>('chats');
  const [filter, setFilter] = useState('');
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [focusId, setFocusId] = useState('');

  const status = useQuery({ queryKey: ['wa-status'], queryFn: apiClient.whatsappStatus, refetchInterval: (query) => (['qr', 'connecting'].includes(query.state.data?.state || '') ? 2500 : 15000), retry: false });
  const st = status.data;
  const chats = useQuery({ queryKey: ['wa-chats', ''], queryFn: () => apiClient.whatsappChats(''), enabled: !!st && st.chats > 0, refetchInterval: 15000 });
  const leads = useQuery({ queryKey: ['wa-leads', 'all'], queryFn: () => apiClient.whatsappLeads({ status: 'all' }), enabled: (st?.selected || 0) > 0, refetchInterval: 20000 });

  const logout = useMutation({ mutationFn: apiClient.whatsappLogout, onSuccess: () => qc.invalidateQueries({ queryKey: ['wa-status'] }), onError: (e) => toast.error(requestError(e)) });

  const reading = useMemo(
    () =>
      (chats.data || [])
        .filter((c) => c.selected && (!filter || c.name.toLowerCase().includes(filter.toLowerCase())))
        .sort((a, b) => (b.last?.at || b.lastAt) - (a.last?.at || a.lastAt)),
    [chats.data, filter],
  );
  const leadById = useMemo(() => new Map((leads.data?.leads || []).map((l) => [l.id, l])), [leads.data]);
  const newJobs = (leads.data?.leads || []).filter((l) => l.status === 'new' && l.inScope).length;
  const activeJid = openJid === null ? '' : openJid || (reading.length === 1 && !filter ? reading[0].jid : '');
  const openChat = (chats.data || []).find((c) => c.jid === activeJid);

  if (!st || (st.state !== 'connected' && !(st.state === 'connecting' && st.me))) {
    return <LinkScreen loading={status.isLoading} error={status.isError} />;
  }

  return (
    <div className={`wa${activeJid || view === 'jobs' ? ' chat-open' : ''}`} onClick={() => menu && setMenu(false)}>
      <aside className="wa-side">
        <div className="wa-side-head">
          <span className="wa-avatar sm" style={{ background: '#6a7175' }} title={st.me ? `Linked as +${st.me.split('@')[0]}` : undefined}>
            <User size={22} />
          </span>
          <span className="wa-side-title">Chats</span>
          <button className="wa-icon-btn" title="Choose chats to read" onClick={() => setPicking(true)}>
            <Plus size={22} />
          </button>
          <button
            className={`wa-icon-btn${menu ? ' on' : ''}`}
            title="Menu"
            onClick={(e) => {
              e.stopPropagation();
              setMenu(!menu);
            }}
          >
            <MoreVertical size={20} />
          </button>
          {menu && (
            <div className="wa-menu">
              <button onClick={() => setPicking(true)}>Choose chats to read</button>
              <button
                onClick={() =>
                  apiClient
                    .whatsappRebuildLeads()
                    .then(() => {
                      toast.success('Job posts re-read');
                      qc.invalidateQueries({ queryKey: ['wa-leads'] });
                    })
                    .catch((e) => toast.error(requestError(e)))
                }
              >
                Re-read job posts
              </button>
              <button onClick={() => window.confirm('Unlink this device from your WhatsApp?') && logout.mutate()}>Unlink device</button>
            </div>
          )}
        </div>
        <div className="wa-search">
          <div className="wa-search-box">
            <Search size={16} />
            <input placeholder="Search chats" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {filter && <X size={16} style={{ cursor: 'pointer' }} onClick={() => setFilter('')} />}
          </div>
        </div>
        <div className="wa-chips">
          <button className={`wa-chip${view === 'chats' ? ' on' : ''}`} onClick={() => setView('chats')}>
            Reading
          </button>
          <button className={`wa-chip${view === 'jobs' ? ' on' : ''}`} onClick={() => setView('jobs')}>
            Job posts{newJobs ? ` · ${newJobs}` : ''}
          </button>
        </div>
        <div className="wa-list">
          {reading.map((c) => (
            <ChatRow
              key={c.jid}
              chat={c}
              active={view === 'chats' && c.jid === activeJid}
              jobs={(leads.data?.leads || []).filter((l) => l.chatJid === c.jid && l.status === 'new' && l.inScope).length}
              onClick={() => {
                setOpenJid(c.jid);
                setView('chats');
                setFocusId('');
              }}
            />
          ))}
          {chats.data && reading.length === 0 && (
            <div className="wa-empty-list">
              {filter ? 'No chat matches.' : 'You are not reading any chat yet.'}
              <br />
              <button className="wa-green-btn" style={{ marginTop: 16 }} onClick={() => setPicking(true)}>
                <Plus size={16} /> Choose chats to read
              </button>
            </div>
          )}
        </div>
        {picking && <ChatPicker onClose={() => setPicking(false)} />}
      </aside>

      <section className="wa-main">
        {view === 'jobs' ? (
          <JobPosts
            onBack={() => setView('chats')}
            onShow={(l) => {
              setOpenJid(l.chatJid);
              setFocusId(l.id);
              setView('chats');
            }}
          />
        ) : openChat ? (
          <ChatPane key={openChat.jid} chat={openChat} leadById={leadById} focusId={focusId} onBack={() => setOpenJid(null)} />
        ) : (
          <div className="wa-intro">
            <MessageCircle size={88} strokeWidth={1} color="#364147" />
            <h1>AutoApply for WhatsApp</h1>
            <p>Your WhatsApp is linked as a read-only device. Pick a chat on the left to read it; job posts from it are judged against your profile and LinkedIn job links go straight into the pipeline.</p>
            <span className="wa-intro-lock">
              <Lock size={12} /> Nothing is ever sent. Messages stay on this laptop.
            </span>
          </div>
        )}
      </section>
    </div>
  );
};

// ------------------------------------------------------------------ left panel

const ChatRow: React.FC<{ chat: WhatsAppChat; active: boolean; jobs: number; onClick: () => void }> = ({ chat, active, jobs, onClick }) => (
  <button className={`wa-row${active ? ' active' : ''}`} onClick={onClick} title={chat.jid}>
    <Avatar name={chat.name} group={chat.isGroup} />
    <span className="wa-row-body">
      <span className="wa-row-top">
        <span className="wa-row-name">{chat.name}</span>
        {(chat.last?.at || chat.lastAt) > 0 && <span className="wa-row-time">{listTime(chat.last?.at || chat.lastAt)}</span>}
      </span>
      <span className="wa-row-bottom">
        <span className="wa-row-preview">
          {chat.last ? `${chat.isGroup ? `${chat.last.sender}: ` : ''}${plain(chat.last.text)}` : `${chat.stored} messages stored`}
        </span>
        {jobs > 0 && (
          <span className="wa-pill" title={`${jobs} new job post(s) that fit you`}>
            {jobs}
          </span>
        )}
      </span>
    </span>
  </button>
);

/** The drawer for choosing which chats are read (like WhatsApp's "New chat" panel). */
const ChatPicker: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const chats = useQuery({ queryKey: ['wa-chats', q], queryFn: () => apiClient.whatsappChats(q) });
  const select = useMutation({
    mutationFn: (c: WhatsAppChat) => apiClient.whatsappSelect(c.jid, !c.selected),
    onSuccess: (_r, c) => {
      toast.success(c.selected ? `Stopped reading ${c.name}; its stored messages were deleted` : `Reading ${c.name}`);
      qc.invalidateQueries({ queryKey: ['wa-chats'] });
      qc.invalidateQueries({ queryKey: ['wa-status'] });
      qc.invalidateQueries({ queryKey: ['wa-leads'] });
    },
    onError: (e) => toast.error(requestError(e)),
  });
  const rows = chats.data || [];
  return (
    <div className="wa-drawer">
      <div className="wa-drawer-head">
        <button className="wa-icon-btn" style={{ color: 'var(--wa-text)' }} onClick={onClose} title="Back">
          <ArrowLeft size={22} />
        </button>
        <span style={{ paddingBottom: 8 }}>Chats to read</span>
      </div>
      <div className="wa-search">
        <div className="wa-search-box">
          <Search size={16} />
          <input autoFocus placeholder="Search chats and groups" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="wa-drawer-note">Only ticked chats are stored, on this laptop. Unticking a chat deletes what was stored for it.</div>
      <div className="wa-list">
        {rows.map((c) => (
          <button key={c.jid} className="wa-row" disabled={select.isPending} onClick={() => select.mutate(c)} title={c.jid}>
            <Avatar name={c.name} group={c.isGroup} />
            <span className="wa-row-body" style={{ display: 'flex', alignItems: 'center' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="wa-row-name" style={{ display: 'block' }}>
                  {c.name}
                </span>
                <span className="wa-row-preview" style={{ display: 'block' }}>
                  {c.isGroup ? 'Group' : 'Contact'}
                  {c.lastAt ? ` · last active ${listTime(c.lastAt)}` : ''}
                </span>
              </span>
              <span className={`wa-check${c.selected ? ' on' : ''}`}>{c.selected && <Check size={14} strokeWidth={3} />}</span>
            </span>
          </button>
        ))}
        {chats.isLoading && (
          <div className="wa-empty-list">
            <Loader2 size={18} className="wa-spin" />
          </div>
        )}
        {chats.data && rows.length === 0 && <div className="wa-empty-list">No chat matches.</div>}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ conversation

const ChatPane: React.FC<{ chat: WhatsAppChat; leadById: Map<string, WhatsAppLead>; focusId: string; onBack: () => void }> = ({ chat, leadById, focusId, onBack }) => {
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const [jobsOnly, setJobsOnly] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const wall = useRef<HTMLDivElement>(null);
  const firstPaint = useRef(true);
  const messages = useQuery({ queryKey: ['wa-messages', chat.jid, q], queryFn: () => apiClient.whatsappMessages({ jid: chat.jid, q }), refetchInterval: 15000 });

  const list = useMemo(() => {
    const asc = [...(messages.data || [])].reverse();
    return jobsOnly ? asc.filter((m) => leadById.has(m.id)) : asc;
  }, [messages.data, jobsOnly, leadById]);

  // Open at the newest message (or the job post asked for); follow new ones only while already at the bottom.
  useLayoutEffect(() => {
    const el = wall.current;
    if (!el || !list.length) return;
    if (firstPaint.current) {
      firstPaint.current = false;
      const target = focusId ? el.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`) : null;
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.animate([{ filter: 'brightness(1.6)' }, { filter: 'none' }], { duration: 1600 });
      } else el.scrollTop = el.scrollHeight;
    } else if (atBottom) el.scrollTop = el.scrollHeight;
  }, [list, focusId, atBottom]);

  const onScroll = () => {
    const el = wall.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const fitCount = Array.from(leadById.values()).filter((l) => l.chatJid === chat.jid && l.inScope && l.status !== 'dismissed').length;

  return (
    <>
      <div className="wa-main-head">
        <button className="wa-icon-btn wa-back" onClick={onBack} title="Back">
          <ArrowLeft size={20} />
        </button>
        <Avatar name={chat.name} group={chat.isGroup} small />
        <div className="wa-main-title">
          <div>{chat.name}</div>
          <div>
            {chat.isGroup ? 'Group' : 'Contact'} · read-only · {chat.stored} message{chat.stored === 1 ? '' : 's'} stored{fitCount ? ` · ${fitCount} job post(s) fit you` : ''}
          </div>
        </div>
        {searching && (
          <div className="wa-head-search">
            <Search size={15} color="var(--wa-muted)" />
            <input autoFocus placeholder="Search messages" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        <button
          className={`wa-icon-btn${searching ? ' on' : ''}`}
          title="Search messages"
          onClick={() => {
            setSearching(!searching);
            setQ('');
          }}
        >
          {searching ? <X size={20} /> : <Search size={20} />}
        </button>
        <button className={`wa-icon-btn${jobsOnly ? ' on' : ''}`} title={jobsOnly ? 'Show all messages' : 'Show job posts only'} onClick={() => setJobsOnly(!jobsOnly)}>
          <Briefcase size={20} />
        </button>
      </div>

      <div className="wa-wall" ref={wall} onScroll={onScroll}>
        {messages.isLoading && (
          <div className="wa-day">
            <span>Loading…</span>
          </div>
        )}
        {messages.data && list.length === 0 && (
          <div className="wa-day">
            <span>{q || jobsOnly ? 'Nothing matches' : 'No messages stored yet: new ones appear as they arrive'}</span>
          </div>
        )}
        {list.map((m, i) => {
          const prev = list[i - 1];
          const newDay = !prev || dayStart(new Date(prev.at * 1000)) !== dayStart(new Date(m.at * 1000));
          const first = newDay || !prev || prev.sender !== m.sender || prev.fromMe !== m.fromMe;
          return (
            <React.Fragment key={m.id}>
              {newDay && (
                <div className="wa-day">
                  <span>{dayLabel(m.at)}</span>
                </div>
              )}
              <Bubble m={m} first={first} group={chat.isGroup} lead={leadById.get(m.id)} />
            </React.Fragment>
          );
        })}
        {!atBottom && (
          <button
            className="wa-scroll-down"
            title="Newest messages"
            onClick={() => {
              const el = wall.current;
              if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
            }}
          >
            <ChevronDown size={22} />
          </button>
        )}
      </div>

      <div className="wa-foot">
        <Lock size={14} /> Read-only: this device never sends messages, reactions or read receipts.
      </div>
    </>
  );
};

const Bubble: React.FC<{ m: WhatsAppMessage; first: boolean; group: boolean; lead?: WhatsAppLead }> = ({ m, first, group, lead }) => {
  const media = /^\[(image|video|voice message|document|contact|location|poll)/.test(m.text);
  return (
    <div className={`wa-msg${m.fromMe ? ' out' : ''}${first ? ' first' : ''}`} data-id={m.id}>
      <div className={`wa-bubble${lead ? ' has-job' : ''}`}>
        {group && first && !m.fromMe && (
          <div className="wa-sender" style={{ color: SENDER_COLORS[hash(m.sender) % SENDER_COLORS.length] }}>
            {m.sender}
          </div>
        )}
        <span className={`wa-text${media ? ' wa-media' : ''}`}>{formatText(m.text)}</span>
        <span className="wa-meta">{clock(m.at)}</span>
        {lead && (
          <div className="wa-job">
            <LeadActions lead={lead} />
          </div>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ job posts

/** Every job post read from the selected chats, judged by the local rules; LinkedIn links are already queued as jobs. */
const JobPosts: React.FC<{ onBack: () => void; onShow: (l: WhatsAppLead) => void }> = ({ onBack, onShow }) => {
  const [fitOnly, setFitOnly] = useState(true);
  const [status, setStatus] = useState('');
  const leads = useQuery({ queryKey: ['wa-leads', fitOnly, status], queryFn: () => apiClient.whatsappLeads({ fit: fitOnly, status }), refetchInterval: 20000 });
  const sum = leads.data?.summary;
  const qc = useQueryClient();
  const ext = useExternal();
  const extByLead = useMemo(() => new Map((ext.data?.records || []).map((r) => [r.leadId, r])), [ext.data]);
  const run = useMutation({
    mutationFn: apiClient.externalRun,
    onSuccess: () => {
      toast.success('Applying to the queued job posts in the AutoApply Chrome');
      qc.invalidateQueries({ queryKey: ['wa-ext'] });
    },
    onError: (e) => toast.error(requestError(e)),
  });
  const c = ext.data?.counts;

  return (
    <>
      <div className="wa-main-head">
        <button className="wa-icon-btn wa-back" onClick={onBack} title="Back">
          <ArrowLeft size={20} />
        </button>
        <span className="wa-avatar sm" style={{ background: '#00a884' }}>
          <Briefcase size={20} />
        </span>
        <div className="wa-main-title">
          <div>Job posts</div>
          <div>{sum ? `${sum.total} read · ${sum.inScope} fit your profile · ${sum.new} new · ${sum.imported} queued on LinkedIn · ${sum.applied} applied` : 'Loading…'}</div>
        </div>
      </div>
      <div className="wa-jobs-bar">
        <button className={`wa-chip${fitOnly ? ' on' : ''}`} onClick={() => setFitOnly(!fitOnly)}>
          Fits my profile
        </button>
        {(['', 'new', 'imported', 'applied', 'dismissed'] as const).map((s) => (
          <button key={s || 'open'} className={`wa-chip${status === s ? ' on' : ''}`} onClick={() => setStatus(s)}>
            {s ? STATUS_TEXT[s] : 'Open'}
          </button>
        ))}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
          {c && (
            <span>
              Auto-apply: {c.queued} queued · {c.review} to review · {c.needsYou} need you · {c.applied} applied
              {ext.data?.busy ? ' · working…' : ''}
            </span>
          )}
          <button className="wa-green-btn" style={{ padding: '6px 16px' }} disabled={run.isPending || ext.data?.busy} onClick={() => run.mutate()}>
            {ext.data?.busy ? <Loader2 size={14} className="wa-spin" /> : null} Apply to all now
          </button>
        </span>
      </div>
      <div className="wa-wall wa-jobs">
        {leads.isLoading && (
          <div className="wa-day">
            <span>Loading…</span>
          </div>
        )}
        {leads.data && leads.data.leads.length === 0 && (
          <div className="wa-day">
            <span>No job posts {fitOnly ? 'that fit your profile ' : ''}here yet</span>
          </div>
        )}
        {(leads.data?.leads || []).map((l) => (
          <div key={l.id} className="wa-card" style={{ opacity: l.status === 'dismissed' ? 0.6 : 1 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h4>{l.title}</h4>
                <div className="sub">{[l.company, l.experience, l.location].filter(Boolean).join(' · ')}</div>
              </div>
              <span className="wa-row-time">{listTime(l.at)}</span>
            </div>
            <div className="sub" style={{ marginTop: 6 }}>
              {l.summary}
            </div>
            <div className="wa-text" style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 13 }}>
              {l.links.map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer">
                  {u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}
                </a>
              ))}
              {l.emails.map((e) => (
                <span key={e}>{e}</span>
              ))}
            </div>
            <details>
              <summary>Full post</summary>
              <div className="wa-text" style={{ marginTop: 6 }}>
                {formatText(l.text)}
              </div>
            </details>
            <div className="wa-job">
              <LeadActions lead={l} />
              <button className="wa-mini-btn" onClick={() => onShow(l)} title={`Show it in ${l.chatName}`}>
                Show in chat
              </button>
            </div>
            {extByLead.get(l.id) && <ExternalPanel key={`${extByLead.get(l.id)!.status}-${extByLead.get(l.id)!.attempts}-${extByLead.get(l.id)!.questions.length}`} rec={extByLead.get(l.id)!} />}
          </div>
        ))}
      </div>
    </>
  );
};

// ------------------------------------------------------------------ linking

/** Not linked yet (or unlinked): the WhatsApp Web landing card, with the QR code once linking starts. */
const LinkScreen: React.FC<{ loading: boolean; error: boolean }> = ({ loading, error }) => {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['wa-status'], queryFn: apiClient.whatsappStatus, enabled: false });
  const st = status.data;
  const connect = useMutation({ mutationFn: apiClient.whatsappConnect, onSuccess: () => qc.invalidateQueries({ queryKey: ['wa-status'] }), onError: (e) => toast.error(requestError(e)) });
  const linking = st?.state === 'qr' || st?.state === 'connecting' || connect.isPending;

  return (
    <div className="wa" style={{ flexDirection: 'column' }}>
      <div className="wa-link-page">
        <div className="wa-link-band" />
        <div className="wa-link-card">
          <div style={{ flex: 1, minWidth: 260 }}>
            <h2>Use WhatsApp on AutoApply</h2>
            <ol>
              <li>Open WhatsApp on your phone</li>
              <li>
                Tap <strong>Menu</strong> or <strong>Settings</strong> and select <strong>Linked devices</strong>
              </li>
              <li>
                Tap <strong>Link a device</strong>
              </li>
              <li>Point your phone at this screen to capture the QR code</li>
            </ol>
            <p style={{ color: 'var(--wa-muted)', marginTop: 28, lineHeight: 1.6, display: 'flex', gap: 8 }}>
              <Lock size={16} style={{ flexShrink: 0, marginTop: 3 }} />
              Read-only: nothing is sent, no blue ticks go out and your phone keeps its notifications. Only the chats you pick are stored, on this laptop.
            </p>
            {error && <p style={{ color: '#f15c6d' }}>Could not reach the backend.</p>}
            {st?.error && <p style={{ color: '#f0a3a3' }}>{st.error}</p>}
          </div>
          <div className="wa-qr">
            {st?.state === 'qr' && st.qr ? (
              <img src={st.qr} alt="WhatsApp link QR code" width={248} height={248} />
            ) : linking || loading ? (
              <Loader2 size={40} color="#00a884" className="wa-spin" />
            ) : (
              <button className="wa-green-btn" onClick={() => connect.mutate()}>
                Show QR code
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ auto-apply panel

/** The application to the employer's form: review the filled answers, answer what it could not, retry. */
const ExternalPanel: React.FC<{ rec: ExternalRecord }> = ({ rec }) => {
  const qc = useQueryClient();
  // Questions held back with a model draft start from that draft, for the owner to correct.
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(rec.questions.filter((q) => q.draft).map((q) => [q.label, q.draft as string])));
  const [showLog, setShowLog] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['wa-ext'] });
  const answer = useMutation({
    mutationFn: ({ label, value }: { label: string; value: string }) => apiClient.externalAnswer(rec.leadId, label, value),
    onSuccess: () => {
      toast.success('Saved (and remembered for future forms)');
      refresh();
    },
    onError: (e) => toast.error(requestError(e)),
  });
  const act = useMutation({
    mutationFn: (a: 'approve' | 'retry' | 'skip' | 'applied') => apiClient.externalAction(rec.leadId, a),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ['wa-leads'] });
    },
    onError: (e) => toast.error(requestError(e)),
  });
  const input = (label: string, current: string, options?: string[], long = false) => {
    const v = draft[label] ?? current;
    const set = (x: string) => setDraft({ ...draft, [label]: x });
    const changed = draft[label] !== undefined && draft[label] !== current;
    return (
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
        {options && options.length ? (
          <select className="wa-input" value={v} onChange={(e) => set(e.target.value)}>
            <option value="">Choose…</option>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ) : long ? (
          <textarea className="wa-input" rows={Math.min(8, Math.max(2, Math.ceil(v.length / 90)))} value={v} onChange={(e) => set(e.target.value)} />
        ) : (
          <input className="wa-input" value={v} onChange={(e) => set(e.target.value)} />
        )}
        {(changed || !current) && (
          <button className="wa-mini-btn primary" disabled={!v || answer.isPending} onClick={() => answer.mutate({ label, value: v })}>
            Save
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="wa-ext">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13 }}>Auto-apply{rec.ats ? ` · ${rec.ats}` : ''}</strong>
        <span className={`wa-tag${EXT_CLASS[rec.status] || ''}`}>{EXT_TEXT[rec.status]}</span>
        {rec.appliedAt && <span className="wa-tag done">{new Date(rec.appliedAt).toLocaleString()}</span>}
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {rec.status === 'review' && (
            <button className="wa-mini-btn primary" disabled={act.isPending} onClick={() => act.mutate('approve')}>
              Approve &amp; submit
            </button>
          )}
          {['failed', 'unconfirmed', 'waiting_login', 'skipped'].includes(rec.status) && (
            <button className="wa-mini-btn primary" disabled={act.isPending} onClick={() => act.mutate('retry')}>
              Retry
            </button>
          )}
          {['failed', 'unconfirmed', 'waiting_login', 'needs_you', 'review'].includes(rec.status) && (
            <button className="wa-mini-btn" disabled={act.isPending} onClick={() => act.mutate('applied')} title="It went through, or you applied by hand">
              Mark applied
            </button>
          )}
          {!['applied', 'skipped'].includes(rec.status) && (
            <button className="wa-mini-btn" disabled={act.isPending} onClick={() => act.mutate('skip')}>
              Skip
            </button>
          )}
        </span>
      </div>
      {rec.error && <div className="wa-ext-error">{rec.error}</div>}
      {rec.questions.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div className="sub" style={{ marginBottom: 6 }}>
            The form asks these and the system could not answer them confidently. Your answers are saved for future forms too:
          </div>
          {rec.questions.map((q) => (
            <div key={q.label} className="wa-qa">
              <div className="wa-qa-q">{q.label}</div>
              {q.why && <div className="wa-ext-error" style={{ marginTop: 0, marginBottom: 4 }}>{q.why}</div>}
              {input(q.label, '', q.options, q.type === 'textarea' || !!q.draft)}
            </div>
          ))}
        </div>
      )}
      {rec.status === 'review' && (
        <div style={{ marginTop: 8 }}>
          <div className="sub" style={{ marginBottom: 6 }}>
            Filled in the AutoApply Chrome. Check the answers (edit and Save any), then Approve &amp; submit. After {3} approvals it submits on its own.
          </div>
          {rec.answers.map((a) => (
            <div key={a.label} className="wa-qa">
              <div className="wa-qa-q">
                {a.label}
                <span className="wa-qa-src">
                  {a.source}
                  {a.confidence < 1 ? ` · ${Math.round(a.confidence * 100)}%` : ''}
                </span>
              </div>
              {a.type === 'file' ? <div className="sub">{a.answer}</div> : input(a.label, a.answer, undefined, a.type === 'textarea' || a.answer.length > 90)}
            </div>
          ))}
        </div>
      )}
      {rec.trace.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <button className="wa-link-btn" onClick={() => setShowLog(!showLog)}>
            {showLog ? 'Hide' : 'Show'} activity ({rec.trace.length})
          </button>
          {showLog && <pre className="wa-ext-log">{rec.trace.join('\n')}</pre>}
        </div>
      )}
    </div>
  );
};
