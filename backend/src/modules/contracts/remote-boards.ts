import { LeadDraft, htmlToText, isOurRoleTitle } from './contract-sources';
import { offersVisaSponsorship } from '../local-judge/remote-abroad';

/**
 * International job feeds (owner request 2026-12-28, "continue with the international thing").
 * All four publish open JSON feeds; nothing here logs in or gets past a challenge.
 * Owner rule: outside India only work-from-home roles open to India, or on-site/hybrid where the posting sponsors the visa.
 */

export const TOO_SENIOR = /\b(staff|principal|lead|head|director|manager|vp|vice president|architect|intern|internship|trainee|working student|werkstudent)\b/i;

/** A remote board's region text that lets someone in India apply. Empty or unknown is NOT open (no guessing). */
export function regionOpenToIndia(region: string): boolean {
  const r = (region || '').trim();
  if (!r) return false;
  return /\b(worldwide|anywhere|global|globally|world|india|asia|apac|asia[- ]pacific|south asia)\b/i.test(r);
}

/** "Engineer" alone lets in thermal / welding / statistical roles: the title must name software work. */
export const SOFTWARE_TITLE = /\b(software|developer|full[- ]?stack|front[- ]?end|back[- ]?end|web|ai|ml|machine learning|llm|genai|python|node(\.js)?|react|javascript|typescript|forward[- ]deployed|automation|platform|product engineer|founding engineer|applications? engineer)\b/i;

const fresh = (d: Date | null, maxDays: number, now: number) => !!d && !isNaN(d.getTime()) && now - d.getTime() <= maxDays * 86400000;

function keep(title: string, postedAt: Date | null, maxDays: number, now: number): boolean {
  return isOurRoleTitle(title) && SOFTWARE_TITLE.test(title) && !TOO_SENIOR.test(title) && fresh(postedAt, maxDays, now);
}

const money = (min?: number | null, max?: number | null, cur = 'USD', per = 'year') =>
  min || max ? `${cur} ${[min, max].filter(Boolean).map((n) => Number(n).toLocaleString('en-US')).join('-')} per ${per}` : '';

// ------------------------------------------------------------------ Remotive

export interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export function fromRemotive(j: RemotiveJob, maxDays: number, now = Date.now()): LeadDraft | null {
  const postedAt = j.publication_date ? new Date(`${j.publication_date}Z`.replace(/ZZ$/, 'Z')) : null;
  if (j.job_type && !/full_time/i.test(j.job_type)) return null;
  if (!regionOpenToIndia(j.candidate_required_location || '') || !keep(j.title, postedAt, maxDays, now)) return null;
  return {
    externalId: `remotive:${j.id}`,
    source: 'remotive',
    company: j.company_name,
    title: j.title,
    url: j.url,
    applyUrl: j.url,
    pay: ['Full Time', j.salary].filter(Boolean).join(', '),
    eligibility: `Remote: ${j.candidate_required_location}`,
    description: htmlToText(j.description || '').slice(0, 6000),
    postedAt,
  };
}

// ------------------------------------------------------------------ RemoteOK

export interface RemoteOkJob {
  id: string;
  epoch?: number;
  date?: string;
  company: string;
  position: string;
  tags?: string[];
  description?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  apply_url?: string;
  url: string;
}

export function fromRemoteOk(j: RemoteOkJob, maxDays: number, now = Date.now()): LeadDraft | null {
  if (!j || !j.position || !j.id) return null;
  const postedAt = j.epoch ? new Date(j.epoch * 1000) : j.date ? new Date(j.date) : null;
  if ((j.tags || []).some((t) => /^(contract|part time|internship)$/i.test(t))) return null;
  if (!regionOpenToIndia(j.location || '') || !keep(j.position, postedAt, maxDays, now)) return null;
  return {
    externalId: `remoteok:${j.id}`,
    source: 'remoteok',
    company: j.company,
    title: j.position,
    url: j.url,
    applyUrl: j.apply_url || j.url,
    pay: ['Full Time', money(j.salary_min, j.salary_max)].filter(Boolean).join(', '),
    eligibility: `Remote: ${j.location}`,
    description: htmlToText(j.description || '').slice(0, 6000),
    postedAt,
  };
}

// ------------------------------------------------------------------ Jobicy

export interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobDescription?: string;
  jobExcerpt?: string;
  pubDate?: string;
  annualSalaryMin?: number;
  annualSalaryMax?: number;
  salaryCurrency?: string;
}

export function fromJobicy(j: JobicyJob, maxDays: number, now = Date.now()): LeadDraft | null {
  const postedAt = j.pubDate ? new Date(j.pubDate.replace(' ', 'T') + (/[zZ+]/.test(j.pubDate.slice(10)) ? '' : 'Z')) : null;
  if ((j.jobType || []).length && !(j.jobType || []).some((t) => /full/i.test(t))) return null;
  if (!regionOpenToIndia(j.jobGeo || '') || !keep(j.jobTitle, postedAt, maxDays, now)) return null;
  return {
    externalId: `jobicy:${j.id}`,
    source: 'jobicy',
    company: j.companyName,
    title: htmlToText(j.jobTitle),
    url: j.url,
    applyUrl: j.url,
    pay: ['Full Time', money(j.annualSalaryMin, j.annualSalaryMax, j.salaryCurrency || 'USD')].filter(Boolean).join(', '),
    eligibility: `Remote: ${j.jobGeo}`,
    description: htmlToText(j.jobDescription || j.jobExcerpt || '').slice(0, 6000),
    postedAt,
  };
}

// ------------------------------------------------------------------ Arbeitnow (Germany)

export interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description?: string;
  remote?: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

/**
 * Arbeitnow lists German jobs. Kept only when the posting itself states visa sponsorship (on-site is then fine), or
 * when it is remote and open worldwide. A Germany-only remote job needs residence there, so it is not kept.
 */
export function fromArbeitnow(j: ArbeitnowJob, maxDays: number, now = Date.now()): LeadDraft | null {
  const postedAt = j.created_at ? new Date(j.created_at * 1000) : null;
  if ((j.job_types || []).some((t) => /(intern|praktikum|werkstudent|working student|part)/i.test(t))) return null;
  if (!keep(j.title, postedAt, maxDays, now)) return null;
  const text = htmlToText(j.description || '');
  const sponsored = offersVisaSponsorship(`${j.title}\n${text}`);
  const worldwideRemote = !!j.remote && regionOpenToIndia(`${j.location || ''} ${text.match(/\b(work from anywhere|remote[- ]?(worldwide|anywhere|global))\b/i)?.[0] || ''}`);
  if (!sponsored && !worldwideRemote) return null;
  return {
    externalId: `arbeitnow:${j.slug}`,
    source: 'arbeitnow',
    company: j.company_name,
    title: j.title,
    url: j.url,
    applyUrl: j.url,
    pay: 'Full Time',
    eligibility: sponsored ? `${j.location || 'Germany'}: visa sponsorship stated${j.remote ? ', remote' : ''}` : `Remote: ${j.location}`,
    description: text.slice(0, 6000),
    postedAt,
  };
}
