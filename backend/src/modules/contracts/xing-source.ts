import { LeadDraft } from './contract-sources';

/**
 * XING (owner request 2026-12-07). XING's robots.txt closes /jobs/search, its GraphQL API and the external-application
 * links to bots, but publishes every posting in its job sitemaps. So: read the sitemaps, pick postings by the words in
 * their address, then read the JobPosting data on the page. Owner rule: outside India only work-from-home roles, so a
 * posting is kept only when it is fully remote, in English, does not need German and is not limited to Europe.
 * Pure functions, tested in xing-source.spec.ts.
 */

const STACK = /(^|-)(ai|ki|llms?|genai|gen-ai|agentic|full-?stack|python|react|reactjs|node-?js|next-?js|typescript|mern|founding)(-|$)/;
const ROLE = /(^|-)(engineers?|developer|entwickler|softwareentwickler|programmer|engineering)(-|$)/;
const NOT_OURS =
  /(^|-)(sap|abap|net|dotnet|java|php|angular|salesforce|thesis|masterarbeit|bachelorarbeit|praktikum|praktikant|werkstudent|working-student|intern|internship|postdoc|phd|ausbildung|sales|principal|architect|head|director|manager)(-|$)/;

export interface SitemapEntry {
  url: string;
  lastmod: string;
}

/** Postings in one sitemap file whose address names our stack and an engineering role, changed since `since`. */
export function xingCandidates(xml: string, since: Date): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  const re = /<loc>(https:\/\/www\.xing\.com\/jobs\/([a-z0-9-]+))<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const [, url, slug, lastmod] = m;
    if (!lastmod || new Date(lastmod) < since) continue;
    if (STACK.test(slug) && ROLE.test(slug) && !NOT_OURS.test(slug)) out.push({ url, lastmod });
  }
  return out;
}

export interface XingPosting {
  title: string;
  description: string;
  datePosted?: string;
  validThrough?: string;
  employmentType?: string | string[];
  hiringOrganization?: { name?: string };
}

export function xingPosting(html: string): XingPosting | null {
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const found = [JSON.parse(m[1])].flat().find((x: any) => x?.['@type'] === 'JobPosting');
      if (found) return found;
    } catch {
      /* another script block */
    }
  }
  return null;
}

export const plain = (html: string) =>
  (html || '')
    .replace(/<\/(p|li|h\d|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();

const count = (t: string, re: RegExp) => (t.match(re) || []).length;
const FULLY_REMOTE = /\b(100\s?% remote|fully[- ]remote|full[- ]remote|remote[- ]only|work from anywhere|remote[- ]first)\b/i;
const HYBRID = /\bhybrid\b|\bdays? (per|a) (week|month) in the office\b|\brelocation (support|package|assistance|budget)\b|\bmodern offices?\b|\bhome office (möglich|possible)\b/i;
/** Remote wording that is only a perk or only inside Europe: "anywhere in the EU", "abroad for up to 20 days", "100% remote during pregnancy". */
const PERK = /[^.\n]*\banywhere\b[^.\n]*\b(days|weeks|eu|europe|european|germany|emea)\b[^.\n]*|[^.\n]*\b100\s?% remote[^.\n]*\b(pregnancy|parental)\b[^.\n]*/gi;
const WORLD = /\b(work from anywhere|anywhere in the world|worldwide remote|remote[ -]*\(?(worldwide|global|anywhere)|hire (globally|worldwide)|any country|including india|based in india)\b/i;
const EUROPE_ONLY =
  /\b(remote|work(ing)?|live|living|based|located|reside|residence|residing|locations?|anywhere|eligible to work|right to work|work permit|work authori[sz]ation)\b[^.\n]{0,60}\b(germany|deutschland|austria|switzerland|europe|european|eu|emea|dach|uk|cet)\b/i;
const NEEDS_GERMAN = /\b(fluent|fluency|proficien\w*|very good|excellent|good|business|native|strong|c1|c2|b1|b2)\b[^.\n]{0,40}\bgerman\b|\bgerman\b[^.\n]{0,25}\b(required|mandatory|c1|c2|b1|b2|native|fluent|is a must)\b/i;
const GERMAN_OPTIONAL = /\bgerman\b[^.\n]{0,60}\b(plus|advantage|nice|bonus|not required|optional|beneficial)\b/i;

/** Why the owner cannot take this posting, or how sure we are that they can. */
export function xingFit(p: XingPosting): { ok: boolean; worldwide: boolean; why: string } {
  const no = (why: string) => ({ ok: false, worldwide: false, why });
  const text = `${p.title}\n${plain(p.description)}`;
  if (count(text, /\b(und|wir|mit|für|der|die|du|sie)\b/gi) >= count(text, /\b(and|we|with|for|the|you)\b/gi)) return no('written in German');
  if (HYBRID.test(text)) return no('hybrid or on-site');
  const own = text.replace(PERK, ' ');
  const worldwide = WORLD.test(own);
  // XING's own remote flag (TELECOMMUTE) often only means "home office possible", so the posting has to say it.
  if (!worldwide && !/\bremote\b/i.test(p.title) && !FULLY_REMOTE.test(own)) return no('not work-from-home');
  if (NEEDS_GERMAN.test(text) && !GERMAN_OPTIONAL.test(text)) return no('needs German');
  if (!worldwide && EUROPE_ONLY.test(text)) return no('remote only within Europe');
  return { ok: true, worldwide, why: worldwide ? 'remote from anywhere' : 'remote; ask whether they hire from India' };
}

export function fromXing(url: string, p: XingPosting): LeadDraft | null {
  const fit = xingFit(p);
  if (!fit.ok) return null;
  const date = (s?: string) => (s && !isNaN(Date.parse(s)) ? new Date(s) : null);
  return {
    externalId: `xing:${url.match(/-(\d+)$/)?.[1] || url}`,
    source: 'xing',
    company: p.hiringOrganization?.name || '',
    title: p.title,
    url,
    pay: [p.employmentType].flat().filter(Boolean).join(', ').replace(/_/g, ' ').toLowerCase(),
    eligibility: fit.worldwide ? 'Remote, worldwide' : 'Remote; posting does not say whether India is allowed',
    description: plain(p.description).slice(0, 6000),
    tier: fit.worldwide ? '' : 'B',
    postedAt: date(p.datePosted),
    deadline: date(p.validThrough),
    notes: fit.worldwide ? '' : 'Ask the company whether they hire remotely from India before applying.',
  };
}
