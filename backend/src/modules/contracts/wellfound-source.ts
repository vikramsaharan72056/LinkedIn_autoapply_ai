import { LeadDraft, htmlToText, isOurRoleTitle } from './contract-sources';
import { SOFTWARE_TITLE, TOO_SENIOR } from './remote-boards';

/**
 * Wellfound (owner request 2026-12-28): read in the AutoApply Chrome where the owner is logged in. The page's own
 * search request (JobSearchResultsX) is replayed with our filters; only listings open to someone in India are kept.
 * Role tag ids were read from the site's role picker on 2026-12-29.
 */
export const WELLFOUND_ROLE_TAGS: Record<string, string> = {
  'Backend Engineer': '151647',
  'Full-Stack Engineer': '151718',
  'Software Engineer': '14726',
  'Machine Learning Engineer': '740740',
  'Frontend Engineer': '151711',
};
export const WELLFOUND_INDIA_TAG = '1647';

export interface WellfoundListing {
  id: string;
  slug: string;
  title: string;
  jobType?: string;
  remote?: boolean;
  acceptedRemoteLocationNames?: string[];
  locationNames?: string[];
  liveStartAt?: number;
  compensation?: string;
  primaryRoleTitle?: string;
}

export interface WellfoundStartup {
  name: string;
  slug?: string;
  highlightedJobListings?: WellfoundListing[];
}

export interface WellfoundDetail {
  description?: string;
  descriptionHtml?: string;
  yearsExperienceMin?: number | null;
  visaSponsorship?: boolean | null;
  skills?: { displayName?: string; name?: string }[];
}

const INDIA_PLACE = /\b(india|delhi|new delhi|gurgaon|gurugram|noida|greater noida|faridabad|ghaziabad|bangalore|bengaluru|mumbai|navi mumbai|pune|hyderabad|chennai|kolkata|ahmedabad|jaipur|chandigarh|mohali|lucknow|indore|kochi|coimbatore|surat|nagpur|thiruvananthapuram|bhubaneswar|vadodara)\b/i;
const OPEN_REGION = /\b(india|asia|apac|worldwide|anywhere|everywhere|global)\b/i;

/** The search response's startups, flattened to listings (promoted results wrap the startup one level deeper). */
export function wellfoundListings(body: any): { startup: WellfoundStartup; job: WellfoundListing }[] {
  const edges = body?.data?.talent?.jobSearchResults?.startups?.edges || [];
  const out: { startup: WellfoundStartup; job: WellfoundListing }[] = [];
  for (const e of edges) {
    const s: WellfoundStartup = e?.node?.promotedStartup || e?.node;
    for (const j of s?.highlightedJobListings || []) out.push({ startup: s, job: j });
  }
  return out;
}

/** Why a listing is open to the owner, or null. Remote accepting India/Asia/worldwide, or the role sits in India. */
export function wellfoundEligibility(j: WellfoundListing): string | null {
  const accepted = j.acceptedRemoteLocationNames || [];
  const places = j.locationNames || [];
  if (j.remote && accepted.some((a) => OPEN_REGION.test(a))) return `Remote: accepts ${accepted.join(', ')}`;
  const inIndia = places.filter((p) => INDIA_PLACE.test(p));
  if (inIndia.length) return `${j.remote ? 'Remote or ' : ''}${inIndia.slice(0, 3).join(' / ')} (India)`;
  return null;
}

/** List-level filter: full-time software role, not above the owner's level, recent, open to India. */
export function wellfoundKeep(j: WellfoundListing, maxDays: number, now = Date.now()): boolean {
  if (j.jobType && !/full[-_ ]?time/i.test(j.jobType)) return false;
  if (!isOurRoleTitle(j.title) || !SOFTWARE_TITLE.test(j.title) || TOO_SENIOR.test(j.title)) return false;
  if (!j.liveStartAt || now - j.liveStartAt * 1000 > maxDays * 86400000) return false;
  return !!wellfoundEligibility(j);
}

export function fromWellfound(startup: WellfoundStartup, j: WellfoundListing, d: WellfoundDetail | null): LeadDraft {
  const url = `https://wellfound.com/jobs/${j.id}-${j.slug}`;
  const text = htmlToText(d?.descriptionHtml || d?.description || '');
  const skills = (d?.skills || []).map((s) => s.displayName || s.name).filter(Boolean);
  const extra = [
    d?.yearsExperienceMin ? `Requires ${d.yearsExperienceMin}+ years of experience.` : '',
    skills.length ? `Skills: ${skills.join(', ')}.` : '',
  ].filter(Boolean);
  return {
    externalId: `wellfound:${j.id}`,
    source: 'wellfound',
    company: startup.name,
    title: j.title,
    url,
    applyUrl: url,
    pay: ['Full Time', j.compensation].filter(Boolean).join(', '),
    eligibility: wellfoundEligibility(j) || '',
    description: [text, ...extra].filter(Boolean).join('\n\n').slice(0, 6000),
    postedAt: j.liveStartAt ? new Date(j.liveStartAt * 1000) : null,
  };
}

/** The job page's own data (Next.js state) for one listing. */
export function wellfoundDetailFromHtml(html: string, id: string): WellfoundDetail | null {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    const st = JSON.parse(m[1])?.props?.pageProps?.apolloState?.data || {};
    const jl: any = Object.values(st).find((v: any) => v && v.__typename === 'JobListing' && String(v.id) === String(id)) || Object.values(st).find((v: any) => v && v.__typename === 'JobListing' && v.description);
    if (!jl) return null;
    const skills = (jl.skills || []).map((ref: any) => (ref && ref.__ref ? st[ref.__ref] : ref)).filter(Boolean);
    return { description: jl.description, descriptionHtml: jl.descriptionHtml, yearsExperienceMin: jl.yearsExperienceMin, visaSponsorship: jl.visaSponsorship, skills };
  } catch {
    return null;
  }
}
