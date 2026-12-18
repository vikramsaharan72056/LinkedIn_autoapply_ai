import { companyKey, ResponseKind } from './response-classifier';

/**
 * Employer emails grouped into conversations, and one judgement per conversation.
 *
 * One application (or one recruiter's role) produces many emails: the screening request, the confirmation,
 * the calendar invite, automated reminders. The board shows one card per conversation, and its stage comes
 * from the newest decisive email: a rejection closes it, so automated reminders that arrive later are not to-dos.
 */
export interface ConvItem {
  id: string;
  kind: string;
  applicationId: string | null;
  /** Company of the matched application (joined by the caller). */
  appCompany?: string | null;
  appTitle?: string | null;
  fromAddress: string;
  fromName: string;
  subject: string;
  snippet: string;
  body?: string;
  company: string | null;
  title: string | null;
  receivedAt: Date;
  needsOwner: boolean;
  handledAt: Date | null;
}

export interface Conversation<T extends ConvItem = ConvItem> {
  key: string;
  /** Newest first. */
  items: T[];
  /** The conversation's stage: its newest decisive kind ('rejected' when a rejection closed it). */
  stage: ResponseKind | string;
  /** The rejection that closed it (later automated reminders do not reopen it; an interview or offer does). */
  closedBy: T | null;
  /** The email the card shows: the most urgent open one, else the closing one, else the newest. */
  headline: T;
  /** Something here still waits for the owner. */
  needsOwner: boolean;
  /** Emails on it that are open to-dos but superseded by the closing rejection. */
  superseded: T[];
}

/** Mail and hiring platforms many employers share: their domain says nothing about who wrote. */
const SHARED_DOMAIN =
  /(^|\.)(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|icloud|me|proton|protonmail|rediffmail|aol|zoho|zohomail|linkedin|greenhouse|greenhouse-mail|lever|workablemail|workable|ashbyhq|smartrecruiters|myworkday|myworkdayjobs|icims|jobvite|bamboohr|recruitee|teamtailor|zohorecruit|freshteam|darwinbox|keka|coderbyte|hackerrank|hackerearth|codility|codesignal|testgorilla|imocha|mettl|ropes|glider|xobin|calendly|google)\.[a-z.]+$/i;

const KIND_RANK: Record<string, number> = { offer: 7, interview: 6, assessment_done: 5.5, assessment: 5, recruiter_reply: 4, update: 3, rejected: 2, viewed: 1, acknowledged: 0, sent: 0 };
const URGENT: Record<string, number> = { offer: 5, interview: 4, assessment: 3, recruiter_reply: 2, update: 1 };

const words = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The employer's own domain label ("saludhealthcare" from jjacobe@saludhealthcare.com); null for shared domains. */
export function domainKey(address: string): string | null {
  const domain = (address || '').toLowerCase().split('@')[1] || '';
  if (!domain || SHARED_DOMAIN.test(domain)) return null;
  const labels = domain.split('.');
  // co.in, co.uk, com.au ...: the label before the two-part suffix.
  const twoPart = labels.length >= 3 && /^(co|com|net|org|ac|gov)$/.test(labels[labels.length - 2]);
  const label = labels[labels.length - (twoPart ? 3 : 2)] || '';
  return label.length >= 3 ? label : null;
}

/** "Mitchell Martin via Ropes" -> "Mitchell Martin" (the employer; the part after "via" is the platform). */
const viaName = (fromName: string): string | null => {
  const m = (fromName || '').match(/^(.+?)\s+via\s+.+$/i);
  return m ? m[1].trim() : null;
};

/** Long, specific role titles ("Full Stack Software Engineer (Python & React)") tie a recruiter's emails together. */
const specificTitle = (t: string | null | undefined): string | null => {
  const w = words(t || '');
  return w.split(' ').length >= 5 && w.length >= 25 ? w : null;
};

/** Group emails into conversations. Never merges two different applications into one. */
export function groupConversations<T extends ConvItem>(items: T[]): Conversation<T>[] {
  const parent = items.map((_, i) => i);
  const apps: Set<string>[] = items.map((it) => new Set(it.applicationId ? [it.applicationId] : []));
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // Two different applications at one company stay two conversations.
    if (apps[ra].size && apps[rb].size && ![...apps[ra]].some((x) => apps[rb].has(x))) return;
    parent[rb] = ra;
    for (const x of apps[rb]) apps[ra].add(x);
  };

  // Names that identify an employer, for the "this email names that company" link.
  const orgNames = new Map<string, string>(); // words -> org key
  for (const it of items) {
    for (const n of [it.company, it.appCompany, viaName(it.fromName)]) {
      const w = words(n || '');
      if (w.length >= 5) orgNames.set(w, `org:${companyKey(n!)}`);
    }
  }
  const titles = new Set(items.flatMap((it) => [specificTitle(it.title), specificTitle(it.appTitle)]).filter(Boolean) as string[]);

  const keysOf = (it: T): string[] => {
    const keys: string[] = [];
    if (it.applicationId) keys.push(`app:${it.applicationId}`);
    for (const n of [it.company, it.appCompany, viaName(it.fromName)]) if (n && companyKey(n).length >= 3) keys.push(`org:${companyKey(n)}`);
    const addr = (it.fromAddress || '').toLowerCase();
    const dom = domainKey(addr);
    if (dom) keys.push(`dom:${dom}`);
    else if (/^hit-reply@linkedin\.com$/.test(addr) && it.fromName) keys.push(`li:${words(it.fromName)}`);
    else if (addr && !/^(no-?reply|do-?not-?reply|notifications?|team|hello|support|jobs-noreply)\b/.test(addr) && !/linkedin\.com$/.test(addr)) keys.push(`addr:${addr}`);
    const text = ` ${words(`${it.subject} ${it.body || it.snippet}`)} `;
    for (const t of titles) if (text.includes(` ${t} `)) keys.push(`role:${t}`);
    for (const [w, key] of orgNames) if (text.includes(` ${w}`)) keys.push(key);
    const own = specificTitle(it.title);
    if (own) keys.push(`role:${own}`);
    return keys;
  };

  // Application keys first, so the conflict check sees which application each group belongs to.
  const owner = new Map<string, number>();
  const all = items.map((it, i) => ({ i, keys: keysOf(it) }));
  for (const pass of [true, false]) {
    for (const { i, keys } of all) {
      for (const k of keys) {
        if (k.startsWith('app:') !== pass) continue;
        const seen = owner.get(k);
        if (seen === undefined) owner.set(k, i);
        else union(seen, i);
      }
    }
  }

  const groups = new Map<number, T[]>();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(it);
  });
  return [...groups.values()].map((g) => judge(g)).sort((a, b) => Number(b.needsOwner) - Number(a.needsOwner) || b.items[0].receivedAt.getTime() - a.items[0].receivedAt.getTime());
}

/** Judge one conversation (exported for tests). */
export function judge<T extends ConvItem>(group: T[]): Conversation<T> {
  const asc = [...group].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  let closedBy: T | null = null;
  for (const it of asc) {
    if (it.kind === 'rejected') closedBy = it;
    // Only a person inviting to an interview, or an offer, reopens a closed conversation; automated reminders do not.
    else if (closedBy && (it.kind === 'interview' || it.kind === 'offer')) closedBy = null;
  }
  // The owner submitted the test: assessment invitations and reminders before that confirmation are done.
  const lastDone = asc.filter((it) => it.kind === 'assessment_done').pop();
  const testDone = (it: T) => !!lastDone && it.kind === 'assessment' && it.receivedAt <= lastDone.receivedAt;
  const items = asc.reverse();
  const superseded = closedBy ? items.filter((it) => it.needsOwner) : items.filter((it) => it.needsOwner && testDone(it));
  const open = closedBy ? [] : items.filter((it) => it.needsOwner && !testDone(it));
  const stage = closedBy
    ? 'rejected'
    : items.reduce((best, it) => ((KIND_RANK[it.kind] ?? 0) > (KIND_RANK[best] ?? -1) ? it.kind : best), items[0].kind);
  const headline = open.length
    ? [...open].sort((a, b) => (URGENT[b.kind] ?? 0) - (URGENT[a.kind] ?? 0) || b.receivedAt.getTime() - a.receivedAt.getTime())[0]
    : closedBy || items[0];
  const key = headline.applicationId ? `app:${headline.applicationId}` : `msg:${items[items.length - 1].id}`;
  return { key, items, stage, closedBy, headline, needsOwner: open.length > 0, superseded };
}
