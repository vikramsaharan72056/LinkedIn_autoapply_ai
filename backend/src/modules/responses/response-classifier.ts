/**
 * Reads one email and decides whether it is an employer's response to an application, and what kind.
 * Pure functions (no IMAP, no database) so the rules are tested against real mail wording.
 *
 * LinkedIn's own emails carry their type in every tracking link ("email_jobs_application_rejected_01",
 * "email_jobs_job_application_viewed_01", "email_hire_inmail_reply_to_member_01"), so those are read exactly.
 * Employer and ATS emails are read by wording; rejections are checked before acknowledgements because most
 * rejections also say "thank you for applying".
 */

export type ResponseKind =
  /** LinkedIn "your application was sent to X": proves the submission. */
  | 'sent'
  /** "We received your application" from the employer or its ATS. */
  | 'acknowledged'
  | 'viewed'
  | 'rejected'
  /** Coding test, video assessment, take-home task. Needs the owner. */
  | 'assessment'
  /** The platform confirms the owner submitted a test: closes the assessment to-do on that conversation. */
  | 'assessment_done'
  | 'interview'
  | 'offer'
  /** A recruiter wrote back (LinkedIn InMail reply or a personal email). Needs the owner. */
  | 'recruiter_reply'
  /** An employer's LinkedIn "update on your application" whose type could not be read. */
  | 'update';

/** Kinds that need the owner to do something (take a test, reply, pick a slot). */
export const NEEDS_OWNER: ResponseKind[] = ['assessment', 'interview', 'offer', 'recruiter_reply', 'update'];

export interface MailIn {
  fromAddress: string;
  fromName: string;
  subject: string;
  /** Plain-text body (or text taken from the HTML). */
  text: string;
  /** Raw HTML, used only for LinkedIn's email-type markers. */
  html?: string;
  /** Sent to a list (List-Unsubscribe or Precedence: bulk/list): newsletters, not a recruiter writing to you. */
  bulk?: boolean;
}

export interface Classified {
  kind: ResponseKind;
  /** Company named by the email itself (LinkedIn subjects name it exactly). */
  company?: string;
  /** Job title named by the email, when it names one. */
  title?: string;
  /** LinkedIn job id from the email's "View job" link (LinkedIn's own emails). */
  jobId?: string;
  /** First link that leads to the next step (assessment, scheduling page, LinkedIn thread). */
  actionUrl?: string;
  /** Short reason shown on the board. */
  why: string;
  /** Plain-language summary of the email body (first useful lines). */
  snippet: string;
}

/** Senders that mail about jobs in bulk and never answer one of our applications. */
const BULK_SENDERS = [
  /@(e\.|em\.|news\.|mail\.)?linkedin\.com$/,
  /^(info|alerts?|newsletter|jobs?alerts?|noreply|no-reply)@(\w+\.)?(hirist\.(tech|com)|naukri\.com|shine\.com|internshala\.com|glassdoor\.\w+|techgig\.com|instahyre\.com|foundit\.in|indeed\.com|apna\.co|cutshort\.io|wellfound\.com|monsterindia\.com|timesjobs\.com|iimjobs\.com|bayt\.com|impacteersjobs\.com)$/,
  /@(\w+\.)*(internshala\.com|naukri\.com|shine\.com|cutshort\.io|ambitionbox\.com|arbeitnow\.com|indiehackers\.com|glassdoor\.\w+|techgig\.com|mercor\.com|joinhandshake\.com|github\.com|substack\.com|udemy\.com|emeritus\.org|simplilearnmailer\.com|google\.com|openai\.com|render\.com|codepen\.io)$/,
];

export const isBulkSender = (address: string): boolean => {
  const a = (address || '').toLowerCase().trim();
  // LinkedIn's job and InMail notifications are read separately (see linkedin()).
  if (/^(jobs-noreply|hit-reply)@linkedin\.com$/.test(a)) return false;
  return BULK_SENDERS.some((r) => r.test(a));
};

const OFFER = /\b(pleased|delighted|happy|excited) to (extend|offer) you\b|\boffer letter (is )?attached\b|\bformal offer of employment\b|\bwe would like to offer you (the|a) (position|role|job)\b/i;
const REJECT = new RegExp(
  [
    String.raw`\b(decided|chosen|chose|elected|opted) (not )?to (move|proceed|go|continue) (forward )?with (other|another|a different|candidates)`,
    String.raw`\bmove forward with (other |another )?candidates\b`,
    String.raw`\bnot (be )?(moving|proceeding|progressing|going) (forward |ahead )?with your (application|candidacy|profile)`,
    String.raw`\bwill not be (moving|proceeding|progressing|taking your application)`,
    String.raw`\b(unable|not able) to (move|proceed|take) (forward|your application)`,
    String.raw`\bposition (has|have) (now )?been filled\b`,
    String.raw`\bno longer (considering|under consideration|being considered)\b`,
    String.raw`\b(you|your application|your profile) (were|was|has|have) not (been )?(selected|shortlisted|successful)`,
    String.raw`\bregret to inform\b`,
    String.raw`\b(a )?closer (match|fit) for\b`,
    String.raw`\bmore closely (match|matches|align|aligns)\b`,
    String.raw`\bdecided to pursue other\b`,
    String.raw`\bnot (the right|a) (fit|match) (for|at) this time\b`,
    String.raw`\bdecided not to (move|proceed|go|progress|continue)\b`,
    String.raw`\b(application|candidacy) (was|has been|is) unsuccessful\b`,
    String.raw`\b(did|does) not meet the (required |minimum )?(criteria|requirements)\b`,
  ].join('|'),
  'i',
);
/** "Unfortunately" alone also opens "unfortunately we need to move your interview", so it counts only when no test or interview is mentioned. */
const REJECT_WEAK = /\bunfortunately,? (we|you|your|after|at this time|on this occasion|this time)\b/i;
const INTERVIEW = new RegExp(
  [
    String.raw`\b(schedule|book|arrange|set up|setup|confirm) (an?|your|the|a quick) (interview|call|chat|conversation|meeting)\b`,
    String.raw`\binterview (invitation|invite|scheduled|confirmation|slot|round)\b`,
    String.raw`\binvit(e|ed|ing|ation) (you )?(to|for) (an? |the |your )?(interview|discussion|conversation|call)\b`,
    String.raw`\b(calendly\.com|cal\.com/|meet\.google\.com|zoom\.us/j)`,
    String.raw`\bwould (like|love) to (speak|talk|chat|connect) with you\b`,
    String.raw`\b(next|first|second|technical|hr) round\b`,
    String.raw`\bshortlisted for (the )?(interview|next)`,
    String.raw`\byour interview with\b`,
    String.raw`\b(initial |phone |hr |quick |brief )?screening (call|interview|conversation)\b`,
    String.raw`\bwhich (of the following )?(time ?slots?|times?) (works?|suits?)\b`,
    String.raw`\b(share|send|let me know) your availability\b`,
  ].join('|'),
  'i',
);
const ASSESSMENT = new RegExp(
  [
    String.raw`\b(take|complete|attempt|start) (an?|the|your|this|our) (short |online |technical |coding |video[- ]based |skills? )*(assessment|test|challenge|assignment|evaluation)\b`,
    String.raw`\binvites? you to take an assessment\b`,
    String.raw`\binvitation to your assessment\b`,
    String.raw`\btake[- ]home (assignment|task|test|challenge)\b`,
    String.raw`(coderbyte\.com|hackerrank\.com|codility\.com|testgorilla\.com|hackerearth\.com|codesignal\.com|imocha\.io|mettl\.com|ropes\.ai|glider\.ai|xobin\.com)`,
  ].join('|'),
  'i',
);
/** An employer email has to be about a job application before its wording counts (banks also "regret to inform"). */
const JOB_CONTEXT = /\b(your application|applying|applied|candidacy|candidate|position|role|opening|opportunity|resume|cv|interview|hiring|recruit\w*|job)\b/i;
/** Stronger job words for a plain "Re:" thread from a person: client and work threads also say "role". */
const RECRUITER_CONTEXT = /\b(position|opening|candidate|candidacy|resume|cv|ctc|notice period|job description|hiring|recruit\w*|interview|your application|application for|salary)\b/i;
const ASSESSMENT_DONE =
  /\b(assessment|test|challenge) (submitted|completed) for\b|\b(successfully )?(submitted|completed) your (answers|responses|assessment|test|challenge)\b|\bthank(s| you) for (completing|taking|submitting) (the|your) (online |coding |technical |video )?(assessment|test|challenge)\b/i;
/** A subject about a job or an application. */
const SUBJECT_JOB = /\b(opportunit(y|ies)|opening|position|role|job|hiring|engineer|developer|application|applied|candidate|candidacy|interview|resume|cv|requirement|vacancy|profile)\b/i;
/** A body that addresses you as a candidate. */
const CANDIDATE_TALK =
  /\b(your (resume|cv|profile|application|candidacy|interest in)|job description|notice period|(current|expected) ctc|candidacy|we are hiring|hiring for|(one of )?our clients?|(this|the) (position|opening|vacancy|role) (for|at)|application for)\b/i;
/** Sender addresses that are machines, not people. */
const AUTOMATED_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|notifications?|notify|alerts?|info|jobs?|careers?|recruiting|recruitment|talent|hr|team|hello|support|mailer|news|updates?|hiring|apply|applications?|system|admin|bounce)([+._-]|$)/;
export const isPersonalSender = (address: string): boolean => !AUTOMATED_LOCAL.test((address || '').toLowerCase().split('@')[0] || '');

const ACK = /\b(we('ve| have)? received your application|thank(s| you) for (applying|your application|submitting your application|your interest in)|application (has been |was )?(received|submitted successfully)|successfully (applied|submitted))\b/i;

const LINKEDIN_TYPE = /email_(jobs_application_rejected|jobs_job_application_viewed|hire_inmail_reply_to_member|jobs_application_submitted|jobs_applicant_status_update)\w*/i;

const clean = (s: string) => (s || '').replace(/\s+/g, ' ').trim();

/** The first lines of the body that say something (no links, footers, or LinkedIn boilerplate). */
export function snippetOf(text: string, max = 280): string {
  const lines = (text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2 && !/^(\[?https?:|-{4,}|this email was intended|learn why we included|you are receiving|unsubscribe|©|\[image)/i.test(l));
  let out = '';
  for (const l of lines) {
    if (out.length >= max) break;
    out += (out ? ' ' : '') + l.replace(/\[?https?:\/\/\S+\]?/g, '').trim();
  }
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

const URL_RE = /https?:\/\/[^\s"'<>\])]+/g;

/** First link that leads to the next step, skipping trackers' images, unsubscribe and help links. */
export function actionUrlOf(mail: MailIn, kind: ResponseKind): string | undefined {
  const urls: string[] = [...(mail.text.match(URL_RE) || []), ...((mail.html || '').match(URL_RE) || [])];
  const useful = urls.filter((u) => !/unsubscribe|emailunsub|\/help\/|mypreferences|\.(png|jpe?g|gif)(\?|$)|\/wf\/open|privacy|policy|schemas\.microsoft\.com|w3\.org|schemas\.openxmlformats/i.test(u));
  const prefer =
    kind === 'recruiter_reply'
      ? /linkedin\.com\/messaging\/thread/i
      : /interview|assessment|test|challenge|calendly|cal\.com|meet\.google|zoom\.us|schedule|ropes\.ai|coderbyte|hackerrank|codility|\/apply|application|form/i;
  // An update that asks the owner to finish something links to the place to do it (Scoutit's /apply/ form).
  return useful.find((u) => prefer.test(u)) || (kind === 'assessment' || kind === 'interview' || kind === 'update' ? useful[0] : undefined);
}

/** LinkedIn job notifications: the subject names the company; the type marker in the links names the event. */
function linkedin(mail: MailIn): Classified | null {
  const subject = clean(mail.subject);
  const marker = ((mail.html || '') + mail.text).match(LINKEDIN_TYPE)?.[1]?.toLowerCase() || '';
  const snippet = snippetOf(mail.text);
  const jobId = mail.text.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d{6,})/i)?.[1];
  let m = subject.match(/your application was sent to (.+)$/i);
  if (m) {
    // Body: "Your application was sent to X" / <title> / <company> / <location> / View job: ...
    const lines = mail.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const i = lines.findIndex((l) => /^your application was sent to/i.test(l));
    const title = i >= 0 && lines[i + 1] && !/^view job/i.test(lines[i + 1]) ? lines[i + 1] : undefined;
    return { kind: 'sent', company: m[1].trim(), title, jobId, why: 'LinkedIn confirmed the application was sent', snippet };
  }
  m = subject.match(/^your application was viewed by (.+)$/i);
  if (m) return { kind: 'viewed', company: m[1].trim(), jobId, why: 'LinkedIn: the employer viewed the application', snippet };
  m = subject.match(/^your application to (.+) at (.+)$/i);
  if (m) {
    const at = subject.slice('your application to '.length).split(/ at /i);
    const company = at.pop()!.trim();
    const title = at.join(' at ').trim();
    if (marker.includes('rejected') || REJECT.test(mail.text) || REJECT_WEAK.test(mail.text)) return { kind: 'rejected', company, title, jobId, why: 'LinkedIn: the employer is not moving forward', snippet };
    return { kind: 'update', company, title, jobId, why: 'LinkedIn: the employer updated the application', snippet };
  }
  m = subject.match(/^message replied: (.+)$/i);
  if (m || marker.includes('hire_inmail_reply')) {
    return { kind: 'recruiter_reply', title: m ? m[1].trim() : undefined, why: `${clean(mail.fromName) || 'A recruiter'} replied on LinkedIn`, snippet, actionUrl: actionUrlOf(mail, 'recruiter_reply') };
  }
  return null;
}

/** Classify one email, or return null when it is not a response to an application. */
export function classifyMail(mail: MailIn): Classified | null {
  const from = (mail.fromAddress || '').toLowerCase();
  if (/@linkedin\.com$/.test(from)) return /^(jobs-noreply|hit-reply)@/.test(from) ? linkedin(mail) : null;
  if (isBulkSender(from)) return null;
  const subject = clean(mail.subject);
  // Mail we sent and its auto-replies are not responses.
  if (/^(out of office|automatic reply|auto(matic)?[- ]?reply|undeliverable|delivery status notification)/i.test(subject)) return null;
  const body = clean(mail.text).slice(0, 4000);
  const all = `${subject}\n${body}`;
  const snippet = snippetOf(mail.text);
  const name = clean(mail.fromName) || from;
  // "You have successfully submitted your answers for the X assessment": no job words, but it closes the test to-do.
  if (ASSESSMENT_DONE.test(all)) {
    const company = subject.match(/^assessment (?:submitted|completed) for (.+)$/i)?.[1]?.trim() || body.match(/submitted your (?:answers|responses) for (?:the )?(.+?) assessment\b/i)?.[1]?.trim();
    return { kind: 'assessment_done', company, why: `${name}: you submitted the assessment`, snippet };
  }
  if (!JOB_CONTEXT.test(all)) return null;
  if (OFFER.test(all)) return { kind: 'offer', why: `${name}: offer`, snippet, actionUrl: actionUrlOf(mail, 'offer') };
  if (REJECT.test(all) || (REJECT_WEAK.test(all) && !ASSESSMENT.test(all) && !INTERVIEW.test(all))) return { kind: 'rejected', why: `${name}: not moving forward`, snippet };
  if (ASSESSMENT.test(all)) return { kind: 'assessment', why: `${name}: assessment invitation`, snippet, actionUrl: actionUrlOf(mail, 'assessment') };
  if (INTERVIEW.test(all)) return { kind: 'interview', why: `${name}: interview or call`, snippet, actionUrl: actionUrlOf(mail, 'interview') };
  // "We received your application. However, a few additional details are required ... submit by 11th November"
  // (Scoutit for IBM, 2026-11-10): an acknowledgement that needs the owner, so it is an update, not a receipt.
  if (/additional (details|information) (are |is )?(required|needed)|complete your application|submit (your )?(complete |remaining )?details|(details|form) (are |is )?pending/i.test(all)) {
    return { kind: 'update', why: `${name}: asks you to complete the application`, snippet, actionUrl: actionUrlOf(mail, 'update') };
  }
  if (ACK.test(subject)) return { kind: 'acknowledged', why: `${name}: application received`, snippet };
  // A person (not a no-reply address, not a mailing list) writing about a role is a recruiter, even when the mail also thanks you for your interest.
  // Client, vendor and support threads also mention a "position" or a "salary" in passing: the subject has to be
  // about a job, or the body has to talk to you as a candidate.
  const aboutJob = SUBJECT_JOB.test(subject) || CANDIDATE_TALK.test(body);
  const person = !mail.bulk && isPersonalSender(from);
  if (person && aboutJob && RECRUITER_CONTEXT.test(all)) return { kind: 'recruiter_reply', why: `${name} wrote to you`, snippet };
  if (ACK.test(all)) return { kind: 'acknowledged', why: `${name}: application received`, snippet };
  if (!mail.bulk && /^re:/i.test(subject) && aboutJob && RECRUITER_CONTEXT.test(all)) return { kind: 'recruiter_reply', why: `${name} replied`, snippet };
  return null;
}

// ------------------------------------------------------------------ matching

export interface AppRef {
  id: string;
  company: string;
  title: string;
  appliedAt: Date | null;
  linkedinJobId?: string | null;
  /** False for applications the system skipped or failed: used only when no sent application fits. */
  sent: boolean;
}

const LEGAL = /\b(private|pvt|ltd|limited|inc|llc|llp|plc|corp|corporation|co|gmbh|pte|technologies|technology|tech|solutions|labs?|software|services|systems|group|india|global|consulting|infotech|the|ai)\b/g;

/** Company name reduced to its distinctive letters: "Particle41 LLC" -> "particle41", "Smart Working" -> "smartworking". */
export function companyKey(name: string): string {
  const base = (name || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[.,&'’]/g, ' ');
  const stripped = base.replace(LEGAL, ' ').replace(/[^a-z0-9]+/g, '');
  // Names made only of generic words ("AI Labs") keep their full letters.
  return stripped.length >= 3 ? stripped : base.replace(/[^a-z0-9]+/g, '');
}

const compact = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/** The company's name as words ("Steps AI", not "steps"), for finding it inside running text. */
function namePhrase(name: string): RegExp | null {
  const words = (name || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(private|pvt|ltd|limited|inc|llc|llp|plc|corp|gmbh|pte)\b\.?/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.length || words.join('').length < 4) return null;
  return new RegExp(`\\b${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]{1,3}')}\\b`, 'i');
}
const words = (s: string) => new Set((s || '').toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length > 2));
function titleOverlap(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** Labels of the sender's domain that can name the employer: "recruiting@careers.smartworking.io" -> ["smartworking"]. */
function domainLabels(address: string): string[] {
  const host = (address.split('@')[1] || '').toLowerCase();
  return host
    .split('.')
    .slice(0, -1)
    .filter((l) => l.length >= 3 && !/^(mail|email|e|em|careers?|jobs?|recruit(ing|ment)?|hr|talent|notifications?|no-?reply|candidates|msg|us\d*|eu\d*|app|apply|ats|www|com|co)$/.test(l));
}

/**
 * Which application an email answers. A company named by the email (LinkedIn subjects) must match exactly;
 * otherwise the company is looked for in the sender's name and domain, the subject, then the start of the body.
 * Among several applications to the same company the job title decides, then the latest one sent before the email.
 */
export function matchApplication(c: Classified, mail: MailIn, apps: AppRef[], receivedAt: Date): { app: AppRef; how: string } | null {
  const before = apps.filter((a) => !a.appliedAt || a.appliedAt.getTime() <= receivedAt.getTime() + 86400000);
  if (c.jobId) {
    const byJob = apps.filter((a) => a.linkedinJobId === c.jobId).sort((x, y) => Number(y.sent) - Number(x.sent));
    if (byJob.length) return { app: byJob[0], how: `LinkedIn job ${c.jobId}` };
  }
  let hits: { app: AppRef; how: string; strength: number }[] = [];
  if (c.company) {
    const k = companyKey(c.company);
    hits = before
      .filter((a) => {
        const ak = companyKey(a.company);
        return ak && (ak === k || (Math.min(ak.length, k.length) >= 5 && (ak.startsWith(k) || k.startsWith(ak))));
      })
      .map((app) => ({ app, how: `company named in the email: ${c.company}`, strength: companyKey(app.company).length }));
  } else {
    const head = compact(`${mail.fromName} ${domainLabels(mail.fromAddress).join(' ')} ${mail.subject}`);
    const body = mail.text.slice(0, 1200);
    const nameWords = new Set(`${mail.fromName} ${mail.subject} ${domainLabels(mail.fromAddress).join(' ')}`.toLowerCase().split(/[^a-z0-9]+/));
    for (const app of before) {
      const k = companyKey(app.company);
      if (!k || /^(unknowncompany|confidential|stealth)/.test(k)) continue;
      // Short names ("Sia") only count as a whole word of the sender or subject; longer ones may sit in the body.
      if (k.length < 5) {
        if (nameWords.has(k)) hits.push({ app, how: `company in the sender or subject: ${app.company}`, strength: k.length });
      } else if (head.includes(k)) hits.push({ app, how: `company in the sender or subject: ${app.company}`, strength: k.length + 10 });
      else if (namePhrase(app.company)?.test(body)) hits.push({ app, how: `company in the email text: ${app.company}`, strength: k.length });
    }
  }
  if (!hits.length) return null;
  // Sent applications first: a skipped duplicate of the same job is only a fallback.
  if (hits.some((h) => h.app.sent)) hits = hits.filter((h) => h.app.sent);
  const best = Math.max(...hits.map((h) => h.strength));
  hits = hits.filter((h) => h.strength === best);
  const titleText = c.title || `${mail.subject} ${mail.text.slice(0, 600)}`;
  hits.sort((x, y) => titleOverlap(y.app.title, titleText) - titleOverlap(x.app.title, titleText) || (y.app.appliedAt?.getTime() || 0) - (x.app.appliedAt?.getTime() || 0));
  // Two different companies equally likely: do not guess.
  if (hits.length > 1 && companyKey(hits[0].app.company) !== companyKey(hits[1].app.company)) return null;
  return { app: hits[0].app, how: hits[0].how };
}
