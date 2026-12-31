/**
 * Pure helpers for the screenshot-apply flow (owner rule 2026-12-28): the owner WhatsApps a job screenshot to his
 * own chat, the system reads it, finds the job on the platform and applies with no judging at all.
 */

export type SharePlatform = 'linkedin' | 'hirist' | 'naukri' | 'indeed' | 'wellfound' | 'cutshort' | 'instahyre' | 'unknown';

export interface SharedJob {
  platform: SharePlatform;
  title: string;
  company: string;
  location: string;
  /** LinkedIn job id when a link or the text carries one. */
  linkedinJobId: string | null;
  /** The local model's view (null when the model was not reached). */
  isJobPosting?: boolean | null;
}

export interface CardLike {
  linkedinJobId: string;
  title: string;
  company: string;
  location: string;
}

/** A LinkedIn job id from a link in the text (jobs/view/<id>, currentJobId=<id>, lnkd shares keep the id). */
export function linkedinJobIdFrom(text: string): string | null {
  const t = text || '';
  const m = t.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^\s/?]*-)?(\d{8,12})/i) || t.match(/currentJobId=(\d{8,12})/i);
  return m ? m[1] : null;
}

/** Which site the screenshot shows, from words only that site prints on its job pages. */
export function platformOf(text: string): SharePlatform {
  const t = (text || '').toLowerCase();
  if (/linkedin|easy apply|people clicked apply|promoted by hirer|responses managed off linkedin|see how you compare|meet the hiring team/.test(t)) return 'linkedin';
  if (/hirist/.test(t)) return 'hirist';
  if (/naukri/.test(t)) return 'naukri';
  if (/wellfound|angellist/.test(t)) return 'wellfound';
  if (/cutshort/.test(t)) return 'cutshort';
  if (/instahyre/.test(t)) return 'instahyre';
  if (/indeed/.test(t)) return 'indeed';
  return 'unknown';
}

/**
 * OCR reads a capital "I" as a lower-case "l" in short words: "Applied AI" comes out "Applied Al", "GenAI" as
 * "GenAl", "AI/ML" as "Al/ML". Used on job titles only (a company may really be called "Al ...").
 */
export function fixOcrTitle(s: string): string {
  return (s || '').replace(/\b(Gen)?Al\b/g, (_m, gen) => `${gen || ''}AI`);
}

const NOISE = /^(\d{1,2}[:.]\d{2}.*|.*\b(vo)?lte\b.*|[\d%\s]+|back|share|save|apply|easy apply|more|show more|about the job|jobs|home|my network|post|notifications|search|messaging)$/i;

/**
 * Best-effort fallback when the local model is unavailable: on a LinkedIn job page the title is the first long line
 * after the company line, and the line under it starts with the location (" · 2 weeks ago · 40 applicants").
 */
export function heuristicParse(ocr: string): SharedJob {
  const lines = (ocr || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[|•]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2 && !NOISE.test(l));
  const metaIdx = lines.findIndex((l) => /·|\bago\b|applicants?|people clicked/i.test(l) && /[A-Za-z]{3}/.test(l));
  let title = '';
  let company = '';
  let location = '';
  if (metaIdx >= 1) {
    // OCR often reads the "·" separators as "-" or "~".
    const meta = lines[metaIdx].split(/\s+[-–~]\s+|·/).map((s) => s.trim());
    location = meta[0] && !/ago|applicant|clicked/i.test(meta[0]) ? meta[0] : '';
    // Company line sits above the title on the mobile app; the title is the line right above the meta line.
    title = lines[metaIdx - 1];
    company = metaIdx >= 2 ? lines[metaIdx - 2] : '';
    // "Company · Location" on one line (desktop layout).
    if (/·/.test(title) && !company) {
      const [c, l] = title.split('·').map((s) => s.trim());
      company = c;
      location = location || l || '';
      title = lines[metaIdx - 2] || '';
    }
  }
  return { platform: platformOf(ocr), title: fixOcrTitle(title), company, location, linkedinJobId: linkedinJobIdFrom(ocr) };
}

/** Lower-case words without punctuation or company suffixes. */
export function words(s: string): string[] {
  return (s || '')
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|llp|llc|inc|corp|corporation|technologies|technology|solutions|software|services|india|co)\b\.?/g, ' ')
    .replace(/[^a-z0-9+#]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1);
}

/** Share of a's words found in b (0..1). */
export function overlap(a: string, b: string): number {
  const wa = words(a);
  if (!wa.length) return 0;
  const wb = new Set(words(b));
  return wa.filter((w) => wb.has(w)).length / wa.length;
}

/** Words that many company names share; they never prove two names are the same company ("UnoAI Infotech" vs "IndiaNIC Infotech"). */
const GENERIC_CO = /^(infotech|infosystems?|infoway|tech|techno|technolab|technolabs|labs?|systems?|consulting|consultancy|consultants?|global|digital|it|solutions?|group|ventures?|enterprises?|networks?|innovations?|soft|softech|softwares?|web|apps?|ai|data|cloud|studios?|media|hr|the|and|of|company|international|infra|works|world|hub)$/;

/**
 * Owner rule 2026-12-28 (after the IndiaNIC mix-up): two company names match only when their distinctive words do.
 * Generic words (Infotech, Solutions, Labs, ...) are ignored; a name with no distinctive word cannot be verified.
 */
export function companyMatches(a: string, b: string): boolean {
  const da = words(a).filter((w) => !GENERIC_CO.test(w));
  const db = words(b).filter((w) => !GENERIC_CO.test(w));
  if (!da.length || !db.length) return false;
  const sa = new Set(da);
  const sb = new Set(db);
  const ab = da.filter((w) => sb.has(w)).length / da.length;
  const ba = db.filter((w) => sa.has(w)).length / db.length;
  return Math.max(ab, ba) >= 0.5;
}

/** Marks of a LinkedIn feed post (a post in the home feed, not a job page). */
const FEED_MARKS = /\b(likes? this|like this|celebrates? this|loves? this|reposted this|commented on this|followed by|\d+[kK]?\+? linkedin followers|followers)\b/i;
/** Marks of a LinkedIn job page or job card. */
const JOB_PAGE_MARKS = /\b(easy apply|applicants|people clicked apply|about the job|meet the hiring team|promoted by hirer|actively reviewing applicants|responses managed off linkedin|see how you compare)\b/i;

/** A screenshot of a feed post about a job (no job page): never matched against LinkedIn job search. */
export function isFeedPost(ocr: string): boolean {
  return FEED_MARKS.test(ocr || '') && !JOB_PAGE_MARKS.test(ocr || '');
}

/** Email addresses a post asks to send resumes to. */
export function contactEmails(ocr: string): string[] {
  return Array.from(new Set((ocr || '').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || [])).slice(0, 3);
}

/**
 * Score a search-result card against what the screenshot shows. The company must match: a strong title match at
 * another company is a different job. Returns 0 when the company does not match.
 */
export function matchScore(want: SharedJob, card: CardLike): number {
  if (want.company && !companyMatches(want.company, card.company)) return 0;
  const company = Math.max(overlap(want.company, card.company), overlap(card.company, want.company));
  const title = (overlap(want.title, card.title) + overlap(card.title, want.title)) / 2;
  if (title < 0.5) return 0;
  const loc = want.location ? Math.max(overlap(want.location.split(',')[0], card.location), 0) : 0.5;
  return Math.round((company * 2 + title * 3 + loc) * 100) / 100;
}

/** The best card, or null; `tie` when another card scores the same (same role posted in several cities). */
export function bestMatch<T extends CardLike>(want: SharedJob, cards: T[]): { card: T; score: number; tie: T[] } | null {
  const scored = cards.map((card) => ({ card, score: matchScore(want, card) })).filter((x) => x.score > 0);
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  return { card: top.card, score: top.score, tie: scored.slice(1).filter((x) => x.score === top.score).map((x) => x.card) };
}

/** LinkedIn search URL for the shared job (no Easy Apply filter: a non-Easy Apply match is still reported back). */
export function searchUrl(job: SharedJob, mode: 'title+company' | 'title' = 'title+company'): string {
  const keywords = mode === 'title' ? job.title : `${job.title} ${job.company}`.trim();
  const q = new URLSearchParams({ keywords });
  const loc = (job.location || '').split(/[(,]/)[0].trim();
  if (loc && !/^(remote|on-?site|hybrid)$/i.test(loc)) q.set('location', loc);
  return `https://www.linkedin.com/jobs/search/?${q.toString()}`;
}

/**
 * Distinct signs that a screenshot shows ONE job posting (each counts once). A chat, a photo, a receipt or a feed
 * scroll rarely shows two of them; a LinkedIn / Naukri / Hirist job page shows several.
 */
const JOB_SIGNALS: RegExp[] = [
  /easy apply|\bapply now\b|\bapply\b/i,
  /\bapplicants?\b|people clicked apply|\bapplications?\b/i,
  /about the job|job description|responsibilities|requirements|qualifications/i,
  /\b(full[- ]time|part[- ]time|contract|internship)\b/i,
  /\b(on-?site|hybrid|remote|work from (home|office))\b/i,
  /\b(entry|mid-senior|associate|senior|director) level\b|\d+\s*[-–]\s*\d+\s*(yrs|years)|\bexperience\b/i,
  /\b(\d+\s*(ago|hours?|days?|weeks?|months?) ago|posted|reposted)\b/i,
  /\blpa\b|\bctc\b|salary|per annum|₹|\$\d/i,
  /meet the hiring team|promoted by hirer|hiring|recruiter|skills?:/i,
  /linkedin|naukri|hirist|indeed|wellfound|cutshort|instahyre/i,
];

/** How many distinct job-posting signs the OCR text shows (0..10). */
export function jobSignals(ocr: string): number {
  const t = ocr || '';
  return JOB_SIGNALS.filter((r) => r.test(t)).length;
}

/**
 * Owner rule 2026-12-28: a picture that is not a job posting is discarded (image and text deleted). A LinkedIn job
 * link always counts; otherwise it needs three signs, or two when the local model also says it is a job posting.
 */
export function looksLikeJob(ocr: string, modelSaysJob: boolean | null): boolean {
  if (linkedinJobIdFrom(ocr)) return true;
  const n = jobSignals(ocr);
  if (modelSaysJob === false) return n >= 5;
  if (modelSaysJob === true) return n >= 2;
  return n >= 3;
}

export const EXTRACT_SYSTEM =
  'You read the OCR text of a phone screenshot and decide whether it shows ONE job posting; if it does, you return the posting\'s facts exactly as printed. Never guess or invent: use an empty string for anything not printed.';

export function extractPrompt(ocr: string): string {
  return `OCR text of the screenshot (may contain status-bar noise and broken lines):
---
${ocr.slice(0, 4000)}
---
Return JSON: {"isJobPosting": true or false (true only if this is a single job posting / job page, not a chat, feed, photo or document), "platform": "linkedin|hirist|naukri|indeed|wellfound|cutshort|instahyre|unknown", "title": "job title as printed", "company": "company name as printed", "location": "city or place as printed, or empty"}`;
}
