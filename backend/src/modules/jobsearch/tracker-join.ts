/**
 * Pure helpers for the Job Search lane: joining the framework's scraped jobs to its tracker rows,
 * reading the fit score out of a /apply report, and recognising LaTeX build leftovers.
 */

export interface TrackerLike {
  company: string;
  role: string;
  source?: string;
}

export interface JobLike {
  url?: string;
  company?: string;
  title?: string;
}

export const normText = (s?: string): string => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Posting URL without query, fragment or trailing slash, lower-cased. */
export const normUrl = (u?: string): string => (u || '').trim().toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '');

/**
 * The tracker row for a scraped job, if any. Join order: the posting URL the tracker's `source` column
 * holds, then company + exact role, then company + role prefix (/apply shortens a long portal title such as
 * "Full Stack Engineer - Node.js, NestJS, React, TypeScript | SaaS" to "Full Stack Engineer").
 */
export function matchTracker<T extends TrackerLike>(job: JobLike, tracker: T[]): T | null {
  const url = normUrl(job.url);
  if (url) {
    const byUrl = tracker.find((r) => /^https?:/i.test(r.source || '') && normUrl(r.source) === url);
    if (byUrl) return byUrl;
  }
  const c = normText(job.company);
  const t = normText(job.title);
  if (!c || !t) return null;
  const exact = tracker.find((r) => normText(r.company) === c && normText(r.role) === t);
  if (exact) return exact;
  return tracker.find((r) => {
    const role = normText(r.role);
    return normText(r.company) === c && role.length >= 8 && (t.startsWith(role) || role.startsWith(t));
  }) || null;
}

/** The fit score a /apply report states ("scores 80/100", "Fit evaluation: 82/100", "Overall: 78/100"). */
export function fitFromResult(text?: string): string | undefined {
  return (text || '').match(/(\d{1,3})\s*\/\s*100/)?.[1];
}

/**
 * A LaTeX build leftover next to a tailored CV or letter (main_<slug>.aux, cover_<slug>.log, the
 * verify_pdf text dump, ...). Never the .tex source or the .pdf, never the shared main.tex family.
 */
export function isLatexBuildArtifact(name: string): boolean {
  return /^(main|cover)_[a-z0-9_]+\.(aux|log|out|fls|fdb_latexmk|synctex\.gz|txt|toc|nav|snm)$/i.test(name);
}
