import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Globe, Sparkles } from 'lucide-react';
import { apiClient } from '../lib/api';
import { PLATFORMS, usePlatform } from '../lib/platform';

/** Top bar: one tab per job platform. Everything below it (sidebar, board, applications) belongs to the selected platform only. */
export const TopNav: React.FC = () => {
  const { platform, switchTo } = usePlatform();
  const li = useQuery({ queryKey: ['browser-status'], queryFn: apiClient.getBrowserStatus, refetchInterval: 15000, retry: false });
  const hi = useQuery({ queryKey: ['hirist-status'], queryFn: apiClient.hiristStatus, refetchInterval: 30000, retry: false });
  const js = useQuery({ queryKey: ['js-status'], queryFn: apiClient.jobSearchStatus, refetchInterval: 30000, retry: false });
  const dot = (ok: boolean | undefined, warn?: boolean) => (
    <span className="topnav-dot" style={{ background: ok ? (warn ? 'var(--accent-yellow)' : 'var(--accent-green)') : 'var(--accent-red)' }} />
  );
  const info = (id: string): { dot: React.ReactNode; title: string } => {
    if (id === 'linkedin') return { dot: dot(li.data?.connected, li.data?.loggedIn === false), title: li.data?.connected ? `LinkedIn app connected${li.data?.loggedIn === false ? ' (not logged in)' : ''}` : 'LinkedIn app not connected' };
    if (id === 'hirist') return { dot: dot(hi.data?.connected, hi.data?.loggedIn === false), title: hi.data?.connected ? `Hirist Chrome connected${hi.data?.loggedIn === false ? ' (not logged in)' : ''}` : 'AutoApply Chrome for Hirist not running' };
    const s = js.data;
    const ok = !!s?.dirOk && !!s?.toolchain?.claude;
    const warn = ok && (!s?.profileReady || !s?.toolchain?.bun || !s?.toolchain?.lualatex);
    return { dot: dot(ok, warn), title: ok ? (warn ? 'Framework runs; profile or toolchain incomplete' : 'Framework ready') : 'Framework workspace or Claude Code CLI missing' };
  };
  return (
    <div className="topnav" role="tablist" aria-label="Job platform">
      {PLATFORMS.map((p) => {
        const active = p.id === platform;
        const { dot: status, title } = info(p.id);
        return (
          <button key={p.id} role="tab" aria-selected={active} className={`topnav-tab ${active ? 'active' : ''}`} onClick={() => switchTo(p.id)} title={title}>
            {p.id === 'linkedin' ? <Briefcase size={15} /> : p.id === 'hirist' ? <Globe size={15} /> : <Sparkles size={15} />}
            {p.label}
            {status}
          </button>
        );
      })}
      <span className="topnav-hint">Each tab is its own board: jobs, scans and applications never mix.</span>
    </div>
  );
};
