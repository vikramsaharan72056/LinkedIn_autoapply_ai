/** Pure parsing of LinkedIn job-alert emails. No I/O; unit-tested. */

export interface ParsedAlert {
  seeAllUrls: string[];
  jobIds: string[];
  /** job id -> best-effort title text from the link. */
  titles: Record<string, string>;
  /** job id -> company / location text that follows the title link in the email. */
  meta: Record<string, { company?: string; location?: string }>;
}

const JOB_VIEW_RE = /https?:\/\/(?:www\.)?linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/gi;
const SEE_ALL_TEXT = /see all|view all|more jobs|see more|all \d+ jobs|view jobs|see jobs/i;

/** LinkedIn email links are often wrapped in a tracking redirect with the real URL in `url=`. */
export function unwrapTrackingUrl(href: string): string {
  try {
    const u = new URL(href);
    const inner = u.searchParams.get('url') || u.searchParams.get('destination') || u.searchParams.get('redirect');
    if (inner && /linkedin\.com/.test(inner)) return unwrapTrackingUrl(decodeURIComponent(inner));
  } catch {
    /* not a URL */
  }
  return href;
}

/**
 * Turn an email link into a URL the LinkedIn app can open:
 * drop the `/comm/` email prefix and tracking params, keep search parameters.
 */
export function normalizeLinkedInUrl(href: string): string {
  const raw = unwrapTrackingUrl(href.replace(/&amp;/g, '&'));
  try {
    const u = new URL(raw);
    if (!/(^|\.)linkedin\.com$/.test(u.hostname)) return raw;
    u.hostname = 'www.linkedin.com';
    u.pathname = u.pathname.replace(/^\/comm\//, '/');
    const keep = new Set(['keywords', 'location', 'geoId', 'f_AL', 'f_WT', 'f_E', 'f_TPR', 'distance', 'currentJobId', 'savedSearchId', 'sortBy', 'start', 'origin', 'f_JT', 'f_C']);
    for (const key of Array.from(u.searchParams.keys())) {
      if (!keep.has(key)) u.searchParams.delete(key);
    }
    u.hash = '';
    return u.toString();
  } catch {
    return raw;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&middot;/g, '·')
    .replace(/&bull;/g, '•')
    .replace(/&ndash;|&mdash;/g, '-')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** HTML fragment -> visible text lines. Handles comments, tags and a truncated trailing tag. */
function htmlToLines(fragment: string): string[] {
  return decodeEntities(
    fragment
      .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*>/g, '\n')
      .replace(/<[^>]*$/, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

export function parseAlertHtml(html: string, text = ''): ParsedAlert {
  const jobIds = new Set<string>();
  const titles: Record<string, string> = {};
  const meta: Record<string, { company?: string; location?: string }> = {};
  const seeAll = new Set<string>();

  // Anchors: capture href + inner text.
  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html))) {
    const href = decodeEntities(m[1]);
    const inner = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const real = unwrapTrackingUrl(href);
    const view = real.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i);
    if (view) {
      jobIds.add(view[1]);
      if (inner && inner.length > 3 && inner.length < 120 && !titles[view[1]] && !/view job|see job|apply/i.test(inner)) {
        titles[view[1]] = inner;
        // The text right after the title link is usually "Company · Location".
        const after = htmlToLines(html.slice(anchorRe.lastIndex, anchorRe.lastIndex + 1500)).filter(
          (l) => !/^(view job|see job|apply|easy apply|promoted|actively hiring|be an early applicant|new)$/i.test(l) && !/^https?:\/\//i.test(l),
        );
        const line = after[0] || '';
        const parts = line.split(/\s*[·•]\s*|\s\|\s/).map((p) => p.trim()).filter(Boolean);
        const clean = (v?: string) => (v && v.length <= 80 && !/[<>{}]/.test(v) ? v : undefined);
        if (parts.length) {
          const company = clean(parts[0]);
          let location = clean(parts[1]);
          if (!location && after[1] && !/ago|applicant|₹|\$|year|month/i.test(after[1])) location = clean(after[1]);
          if (company) meta[view[1]] = { company, location };
        }
      }
      continue;
    }
    if (/linkedin\.com\/(?:comm\/)?jobs\/(search|collections|alerts)/i.test(real) || (SEE_ALL_TEXT.test(inner) && /linkedin\.com/i.test(real))) {
      seeAll.add(normalizeLinkedInUrl(real));
    }
  }

  // Bare URLs in HTML or plain text that the anchor pass missed.
  for (const src of [html, text]) {
    let j: RegExpExecArray | null;
    JOB_VIEW_RE.lastIndex = 0;
    while ((j = JOB_VIEW_RE.exec(src))) jobIds.add(j[1]);
    const searchRe = /https?:\/\/(?:www\.)?linkedin\.com\/(?:comm\/)?jobs\/(?:search|collections|alerts)[^\s"'<>)]*/gi;
    let s: RegExpExecArray | null;
    while ((s = searchRe.exec(src))) seeAll.add(normalizeLinkedInUrl(s[0]));
  }

  return { seeAllUrls: [...seeAll], jobIds: [...jobIds], titles, meta };
}

export function isAlertSender(from: string, senders: string[]): boolean {
  const f = (from || '').toLowerCase();
  return senders.some((s) => s && f.includes(s.toLowerCase()));
}

/** Transactional LinkedIn mails that also contain a few job links but are not alerts. */
export const NOT_AN_ALERT = /application (was|has been) (sent|submitted|viewed)|your application|you applied|application status|interview|message from|invitation|connection|endorsed|who viewed|password|security|verify|verification|receipt|invoice|premium/i;

export function isExcludedSubject(subject: string): boolean {
  return NOT_AN_ALERT.test(subject || '');
}

export function looksLikeJobAlert(subject: string, from: string): boolean {
  if (isExcludedSubject(subject)) return false;
  return /linkedin/i.test(from) && /job|hiring|opportunit|new .* for you|recommended|\bat\b .+/i.test(subject || '');
}
