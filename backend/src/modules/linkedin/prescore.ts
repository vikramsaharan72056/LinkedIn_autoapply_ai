import { targetSignals } from '../local-judge/target-signals';

/**
 * Fast, local relevance score for a scanned LinkedIn job card. No model call.
 * Used to rank the list before the user decides what to send to Claude.
 */
export interface PreScoreInput {
  title: string;
  company: string;
  location?: string;
  jdText?: string;
  isEasyApply: boolean;
  alreadyApplied: boolean;
  applicantsText?: string;
  isRemote?: boolean;
}

export interface PreScoreFilters {
  targetRoles: string[];
  targetTechStack: string[];
  excludeCompanies: string[];
  requireRemote: boolean;
  maxApplicants: number;
}

export interface PreScoreResult {
  score: number;
  reasons: string[];
  eligible: boolean;
}

export function parseApplicants(text?: string): number | null {
  if (!text) return null;
  const m = text.replace(/,/g, '').match(/(\d+)\s*(?:applicants?|people clicked apply)/i);
  if (m) return parseInt(m[1], 10);
  if (/over\s+100\s+applicants/i.test(text)) return 100;
  return null;
}

export function preScore(job: PreScoreInput, filters: PreScoreFilters): PreScoreResult {
  const reasons: string[] = [];
  let score = 0;
  let eligible = true;

  const title = (job.title || '').toLowerCase();
  const company = (job.company || '').toLowerCase();
  const text = `${title} ${(job.jdText || '').toLowerCase()}`;

  if (!job.isEasyApply) {
    eligible = false;
    reasons.push('Not Easy Apply');
  }
  if (job.alreadyApplied) {
    eligible = false;
    reasons.push('Already applied');
  }
  if (filters.excludeCompanies.some((c) => c && company.includes(c.toLowerCase()))) {
    eligible = false;
    reasons.push('Excluded company');
  }

  const roles = filters.targetRoles.map((r) => (r || '').toLowerCase().trim()).filter(Boolean);
  const roleHits = roles.filter((r) => title.includes(r));
  // "Backend Engineer" should still light up "Backend Developer": match the role's
  // discipline keyword (everything before engineer/developer/programmer).
  const roleKeywords = roles
    .map((r) => r.replace(/\b(engineer|developer|programmer|sde|swe|specialist)s?\b/g, '').replace(/[^a-z0-9+#. ]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((k) => k.length >= 3);
  const keywordHits = roleKeywords.filter((k) => title.replace(/[-_/]/g, ' ').includes(k));
  if (roleHits.length) {
    score += 40;
    reasons.push(`Role match: ${roleHits.slice(0, 3).join(', ')}`);
  } else if (keywordHits.length) {
    score += 30;
    reasons.push(`Role keyword: ${keywordHits.slice(0, 3).join(', ')}`);
  } else {
    const jdRoleHits = roles.filter((r) => text.includes(r));
    if (jdRoleHits.length) {
      score += 15;
      reasons.push(`Role mentioned in JD: ${jdRoleHits.slice(0, 2).join(', ')}`);
    }
  }

  const techHits = filters.targetTechStack.filter((t) => t && text.includes(t.toLowerCase()));
  if (techHits.length) {
    score += Math.min(40, techHits.length * 8);
    reasons.push(`Tech: ${techHits.slice(0, 5).join(', ')}`);
  }

  const remote =
    job.isRemote ||
    /remote|work from home|wfh/i.test(`${job.title || ''} ${job.location || ''} ${(job.jdText || '').slice(0, 800)}`);
  if (remote) {
    score += 10;
    reasons.push('Remote');
  } else if (filters.requireRemote) {
    eligible = false;
    reasons.push('Not remote (required)');
  }

  const applicants = parseApplicants(job.applicantsText);
  if (applicants !== null) {
    if (applicants < 25) {
      score += 10;
      reasons.push('Few applicants');
    } else if (applicants >= 100) {
      score -= 10;
      reasons.push('100+ applicants');
    }
    if (filters.maxApplicants > 0 && applicants > filters.maxApplicants) {
      eligible = false;
      reasons.push(`Over ${filters.maxApplicants} applicants`);
    }
  }

  // 2026-11-25: "Senior" alone is the owner's level now (4 years, 18-22 LPA band); only lead-and-above titles lose points.
  if (/\b(lead|principal|staff|architect|head of|director|manager)\b/.test(title) && !/3\+?\s*years|2\+?\s*years/.test(text)) {
    score -= 10;
    reasons.push('Senior-level title');
  }

  // Career target 2026-11-25: AI-first startup roles are judged first; service / low-pay postings later.
  const sig = targetSignals(job.title || '', job.jdText || '');
  const delta = sig.parts.reduce((n, [, v]) => n + v, 0);
  if (delta) {
    score += delta;
    reasons.push(...sig.parts.map(([k, v]) => `${k} (${v > 0 ? '+' : ''}${v})`));
  }
  if (/intern|trainee|fresher/.test(title)) {
    score -= 20;
    reasons.push('Junior-level title');
  }

  score = Math.max(0, Math.min(100, score));
  return { score, reasons, eligible };
}
