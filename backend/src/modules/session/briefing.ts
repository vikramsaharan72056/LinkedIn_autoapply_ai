import { InboxDigest, isNothingToDo } from './inbox-digest';

/**
 * Morning briefing (owner 2026-12-30): before the daily run, tell the owner what employers and recruiters sent
 * (Gmail replies, LinkedIn messages, LinkedIn connection requests) and the step each one needs. Pure helpers here;
 * BriefingService does the reading.
 */

export type BriefingSource = 'email' | 'linkedin_message' | 'linkedin_invite';

export interface BriefingItem {
  key: string;
  source: BriefingSource;
  who: string;
  about: string;
  step: string;
  at?: string;
  url?: string;
  /** First time this item appears in a briefing. */
  isNew: boolean;
}

export interface Briefing {
  at: string;
  items: BriefingItem[];
  newCount: number;
  spoken: string;
  errors: string[];
  /** Every inbox email of the last 24 hours with the owner's tasks (2026-12-31). */
  digest?: InboxDigest;
}

export interface LinkedInThread {
  name: string;
  time: string;
  snippet: string;
  unread?: boolean;
}

const STEP_BY_STAGE: Record<string, string> = {
  interview: 'Reply to fix the interview time, or join the call',
  assessment: 'Complete the assessment before its deadline',
  offer: 'Read the offer and decide',
  recruiter_reply: 'Read the reply and answer the recruiter',
  update: 'Read it; act if it asks for something',
  viewed: 'Nothing to do; your application was viewed',
};

export function stepForStage(stage: string): string {
  return STEP_BY_STAGE[stage] || 'Read it and decide';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** LinkedIn list times: "2:01 AM" (today), "Mon" (this week), "Dec 29", "Dec 29, 2025". Returns age in days, or null. */
export function linkedInAgeDays(time: string, now = new Date()): number | null {
  const t = time.trim().toLowerCase();
  if (/^\d{1,2}:\d{2}\s*(am|pm)?$/.test(t) || t === 'now' || /^\d+\s*(m|min|h|hr)s?$/.test(t)) return 0;
  if (t === 'yesterday') return 1;
  const wd = DAYS.indexOf(t.slice(0, 3));
  if (wd >= 0 && t.length <= 9 && !/\d/.test(t)) return ((now.getDay() - wd + 7) % 7) || 7;
  const m = /^([a-z]{3})[a-z]*\s+(\d{1,2})(?:,\s*(\d{4}))?$/.exec(t);
  if (m && MONTHS.includes(m[1])) {
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    let d = new Date(year, MONTHS.indexOf(m[1]), Number(m[2]));
    if (!m[3] && d.getTime() > now.getTime() + 86400000) d = new Date(--year, MONTHS.indexOf(m[1]), Number(m[2]));
    return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000));
  }
  return null;
}

/** Threads whose last message is from the other person, recent, and not an ad. */
export function threadsNeedingReply(threads: LinkedInThread[], maxAgeDays = 7, now = new Date()): LinkedInThread[] {
  return threads.filter((t) => {
    const s = t.snippet.trim();
    if (!t.name || !s) return false;
    if (/^you(:| sent)/i.test(s)) return false; // the owner wrote last
    if (/\bsponsored\b|^linkedin offer|inmail credit/i.test(s) || /sponsored/i.test(t.name)) return false;
    // 2026-12-30 first live briefing: thank-you notes and rejections need nothing from the owner.
    // if (NOTHING_TO_DO.test(s)) return false;
    // 2026-12-31: an acknowledgement that also asks for something stays (see inbox-digest isNothingToDo).
    if (isNothingToDo(s)) return false;
    const age = linkedInAgeDays(t.time, now);
    return age !== null && age <= maxAgeDays;
  });
}

/** Messages that need no action: acknowledgements and rejections (first live briefing, 2026-12-30). */
export const NOTHING_TO_DO = /thanks for applying|thank you for applying|thank you for your interest|requires an? (msc|master|phd)|we (have )?received your application|application (was |has been )?received|not be able to (take|proceed|move)|unfortunately|not (be )?moving forward|decided to (move|proceed) with other|regret to inform/i;

export function itemKey(source: BriefingSource, who: string, about: string): string {
  return `${source}:${who.toLowerCase().replace(/\s+/g, ' ').trim()}:${about.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 60)}`;
}

/** What the phone and PC speak: new items first (at most 5), then a count of the older open ones. */
export function spokenBriefing(items: BriefingItem[]): string {
  if (!items.length) return 'Morning check done: no new replies from employers or recruiters on email or LinkedIn. Starting the daily run.';
  const fresh = items.filter((i) => i.isNew);
  const older = items.length - fresh.length;
  const src = (i: BriefingItem) => (i.source === 'email' ? 'Email from' : i.source === 'linkedin_message' ? 'LinkedIn message from' : 'LinkedIn connection request from');
  const parts: string[] = [];
  parts.push(fresh.length ? `Before today's run: ${fresh.length} new ${fresh.length === 1 ? 'reply needs' : 'replies need'} you.` : `Before today's run: nothing new, but ${older} older ${older === 1 ? 'item is' : 'items are'} still open.`);
  fresh.slice(0, 5).forEach((i, n) => parts.push(`${n + 1}. ${src(i)} ${i.who}: ${i.about.slice(0, 90)}. ${i.step}.`));
  if (fresh.length > 5) parts.push(`And ${fresh.length - 5} more.`);
  if (fresh.length && older) parts.push(`${older} older ${older === 1 ? 'item is' : 'items are'} still open.`);
  parts.push('The full list is on the Applications page. The daily run continues now.');
  return parts.join(' ');
}
