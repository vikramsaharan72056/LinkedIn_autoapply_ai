/**
 * Contract-lead sources for the Contracts board: the owner's "Google Jobs" live-leads file (markdown tables),
 * the Himalayas jobs API (Contractor roles) and Hacker News "Who is hiring?" comments that offer contract work.
 * Pure functions, tested in contract-sources.spec.ts.
 */

export interface LeadDraft {
  externalId: string;
  source: string;
  company: string;
  title: string;
  url: string;
  applyUrl?: string | null;
  pay?: string;
  eligibility?: string;
  description?: string;
  tier?: string;
  postedAt?: Date | null;
  deadline?: Date | null;
  notes?: string;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** "26 Nov" / "1 Dec" in the given year (the file says the year once, in its heading). */
export function dayMonth(text: string, year: number): Date | null {
  const m = (text || '').match(/(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i);
  if (!m) return null;
  return new Date(Date.UTC(year, MONTHS[m[2].toLowerCase()], parseInt(m[1], 10)));
}

const stripMd = (s: string) => (s || '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[★✅⚠️]/g, '').replace(/\s+/g, ' ').trim();
const firstLink = (s: string) => (s || '').match(/\]\((https?:\/\/[^)\s]+)\)/)?.[1] || (s || '').match(/https?:\/\/\S+/)?.[0] || '';

/** "**Manta Health**: Full Stack Engineering Contractor" -> company + title. */
function companyTitle(cell: string): { company: string; title: string } {
  const m = cell.match(/\*\*(.+?)\*\*\s*[:\-–]\s*(.+)/);
  if (m) return { company: stripMd(m[1]), title: stripMd(m[2]) };
  const plain = stripMd(cell);
  const i = plain.indexOf(':');
  return i > 0 ? { company: plain.slice(0, i).trim(), title: plain.slice(i + 1).trim() } : { company: plain, title: '' };
}

/**
 * The owner's 08_Live_Leads file: Tier A (contract, strong fit), Tier B (fit with a catch), Tier C (full-time).
 * The white-label agency table is a list of companies to pitch, not postings, so it is not imported.
 */
export function parseLiveLeads(md: string): LeadDraft[] {
  const year = parseInt(md.match(/found (\d{4})-\d{2}-\d{2}/)?.[1] || String(new Date().getFullYear()), 10);
  const out: LeadDraft[] = [];
  let tier = '';
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^##\s+(Tier [ABC]|White-label)/i);
    if (h) {
      tier = /white/i.test(h[1]) ? '' : h[1].slice(-1).toUpperCase();
      continue;
    }
    if (!tier || !line.startsWith('|') || /^\|\s*[-:|\s]+\|?\s*$/.test(line) || /^\|\s*(★|lead)\s*\|/i.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 4) continue;
    // Tier A rows start with a star column.
    const c = tier === 'A' ? cells.slice(1) : cells;
    const { company, title } = companyTitle(c[0]);
    if (!company) continue;
    const all = cells.join(' | ');
    const url = firstLink(tier === 'A' ? c[5] || all : c[c.length - 1] || all) || firstLink(all);
    const deadline = /deadline/i.test(all) ? dayMonth(all.slice(all.search(/deadline/i)), year) : null;
    const posted = all.match(/posted\s+(\d{1,2}\s+[a-z]{3})/i)?.[1];
    out.push({
      externalId: `import:${company.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`,
      source: 'import',
      company,
      title,
      url,
      pay: stripMd(c[1] || ''),
      eligibility: stripMd(c[2] || ''),
      description: stripMd(tier === 'A' ? `${c[3] || ''} Gaps / risks: ${c[4] || ''}` : c[3] || ''),
      tier,
      postedAt: posted ? dayMonth(posted, year) : null,
      deadline,
      notes: 'Imported from Google Jobs / 08_Live_Leads (found 2026-10-09).',
    });
  }
  return out;
}

// ------------------------------------------------------------------ Himalayas

export interface HimalayasJob {
  title: string;
  companyName: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string;
  currency?: string;
  locationRestrictions?: string[];
  description?: string;
  excerpt?: string;
  applicationLink?: string;
  guid?: string;
  pubDate?: number;
  expiryDate?: number;
  seniority?: string[];
}

/** Open to someone in India: no country list, or India on it. */
export const himalayasEligible = (j: HimalayasJob) => !(j.locationRestrictions || []).length || (j.locationRestrictions || []).some((c) => /^india$/i.test(c));

/**
 * Full-time roles on Himalayas (owner request 2026-12-07; the site lists remote jobs only): open to India, posted in the
 * last maxDays days and not above the owner's level (4 years).
 */
export function himalayasFullTime(j: HimalayasJob, maxDays: number, now = Date.now()): boolean {
  if (!/^full[- ]?time$/i.test(j.employmentType || '') || !himalayasEligible(j)) return false;
  if (!j.pubDate || now - j.pubDate * 1000 > maxDays * 86400000) return false;
  return !/\b(staff|principal|lead|head|director|manager|vp|vice president|architect|intern|internship|trainee)\b/i.test(j.title || '');
}

export const isFullTime = (d: { pay?: string }) => /^full[- ]?time\b(?! contract)/i.test(d.pay || '');

/** Full-time leads must be software / AI engineering by title: a description that mentions AI is not enough ("3D Artist", "AI Trainer"). */
export function isOurRoleTitle(title: string): boolean {
  const t = title || '';
  if (/\b(support|trainer|artist|strategist|consultant|researcher|analyst|security|devsecops|devops|sre|site reliability|qa|test|sales|solutions? engineer|content|growth|marketing|data engineer|oracle|network|integration developer|devex)\b/i.test(t)) return false;
  return /\b(engineers?|engineering|developers?|programmer|swe|sde|full[- ]?stack)\b/i.test(t);
}

export function fromHimalayas(j: HimalayasJob): LeadDraft {
  const pay =
    j.minSalary || j.maxSalary
      ? `${j.currency || 'USD'} ${[j.minSalary, j.maxSalary].filter(Boolean).join('-')}${j.salaryPeriod ? ` per ${j.salaryPeriod.replace(/ly$/, '').replace(/^dai$/, 'day')}` : ''}`
      : '';
  const restr = j.locationRestrictions || [];
  return {
    externalId: `himalayas:${j.guid || j.applicationLink || `${j.companyName}:${j.title}`}`,
    source: 'himalayas',
    company: j.companyName,
    title: j.title,
    url: (j.guid || j.applicationLink || '').replace(/\?utm_source=api$/, ''),
    applyUrl: j.applicationLink || null,
    pay: [j.employmentType, pay].filter(Boolean).join(', '),
    eligibility: restr.length ? (restr.length > 6 ? `${restr.length} countries${restr.some((c) => /^india$/i.test(c)) ? ' incl. India' : ''}` : restr.join(', ')) : 'Worldwide',
    description: htmlToText(j.description || j.excerpt || '').slice(0, 6000),
    postedAt: j.pubDate ? new Date(j.pubDate * 1000) : null,
    deadline: j.expiryDate ? new Date(j.expiryDate * 1000) : null,
  };
}

// ------------------------------------------------------------------ Hacker News

export function htmlToText(html: string): string {
  return (html || '')
    .replace(/<p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>[^<]*<\/a>/gi, ' $1 ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x2F;/g, '/')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const ROLE = /\b(engineer|developer|programmer|architect|full[- ]?stack|back[- ]?end|front[- ]?end|swe|sde|contractor|freelancer?)\b/i;

/**
 * A "Who is hiring?" comment offering contract or freelance work, remote, and not limited to one other country.
 * The first line is "Company | Role | Location | REMOTE | Contract" in some order.
 */
export function fromHnComment(c: { id: number | string; text?: string | null; created_at?: string }): LeadDraft | null {
  const text = htmlToText(c.text || '');
  if (!text) return null;
  const head = text.split('\n')[0];
  if (!/\b(contract(or)?|freelanc\w*|part[- ]time)\b/i.test(head) && !/\b(contract(or)? (role|position|work)|freelance (role|position|work))\b/i.test(text.slice(0, 600))) return null;
  if (!/\bremote\b/i.test(head) && !/\bremote\b/i.test(text.slice(0, 400))) return null;
  const parts = head.split('|').map((s) => s.trim()).filter(Boolean);
  // Company: the first segment, unless it is a label ("Location: ..."); then a "Company:" line or the first link's site.
  const link0 = text.match(/https?:\/\/(?:www\.)?([^\/\s)]+)/)?.[1] || '';
  const labelled = text.match(/\bcompany\s*:\s*([^|\n]{2,60})/i)?.[1]?.trim();
  const first = parts[0]?.replace(/\(.*?\)/g, '').trim() || '';
  const company = !first || /^(location|role|position|title|hiring|remote)\s*:/i.test(first) || first.length > 60 ? labelled || link0.split('.').slice(-2, -1)[0] || 'HN poster' : first;
  // Title: a segment naming a role (not just "contract"), else the first "... Engineer/Developer" phrase in the text.
  const JOB = /\b(?:(?:senior|staff|lead|principal|junior|founding|full[- ]?stack|back[- ]?end|front[- ]?end|software|ai|ml|python|react|node(?:\.js)?|web|platform|data|llm)\s+){0,4}(?:engineer|developer|programmer|architect)s?\b/i;
  const segRole = parts.slice(1).find((p) => JOB.test(p) && p.length < 90);
  const title = segRole || text.match(JOB)?.[0] || parts.slice(1).find((p) => ROLE.test(p) && p.length < 60) || 'Contract role';
  const remoteOnlyElsewhere = /remote\s*\((us|usa|united states|uk|eu|europe|canada|us only|north america)[^)]*\)|\b(us|usa|uk|eu|canada)[- ]only\b|us citizens?|must (be|live) in the (us|uk)/i.test(head);
  const link = text.match(/https?:\/\/[^\s)]+/)?.[0] || '';
  return {
    externalId: `hn:${c.id}`,
    source: 'hn',
    company,
    title: title.replace(/\s+/g, ' ').trim(),
    url: `https://news.ycombinator.com/item?id=${c.id}`,
    applyUrl: link || null,
    pay: (head.match(/\$[\d,.]+k?\s*(?:-|to|–)\s*\$?[\d,.]+k?(?:\s*\/\s*(?:hr|hour|yr|year))?|\$[\d,.]+k?\s*\/\s*(?:hr|hour)/i) || [''])[0],
    eligibility: remoteOnlyElsewhere ? `Restricted: ${parts.filter((p) => /remote|only|us|uk|eu/i.test(p)).join(' / ')}` : parts.filter((p) => /remote|onsite|hybrid/i.test(p)).join(' / ') || 'Remote',
    description: text.slice(0, 6000),
    postedAt: c.created_at ? new Date(c.created_at) : null,
  };
}

/** Lowest years asked ("3-5 years", "5+ yrs"); null when not stated. */
export function minYears(text: string): number | null {
  const all = [...(text || '').matchAll(/(\d{1,2})\s*\+?\s*(?:-|to|–)?\s*(?:\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b/gi)].map((m) => parseInt(m[1], 10)).filter((n) => n > 0 && n < 30);
  return all.length ? Math.min(...all) : null;
}
