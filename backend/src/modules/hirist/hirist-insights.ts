/**
 * Hirist facts that decide whether an application is worth sending and what happened to it afterwards
 * (2026-11-17 review: 82 of 89 applications were never opened; most went to postings ~12 days old).
 * Pure functions, tested in hirist-insights.spec.ts.
 */

const DAY = 86_400_000;

/**
 * When the job was posted: an exact date ("16/11/2026", "12-11-2026") or a relative text ("3 days ago",
 * "2 weeks ago", "today") read at `readAt`. Null when the text says nothing usable.
 */
export function postedAtFrom(text: string, readAt: Date = new Date()): Date | null {
  const t = (text || '').trim().toLowerCase();
  if (!t) return null;
  const exact = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (exact) {
    const d = new Date(Date.UTC(+exact[3], +exact[2] - 1, +exact[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  let days: number | null = null;
  if (/today|just now|hour|minute/.test(t)) days = 0;
  else if (/yesterday/.test(t)) days = 1;
  else {
    const m = t.match(/(\d+)\s+(day|week|month)/) || t.match(/^(a|an|one)\s+(day|week|month)/);
    if (m) days = (/^\d+$/.test(m[1]) ? parseInt(m[1], 10) : 1) * (m[2] === 'week' ? 7 : m[2] === 'month' ? 30 : 1);
  }
  return days === null ? null : new Date(readAt.getTime() - days * DAY);
}

/** Whole days between the posting date and `now`. */
export function ageDays(postedAt: Date | null | undefined, now: Date = new Date()): number | null {
  if (!postedAt) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(postedAt).getTime()) / DAY));
}

/** The job page line Hirist shows when the recruiter is not on Hirist at all. */
export const THIRD_PARTY = /posted (this job )?through (a )?third[- ]party tool/i;

export interface AppliedRow {
  title: string;
  appliedOn: string; // dd-mm-yyyy as the page prints it
  views: number;
  applications: number;
  recruiterActions: number;
  status: string; // Applied/Sent | Viewed | Downloaded | Shortlisted | Not suitable | ...
  recruiter: string;
  /** "Founder at HiringBlaze", "IT Recruiter at ..." */
  recruiterRole: string;
  lastActive: string;
  postedOn: string;
}

/**
 * Rows of the "Applied Jobs" page from its text, one value per line:
 * title, dd-mm-yyyy, views, applications, recruiter actions, status, "Follow Up", recruiter, role, "Last Active: ..",
 * "View Detailed Insights", "Posted on: d-m-yyyy".
 */
export function parseAppliedJobs(text: string): AppliedRow[] {
  const L = (text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const rows: AppliedRow[] = [];
  const date = /^\d{2}-\d{2}-\d{4}$/;
  const num = /^\d+$/;
  for (let i = 1; i + 4 < L.length; i++) {
    if (!(date.test(L[i]) && num.test(L[i + 1]) && num.test(L[i + 2]) && num.test(L[i + 3]))) continue;
    const r: AppliedRow = {
      title: L[i - 1],
      appliedOn: L[i],
      views: +L[i + 1],
      applications: +L[i + 2],
      recruiterActions: +L[i + 3],
      status: L[i + 4],
      recruiter: '',
      recruiterRole: '',
      lastActive: '',
      postedOn: '',
    };
    // Unopened rows have a "Follow Up" button before the recruiter; opened ones (Viewed, Downloaded...) do not.
    const NOT_NAME = /^(follow up|last active:|view detailed insights|posted on:)/i;
    const first = /^follow up$/i.test(L[i + 5] || '') ? i + 6 : i + 5;
    if (L[first] && !NOT_NAME.test(L[first])) {
      r.recruiter = L[first];
      if (L[first + 1] && !NOT_NAME.test(L[first + 1])) r.recruiterRole = L[first + 1];
    }
    for (let j = i + 5; j < Math.min(L.length, i + 14); j++) {
      const la = L[j].match(/^Last Active:\s*(.*)$/i);
      if (la) r.lastActive = la[1];
      const po = L[j].match(/^Posted on:\s*(\S+)/i);
      if (po) {
        r.postedOn = po[1];
        break;
      }
    }
    rows.push(r);
  }
  return rows;
}

/** What a Hirist status means for the application. */
export function statusKind(status: string): 'none' | 'viewed' | 'downloaded' | 'shortlisted' | 'rejected' {
  const s = (status || '').toLowerCase();
  if (/shortlist|interview|selected/.test(s)) return 'shortlisted';
  if (/not suitable|reject|declin/.test(s)) return 'rejected';
  if (/download/.test(s)) return 'downloaded';
  if (/view/.test(s)) return 'viewed';
  return 'none';
}

/** Loose title key for matching a row to our job ("Company - Title (4-8 yrs)" vs "Title"). */
export function titleKey(t: string): string {
  return (t || '')
    .toLowerCase()
    .replace(/\(\d+\s*-\s*\d+\s*yrs\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
