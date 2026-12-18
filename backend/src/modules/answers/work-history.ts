import * as fs from 'fs';
import * as path from 'path';

/**
 * Employment history parsed from the master resume (the single source of truth).
 * Header lines look like:
 *   Senior Full Stack Engineer — Brainerhub Solutions LLP | Jan 2025 – Apr 2026 | Ahmedabad, Gujarat, India (On-site)
 *   AI Full Stack Engineer (Backend-heavy) — PhoenixLabs | Jun 2026 – Present (full-time contract, ends Oct 2026) | Coimbatore, India (Remote)
 * followed by "- " bullet lines.
 */
export interface WorkEntry {
  title: string;
  company: string;
  /** "Jan 2025" */
  start: string;
  startMonth: number; // 1-12
  startYear: number;
  /** "Apr 2026" or "Present" */
  end: string;
  endMonth: number | null;
  endYear: number | null;
  current: boolean;
  endNote: string;
  location: string;
  mode: 'Remote' | 'On-site' | 'Hybrid' | '';
  employmentType: 'Contract' | 'Full-time';
  bullets: string[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m: number) => MONTHS[m - 1] || '';
const monthIndex = (abbr: string) => MONTHS.findIndex((m) => m.toLowerCase().startsWith(abbr.toLowerCase().slice(0, 3))) + 1;

const HEADER_RE = /^(?<title>.+?)\s[—–-]\s(?<company>.+?)\s\|\s(?<start>[A-Z][a-z]{2}\s\d{4})\s[–-]\s(?<end>Present|[A-Z][a-z]{2}\s\d{4})(?<note>\s\([^)]*\))?\s\|\s(?<location>.+)$/;

let cache: { file: string; mtime: number; entries: WorkEntry[] } | null = null;

export function resolveMasterResumePath(configured: string): string {
  if (!configured) return path.resolve(process.cwd(), '..', 'resumes', 'Master_Resume.txt');
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

export function parseWorkHistory(text: string): WorkEntry[] {
  const lines = text.split(/\r?\n/);
  const entries: WorkEntry[] = [];
  let inSection = false;
  let current: WorkEntry | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^PROFESSIONAL EXPERIENCE$/i.test(line) || /^(WORK )?EXPERIENCE$/i.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection && /^[A-Z][A-Z &/()-]{3,}$/.test(line) && !HEADER_RE.test(line)) {
      // Next ALL-CAPS section heading (KEY PROJECTS, EDUCATION, ...)
      break;
    }
    if (!inSection) continue;
    const m = line.match(HEADER_RE);
    if (m && m.groups) {
      const g = m.groups;
      const [sm, sy] = g.start.split(/\s+/);
      const present = /^present$/i.test(g.end);
      const [em, ey] = present ? ['', ''] : g.end.split(/\s+/);
      const loc = g.location.trim();
      const mode = /remote/i.test(loc) ? 'Remote' : /on-?site|in-?office/i.test(loc) ? 'On-site' : /hybrid/i.test(loc) ? 'Hybrid' : '';
      current = {
        title: g.title.trim(),
        company: g.company.trim(),
        start: g.start,
        startMonth: monthIndex(sm),
        startYear: parseInt(sy, 10),
        end: g.end,
        endMonth: present ? null : monthIndex(em),
        endYear: present ? null : parseInt(ey, 10),
        current: present,
        endNote: (g.note || '').replace(/^\s*\(|\)\s*$/g, '').trim(),
        location: loc.replace(/\s*\((remote|on-?site|hybrid)[^)]*\)\s*/i, '').trim(),
        mode,
        employmentType: /contract|freelance/i.test(`${g.title} ${g.note || ''}`) ? 'Contract' : 'Full-time',
        bullets: [],
      };
      entries.push(current);
      continue;
    }
    if (current && /^[-•]\s+/.test(line)) current.bullets.push(line.replace(/^[-•]\s+/, '').trim());
    else if (current && line === '') current = current; // blank lines inside an entry are fine
  }
  return entries;
}

/** Cached by file mtime so the master resume can be edited without a restart. */
export function loadWorkHistory(configuredPath: string): WorkEntry[] {
  const file = resolveMasterResumePath(configuredPath);
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (cache && cache.file === file && cache.mtime === mtime) return cache.entries;
    const entries = parseWorkHistory(fs.readFileSync(file, 'utf8'));
    cache = { file, mtime, entries };
    return entries;
  } catch {
    return cache?.entries || [];
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Pick the entry a question/context refers to by company name; `latest` when it says current/most recent. */
export function matchEntry(entries: WorkEntry[], text: string): WorkEntry | null {
  const t = norm(text);
  for (const e of entries) {
    const c = norm(e.company);
    const short = c.replace(/(pvtltd|privatelimited|llp|llb|inc|ltd|limited|llc|solutions?|technologies)$/g, '');
    // Distinctive first word ("brainerhub", "asvinfomedia", "phoenixlabs") covers typos in the rest of the name.
    const core = norm(e.company.split(/\s+/)[0]);
    if ((c && t.includes(c)) || (short.length >= 5 && t.includes(short)) || (core.length >= 6 && t.includes(core))) return e;
  }
  if (/current|most recent|latest|present|now/i.test(text)) return entries[0] || null;
  return null;
}

/** "2 years 2 months" and decimal years for an entry (end = today when current). */
export function tenure(e: WorkEntry): { months: number; years: number; text: string } {
  const now = new Date();
  const endY = e.current ? now.getFullYear() : e.endYear!;
  const endM = e.current ? now.getMonth() + 1 : e.endMonth!;
  const months = Math.max(0, (endY - e.startYear) * 12 + (endM - e.startMonth) + 1);
  const years = Math.round((months / 12) * 10) / 10;
  const y = Math.floor(months / 12);
  const m = months % 12;
  const text = [y ? `${y} year${y === 1 ? '' : 's'}` : '', m ? `${m} month${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ') || '0 months';
  return { months, years, text };
}
