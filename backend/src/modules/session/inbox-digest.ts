/**
 * Daily inbox report (owner 2026-12-31): "give me a report on the emails you read, even if it was already read by
 * me ... and what are the tasks for the day for me, like for replies and all".
 *
 * Every inbox email of the last N hours is listed, read or unread, and sorted into a group. Emails that ask the
 * owner to do something become tasks with their deadline. Pure helpers here; BriefingService reads the mailbox.
 *
 * Why it exists: on 2026-12-31 CoinsLive asked for 12 screening answers by 2 PM, and the briefing dropped it because
 * the email began "Thank you for applying". An email that asks for something is never dropped as an acknowledgement.
 */

export interface InboxMail {
  messageId: string;
  inReplyTo?: string;
  fromAddress: string;
  fromName: string;
  subject: string;
  text: string;
  date: string;
  /** Already opened by the owner (\Seen). Read mail is still reported. */
  seen: boolean;
}

export type DigestGroup = 'task' | 'personal' | 'application_update' | 'job_alert' | 'noise';

export interface DigestEntry {
  group: DigestGroup;
  who: string;
  subject: string;
  /** What the owner has to do (tasks and personal items only). */
  task?: string;
  deadline?: string;
  at: string;
  seen: boolean;
  /** The owner already answered it (Sent folder): listed, but not a task. */
  replied?: boolean;
}

export interface InboxDigest {
  at: string;
  hours: number;
  total: number;
  unread: number;
  counts: Record<DigestGroup, number>;
  /** Tasks first (earliest deadline first), then personal items. */
  tasks: DigestEntry[];
  entries: DigestEntry[];
  spoken: string;
}

/** The email asks the owner to do something. Beats every acknowledgement phrase. */
export const ASKS_FOR_ACTION =
  /\b(please|kindly) (reply|respond|revert|answer|complete|submit|share|confirm|schedule|book|sign in|fill|send|upload|let us know)\b|\breply (to this (e-?mail|message)|by|with)\b|\banswers? (to )?(all|the|these|following) \d*\s*questions\b|\bcomplete (the|this|your) (ai )?(assessment|application|interview|test|task|assignment|form|profile)\b|\b(choose|pick) your task\b|\bdeadline\b|\b(by|before|till|until) \d{1,2}(:\d{2})?\s*(a\.?m\.?|p\.?m\.?)|\bwithin \d+ (hours|days)\b|\b(schedule|book) (a|your) (call|slot|time|interview)\b|\binterview (is )?scheduled\b|\bnext step\b|\bmandatory\b/i;

/** Rejections: nothing to do even if a "next step" phrase appears. */
export const REJECTION =
  /\bregret to inform\b|\bnot (be )?(moving|proceeding|progressing) (forward|ahead)\b|\bdecided to (move|proceed|go) (forward )?with other\b|\bnot be able to (take|proceed|move) (your application )?(any )?further\b|\bwill not be (moving|proceeding)\b|\bposition has been filled\b/i;

/** Acknowledgement / thank-you wording (the old briefing filter). On its own it means nothing to do. */
export const ACKNOWLEDGEMENT =
  /thanks for applying|thank you for applying|thank you for your interest|we (have )?received your application|application (was |has been )?received|application (confirmed|successful)|your application was (sent|viewed)|eingang ihrer bewerbung|requires an? (msc|master|phd)/i;

/**
 * Should this message be dropped as "nothing to do"? Rejections: yes. Acknowledgements: only when the message does
 * not also ask for something (CoinsLive 2026-12-31: "Thank you for applying ... please reply ... by 2:00 PM").
 */
export function isNothingToDo(text: string): boolean {
  const t = text || '';
  if (REJECTION.test(t)) return true;
  if (ACKNOWLEDGEMENT.test(t) && !ASKS_FOR_ACTION.test(t)) return true;
  return false;
}

const DEADLINE_PATTERNS: RegExp[] = [
  /\b(?:by|before|till|until)\s+(\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*,?(?:\s*\d{4})?(?:\s*(?:till|by|at)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?:\s*[A-Z]{3})?)?)/i,
  /\b(?:by|before|till|until|no later than)\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?:\s*(?:IST|CST|EST|PST|GMT|UTC|CET))?(?:\s*\([^)]{0,20}\))?(?:\s*(?:today|tomorrow|on\s+[A-Za-z]+,?\s*\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+(?:,?\s*\d{4})?|,?\s*[A-Za-z]+,?\s*\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+(?:,?\s*\d{4})?))?)/i,
  /\b(?:by|before|till|until)\s+((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?)/i,
  /\b(within\s+\d+\s+(?:hours|days))\b/i,
  /\b(?:by|before)\s+(today|tomorrow|end of (?:the )?day|eod)\b/i,
];

/** The deadline as written in the email ("2:00 PM IST (India time) today", "31st December, 2026 till 11:59 p.m. CST"). */
export function findDeadline(text: string): string | undefined {
  const t = (text || '').replace(/\s+/g, ' ');
  for (const re of DEADLINE_PATTERNS) {
    const m = re.exec(t);
    if (m) return m[1].trim().replace(/[.,;]+$/, '');
  }
  return undefined;
}

const JOB_ALERT_SENDERS = /^(jobalerts-noreply@linkedin\.com|noreply@glassdoor\.com|jobs@mail\.xing\.com|notify@cutshort\.io)$|@(jobfeed\.)?hirist\.(com|tech)$|@naukri\.com$|@indeed\.com$|@wellfound\.com$|@internshala\.com$|@mail\.internshala\.com$/i;
const JOB_ALERT_SUBJECT = /\bjobs? (recommended|matching|that match|curated)|\bnew job ads?\b|\bis hiring\b|\bare hiring\b|\bjobs? in .+ for you\b|\bwould be a great fit\b|\b\d+\+? (top )?(tech |it\/tech )?jobs\b/i;
const APPLICATION_UPDATE = /your application (was sent|was viewed|to )|application (successful|confirmed|received)|thank you for (your )?appl|thanks for applying|we received your application|received your application|eingang ihrer bewerbung|welcome to .+ (we have )?created your .+ account|don.t forget to complete your application/i;
const PERSONAL_SENDERS = /@(jio\.com|axis\.bank\.in|axisbank\.com|hdfcbank\.(com|net)|icicibank\.com|sbi\.co\.in|paytm\.com|phonepe\.com|render\.com|github\.com|vercel\.com|aws\.amazon\.com|amazonaws\.com|google\.com|accounts\.google\.com)$/i;
const PERSONAL_ACTION = /\b(barred|suspended|overdue|due (date|on|today)|payment (failed|due|pending)|non-payment|server failure|failed deploy|deploy failed|security alert|unusual sign-in|password (reset|changed))\b/i;
const NOISE_SENDERS = /newsletter|^news@|^updates?@|^info@connect\.|^campaign@|^hello@students\.|promo|marketing|^offers?@|^deals?@|@mail\.vistaprint|@(myntra|tatacliq|fashionnotification\.tatacliq|houzz|e\.houzz|shiprocket|udemy|students\.udemy|indiehackers|livemint|connect\.livemint|techgig|tcsion|simplilearnmailer|angelbroking|aura-displays|mail\.roadmap\.sh)\./i;
const OTP = /\b(verification|authentication|one[- ]time|otp|sign-?in) code\b|\bcode for authentication\b|\byour code is\b/i;
const LINKEDIN_SOCIAL = /^(messages-noreply|notifications-noreply|invitations@|messaging-digest-noreply)@linkedin\.com$|^invitations@linkedin\.com$/i;

/** Sort one email into a group, with the owner's task if it asks for one. Rules only; the model may add a task line. */
export function classifyInboxMail(m: InboxMail): DigestEntry {
  const from = (m.fromAddress || '').toLowerCase();
  const who = (m.fromName || from).replace(/\s+via LinkedIn$/i, '').trim();
  const subject = (m.subject || '').replace(/\s+/g, ' ').trim();
  const body = (m.text || '').replace(/\s+/g, ' ').slice(0, 3000);
  const all = `${subject}\n${body}`;
  const base = { who, subject, at: m.date, seen: m.seen };

  if (OTP.test(all) && body.length < 1500) return { ...base, group: 'noise' };
  if (PERSONAL_SENDERS.test(from) || /^notifications_jiofiber@/.test(from)) {
    if (PERSONAL_ACTION.test(all)) return { ...base, group: 'personal', task: personalTask(subject, body), deadline: findDeadline(body) };
    return { ...base, group: 'noise' };
  }
  if (JOB_ALERT_SENDERS.test(from) || (JOB_ALERT_SUBJECT.test(subject) && !ASKS_FOR_ACTION.test(body))) {
    if (!APPLICATION_UPDATE.test(subject)) return { ...base, group: 'job_alert' };
  }
  // LinkedIn messages and InMail notifications: a person wrote; the briefing reads the LinkedIn inbox itself.
  if (/^messaging-digest-noreply@linkedin\.com$/.test(from) || /^inmail-hit-reply@linkedin\.com$/.test(from)) {
    if (isNothingToDo(all)) return { ...base, group: 'application_update' };
    return { ...base, group: 'task', task: 'Read the LinkedIn message and reply', deadline: findDeadline(body) };
  }
  if (LINKEDIN_SOCIAL.test(from)) return { ...base, group: 'noise' };
  if (REJECTION.test(all)) return { ...base, group: 'application_update' };
  // 2026-12-31 first live report: LinkedIn's "don't forget to complete your application" and an ATS (applicant
  // tracking system) no-reply "thank you for applying" were listed as tasks. LinkedIn job mails are updates; a
  // no-reply acknowledgement cannot be answered and asks nothing.
  if (/^jobs-noreply@linkedin\.com$/.test(from)) return { ...base, group: 'application_update' };
  if (/no-?reply|do-?not-?reply|notifications?@/.test(from) && ACKNOWLEDGEMENT.test(all) && !/\b(choose your task|complete (the|this|your) (ai )?(assessment|interview|test|task))\b/i.test(all)) {
    return { ...base, group: 'application_update' };
  }
  if (ASKS_FOR_ACTION.test(all) && !NOISE_SENDERS.test(from)) {
    return { ...base, group: 'task', task: taskFor(all), deadline: findDeadline(all) };
  }
  if (APPLICATION_UPDATE.test(all) || /^jobs-noreply@linkedin\.com$/.test(from)) return { ...base, group: 'application_update' };
  if (NOISE_SENDERS.test(from) || /unsubscribe/i.test(body.slice(-600))) return { ...base, group: 'noise' };
  // A person wrote and it is not clearly an advert: worth a look.
  return { ...base, group: 'task', task: 'Read it and decide whether to reply' };
}

function personalTask(subject: string, body: string): string {
  const all = `${subject} ${body}`;
  if (/barred|non-payment|overdue|payment (due|pending|failed)/i.test(all)) {
    const amt = /\b(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i.exec(all);
    return `Pay the bill${amt ? ` (Rs ${amt[1]})` : ''}; service is barred or due`;
  }
  if (/server failure|deploy failed|failed deploy/i.test(all)) return 'Check the server that failed';
  if (/security alert|unusual sign-in|password/i.test(all)) return 'Check the account security alert';
  return 'Read it';
}

/** A short task line from the wording of the email (the model may replace it with a better one). */
export function taskFor(text: string): string {
  const t = text.replace(/\s+/g, ' ');
  const n = /answers? (?:to )?(?:all )?(\d+) questions/i.exec(t);
  if (n) return `Reply with answers to the ${n[1]} screening questions`;
  if (/\bai (assessment|interview)\b|complete (the|this|your) (ai )?(assessment|interview|test)/i.test(t)) return 'Complete the assessment / AI interview';
  if (/\b(choose|pick) your task\b/i.test(t)) return 'Sign in and choose the take-home task';
  if (/complete (the|this|your) application|application is almost complete|finali[sz]e your submission/i.test(t)) return 'Finish the application on their site';
  if (/\b(schedule|book) (a|your) (call|slot|time|interview)|interview (is )?scheduled/i.test(t)) return 'Book or confirm the interview time';
  if (/\breply\b|\brespond\b|\brevert\b/i.test(t)) return 'Reply to the email';
  return 'Read it and do what it asks';
}

// /** Rough deadline order: "today"/times first, then dated, then "within N days", then none. */
// function deadlineRank(d?: string): number {
//   if (!d) return 9;
//   if (/\btoday\b|\btonight\b/i.test(d)) return 0;
//   if (/today|\d\s*(a\.?m|p\.?m)/i.test(d) && !/\d{1,2}(st|nd|rd|th)?\s+[a-z]{3}/i.test(d)) return 1;
//   if (/\d{1,2}(st|nd|rd|th)?\s+[a-z]{3}|[a-z]{3}[a-z]*\s+\d{1,2}/i.test(d)) return 2;
//   if (/tomorrow/i.test(d)) return 3;
//   return 4;
// }

/** The deadline as a time (time zones ignored), for ordering. Unknown: Infinity; "within N days": from now. */
export function deadlineTime(d: string | undefined, now = new Date()): number {
  if (!d) return Infinity;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  let day: Date | null = null;
  const a = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:,?\s*(\d{4}))?/i.exec(d);
  const b = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i.exec(d);
  if (a) day = new Date(Number(a[3]) || now.getFullYear(), MONTHS.indexOf(a[2].toLowerCase()), Number(a[1]));
  else if (b) day = new Date(Number(b[3]) || now.getFullYear(), MONTHS.indexOf(b[1].toLowerCase()), Number(b[2]));
  else if (/\btoday\b|\btonight\b|\beod\b|end of (the )?day/i.test(d)) day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  else if (/\btomorrow\b/i.test(d)) day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const w = /within\s+(\d+)\s+(hours|days)/i.exec(d);
  if (!day && w) return now.getTime() + Number(w[1]) * (w[2].toLowerCase() === 'hours' ? 3600000 : 86400000);
  if (!day) day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const t = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m|p\.?m)/i.exec(d);
  if (t) {
    let h = Number(t[1]) % 12;
    if (/^p/i.test(t[3])) h += 12;
    day.setHours(h, Number(t[2] || 0), 0, 0);
  } else day.setHours(23, 59, 0, 0);
  return day.getTime();
}

/** Key for dismissing a task ("CoinsLive: no thanks"): sender + subject. */
export function taskKey(e: { who: string; subject: string }): string {
  return `${e.who}|${e.subject}`.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * entries: every email read (the window may be longer than `hours`). Counts cover the last `hours`; tasks also come
 * from older mail whose deadline has not passed (Rampwork 2026-12-31: sent 29 Dec, due 31 Dec). Dismissed tasks and
 * tasks whose deadline is over are left out.
 */
export function buildDigest(entries: DigestEntry[], hours: number, now = new Date(), dismissed: string[] = []): InboxDigest {
  const counts: Record<DigestGroup, number> = { task: 0, personal: 0, application_update: 0, job_alert: 0, noise: 0 };
  const cutoff = now.getTime() - hours * 3600000;
  const recent = entries.filter((e) => new Date(e.at).getTime() >= cutoff);
  for (const e of recent) counts[e.group]++;
  const gone = new Set(dismissed.map((d) => d.toLowerCase()));
  const open = entries.filter((e) => {
    if (!(e.group === 'task' || e.group === 'personal') || e.replied || gone.has(taskKey(e))) return false;
    const dl = deadlineTime(e.deadline, new Date(e.at));
    if (new Date(e.at).getTime() >= cutoff) return dl === Infinity || dl >= now.getTime() - 3600000;
    return dl !== Infinity && dl >= now.getTime() - 3600000; // older mail: only with a deadline still ahead
  });
  const tasks = [
    // ...open.filter((e) => e.group === 'task').sort((a, b) => deadlineRank(a.deadline) - deadlineRank(b.deadline) || b.at.localeCompare(a.at)),
    ...open.filter((e) => e.group === 'task').sort((a, b) => deadlineTime(a.deadline, now) - deadlineTime(b.deadline, now) || b.at.localeCompare(a.at)),
    ...open.filter((e) => e.group === 'personal'),
  ];
  const digest: InboxDigest = {
    at: now.toISOString(),
    hours,
    total: recent.length,
    unread: recent.filter((e) => !e.seen).length,
    counts,
    tasks,
    entries,
    spoken: '',
  };
  digest.spoken = spokenDigest(digest);
  return digest;
}

/** Spoken summary: counts, then each task with its deadline (at most 6). */
export function spokenDigest(d: InboxDigest): string {
  const c = d.counts;
  const parts = [
    `Inbox report for the last ${d.hours} hours: ${d.total} emails, ${d.unread} unread. ${c.application_update} application updates, ${c.job_alert} job alerts, ${c.noise} newsletters and adverts.`,
  ];
  if (!d.tasks.length) parts.push('No email needs you today.');
  else {
    parts.push(`${d.tasks.length} ${d.tasks.length === 1 ? 'task' : 'tasks'} for you today.`);
    // d.tasks.slice(0, 6).forEach((t, i) => parts.push(`${i + 1}. ${t.who}: ${t.task || 'read it'}${t.deadline ? `, by ${t.deadline}` : ''}.`));
    d.tasks.slice(0, 6).forEach((t, i) => parts.push(`${i + 1}. ${t.who}: ${t.task || 'read it'}${t.deadline ? `, ${/^within\b/i.test(t.deadline) ? t.deadline : `by ${t.deadline}`}` : ''}.`));
    if (d.tasks.length > 6) parts.push(`And ${d.tasks.length - 6} more on the board.`);
  }
  return parts.join(' ');
}
