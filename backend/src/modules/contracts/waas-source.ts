import { LeadDraft, isOurRoleTitle } from './contract-sources';
import { SOFTWARE_TITLE, TOO_SENIOR } from './remote-boards';

/**
 * Y Combinator's Work at a Startup (owner request 2026-12-29), read in the AutoApply Chrome where the owner is logged
 * in. The site searches an Algolia index (WaaSPublicCompanyJob) with a key it hands the logged-in page; the reader
 * replays that query with its own page size and reads the full job records from it.
 *
 * us_visa_required: "none" = US citizenship/visa not required, "possible" = will sponsor, "yes" = required
 * (labels checked against the site on 2026-12-29).
 */
export interface WaasHit {
  id: number;
  title: string;
  description?: string;
  job_type?: string;
  remote?: 'yes' | 'no' | 'only' | string;
  min_experience?: number | null;
  created_at?: string;
  skills?: string[];
  us_visa_required?: 'none' | 'possible' | 'yes' | string;
  locations_for_search?: string[];
  company_name?: string;
  company_team_size?: number;
}

const inIndia = (l: string) => /(^|, )IN$/.test(l.trim());

/** Why the job is open to the owner, or null (owner rules: India any city; remote that does not need US papers; abroad only when sponsored). */
export function waasEligibility(h: WaasHit): string | null {
  const locs = (h.locations_for_search || []).filter(Boolean);
  const cities = locs.filter(inIndia).filter((l) => l.split(',').length >= 3).map((l) => l.split(',')[0].trim());
  if (locs.some(inIndia)) return `${h.remote && h.remote !== 'no' ? 'Remote or ' : ''}${cities.length ? cities.slice(0, 3).join(' / ') : 'India'} (India)`;
  if (h.remote && h.remote !== 'no' && h.us_visa_required === 'none') return 'Remote: US work papers not required';
  if (h.us_visa_required === 'possible') {
    const place = locs.find((l) => l.split(',').length >= 3) || locs[0] || 'abroad';
    return `${h.remote === 'only' ? 'Remote' : 'On-site'} ${place}: visa sponsorship offered`;
  }
  return null;
}

export function waasKeep(h: WaasHit, maxDays: number, maxMinYears: number, now = Date.now()): boolean {
  if (h.job_type && !/full/i.test(h.job_type)) return false;
  // "Member of Technical Staff" is the usual engineering title at AI startups (the word "staff" there is not seniority).
  const mts = /\bmember of technical staff\b|\bmts\b/i.test(h.title);
  const title = h.title.replace(/\bmember of technical staff\b/gi, 'software engineer').replace(/\bsde\s*-?\s*\d\b/gi, 'sde');
  if (!mts && (!isOurRoleTitle(title) || !SOFTWARE_TITLE.test(title))) return false;
  if (TOO_SENIOR.test(title) || /\bsde\s*-?\s*[3-9]\b/i.test(h.title)) return false;
  if (h.min_experience != null && h.min_experience >= maxMinYears) return false;
  const t = h.created_at ? Date.parse(h.created_at) : NaN;
  if (isNaN(t) || now - t > maxDays * 86400000) return false;
  return !!waasEligibility(h);
}

export function fromWaas(h: WaasHit): LeadDraft {
  const url = `https://www.workatastartup.com/jobs/${h.id}`;
  const extra = [h.min_experience ? `Requires ${h.min_experience}+ years of experience.` : '', (h.skills || []).length ? `Skills: ${(h.skills || []).join(', ')}.` : ''].filter(Boolean);
  return {
    externalId: `waas:${h.id}`,
    source: 'workatastartup',
    company: h.company_name || '',
    title: h.title,
    url,
    applyUrl: url,
    pay: 'Full Time',
    eligibility: waasEligibility(h) || '',
    description: [(h.description || '').replace(/\r/g, ''), ...extra].filter(Boolean).join('\n\n').slice(0, 6000),
    postedAt: h.created_at ? new Date(h.created_at) : null,
  };
}
