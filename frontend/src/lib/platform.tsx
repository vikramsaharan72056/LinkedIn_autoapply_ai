import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** The job platforms the board serves. LinkedIn lives at the root paths; the others under their prefix. */
export type Platform = 'linkedin' | 'hirist' | 'jobsearch' | 'contracts';

export const PLATFORMS: { id: Platform; label: string; prefix: string; home: string; pages: string[] }[] = [
  { id: 'linkedin', label: 'LinkedIn', prefix: '', home: '/apply', pages: ['/apply', '/applications'] },
  { id: 'hirist', label: 'Hirist', prefix: '/hirist', home: '/hirist/apply', pages: ['/apply', '/applications'] },
  { id: 'jobsearch', label: 'Job Search', prefix: '/jobsearch', home: '/jobsearch', pages: [] },
  // Freelance / contract leads (the owner's Google Jobs kit, merged 2026-11-10).
  { id: 'contracts', label: 'Contracts', prefix: '/contracts', home: '/contracts', pages: [] },
];

/** Pages shared as-is by every platform. */
const SHARED = ['/settings', '/profile'];

export function platformFromPath(pathname: string): Platform {
  for (const p of PLATFORMS) if (p.prefix && (pathname === p.prefix || pathname.startsWith(`${p.prefix}/`))) return p.id;
  return 'linkedin';
}

export function stripPrefix(pathname: string): string {
  for (const p of PLATFORMS) if (p.prefix && (pathname === p.prefix || pathname.startsWith(`${p.prefix}/`))) return pathname.slice(p.prefix.length) || '/';
  return pathname;
}

export function usePlatform() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return useMemo(() => {
    const platform = platformFromPath(pathname);
    const def = PLATFORMS.find((p) => p.id === platform)!;
    const isHirist = platform === 'hirist';
    const isJobSearch = platform === 'jobsearch';
    const prefix = def.prefix;
    const withPrefix = (p: string) => (prefix && !SHARED.includes(p) ? `${prefix}${p}` : p);
    const switchTo = (target: Platform) => {
      const base = stripPrefix(pathname);
      if (SHARED.includes(base)) return navigate(base);
      const t = PLATFORMS.find((p) => p.id === target)!;
      const known = t.pages.some((x) => base === x || base.startsWith(`${x}/`));
      return navigate(known ? `${t.prefix}${base}` : t.home);
    };
    return { platform, isHirist, isJobSearch, prefix, withPrefix, switchTo, label: def.label };
  }, [pathname, navigate]);
}
