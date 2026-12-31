/**
 * Owner report 2026-12-29: CodeRound AI got 15 applications since 10 Nov, the same roles again when they were posted
 * again under a new LinkedIn job id (Founding Platform Engineer 27 + 28 Dec, AI Research engineer-II 27 + 29 Dec,
 * Senior Applied AI Engineer 19 + 29 Dec). The apply loop only knew "already applied" per job id. Two checks now
 * run before each application:
 *  - the same company and the same title (ignoring pay notes, brackets and punctuation) was applied to before: a repost;
 *  - the company already had `maxPerCompany` applications in the last `days` days.
 * Jobs the owner shared himself are never stopped here.
 */

export interface PastApplication {
  company: string;
  title: string;
  at: Date;
}

export function normCompany(c: string): string {
  return (c || '')
    .toLowerCase()
    .replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|gmbh|llc|corp\.?|co\.?|technologies|technology|solutions|labs?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normTitle(t: string): string {
  return (t || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // "(Up to 25 LPA)", "(m/f/d)", "[Remote]"
    .replace(/\b(up to|upto)\b.*$/, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function repeatProblem(
  job: { company?: string; title?: string; ownerShared?: boolean },
  history: PastApplication[],
  opts: { maxPerCompany: number; days: number; now?: Date; skipReposts?: boolean },
): string | null {
  if (job.ownerShared) return null;
  const c = normCompany(job.company || '');
  if (!c) return null;
  const t = normTitle(job.title || '');
  const same = history.filter((h) => normCompany(h.company) === c);
  // Owner 2026-12-29: "If it is a reposted job, then we are supposed to apply for it again, so it's fine." The repost
  // check stays available (settings.apply.skipReposts = true) but is off by default.
  const repost = opts.skipReposts ? same.find((h) => t && normTitle(h.title) === t) : undefined;
  if (repost) return `already applied to "${repost.title}" at ${job.company} on ${repost.at.toISOString().slice(0, 10)} (the same job posted again)`;
  const since = (opts.now || new Date()).getTime() - opts.days * 86_400_000;
  const recent = same.filter((h) => h.at.getTime() >= since);
  if (opts.maxPerCompany > 0 && recent.length >= opts.maxPerCompany) {
    return `${recent.length} applications to ${job.company} in the last ${opts.days} days already (limit ${opts.maxPerCompany})`;
  }
  return null;
}
