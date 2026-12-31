import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Locator, Page } from 'playwright';
import { Job, JobPlatform } from '../../database/entities/job.entity';
import { createHash } from 'crypto';
import { firstNameFromEmail, openingSentence, sharedSkills, tidyTitle } from '../screenshot-apply/feed-email';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { In } from 'typeorm';
import { BrowserService } from '../browser/browser.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { SettingsService } from '../settings/settings.service';
import { humanize } from '../posts/humanize';
import { loadWorkHistory } from '../answers/work-history';
import { fixNotice, nameMatches, noticeSentence } from './message-facts';
import * as nodemailer from 'nodemailer';

/**
 * 'replied' = the contact answered on LinkedIn and asked for something (usually an email); 'emailed' = the owner
 * sent that email from the board.
 */
export type OutreachStatus = 'no_contact' | 'draft' | 'sending' | 'sent' | 'failed' | 'skipped' | 'replied' | 'emailed';

/** What the contact wrote back on LinkedIn (pasted by the owner or read by a scan). */
export interface OutreachReply {
  text: string;
  at: string;
  source: 'manual' | 'scan';
  /** Email address(es) the reply asked to use, if any. */
  emails: string[];
}

/** Email the reply asked for: drafted here, sent only by the owner's Send on the board. */
export interface OutreachEmail {
  to: string;
  subject: string;
  body: string;
  /** Absolute paths; the tailored PDF by default, the master PDF optionally. */
  attachments: string[];
  status: 'draft' | 'sending' | 'sent' | 'failed';
  sentAt?: string;
  error?: string;
}

/**
 * Connection request to the HR contact (separate from the message): 'pending' = invitation sent and
 * not accepted yet, 'accepted' = 1st-degree now, 'withdrawn' = it was pending and the profile offers
 * Connect again (withdrawn, declined or expired), 'failed' = the last Connect attempt did not go through.
 */
export type ConnectionStatus = 'not_sent' | 'pending' | 'accepted' | 'withdrawn' | 'failed' | 'unavailable' | 'following' | 'unknown';

export interface OutreachConnection {
  status: ConnectionStatus;
  /** When the owner's Connect was delivered. */
  requestedAt?: string;
  /** Last time the profile was looked at for this status. */
  checkedAt?: string;
  acceptedAt?: string;
  /** When we followed the contact because LinkedIn offered no Connect (status 'following'). */
  followedAt?: string;
  /** Whether the invitation carried a note (owner rule since 2026-10-24: never). */
  withNote?: boolean;
  error?: string;
  /** Steps of the last Connect attempt, for the board. */
  trace?: string[];
}

export interface OutreachContact {
  name: string;
  headline: string;
  url: string;
  /** Where the contact came from. */
  source: 'hiring-contacts' | 'people-search' | 'manual';
}

export interface OutreachRecord {
  jobId: string;
  linkedinJobId?: string;
  company: string;
  title: string;
  contact: OutreachContact | null;
  candidates: OutreachContact[];
  message: string;
  status: OutreachStatus;
  /** 'message' = LinkedIn message; 'connect_note' = connection request with a note (when no Message button). */
  kind?: 'message' | 'connect_note';
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  error?: string;
  /** Connection request to the contact; only ever sent by the owner's Connect button on the board. */
  connection?: OutreachConnection;
  /** The contact's answer on LinkedIn, when there is one. */
  reply?: OutreachReply;
  /** Follow-up email the reply asked for (drafted from the record; sent by the owner only). */
  email?: OutreachEmail;
  /** Last time the conversation was read for a reply (sessions scan sent messages). */
  replyCheckedAt?: string;
}

/** One message of a LinkedIn conversation as read from the app. */
export interface ThreadMessage {
  sender: string;
  text: string;
  time: string;
}

/** What LinkedIn shows about the owner and a contact. */
type ConnState = 'connected' | 'pending' | 'can_connect' | 'unavailable' | 'unknown';
/** The action control on a person's people-search card. */
type CardAction = 'connect' | 'pending' | 'message' | 'follow' | 'none';

/** deliver(): no Message option, so a plain connection request went out instead; the message stays waiting. */
class ConnectOnlyError extends Error {
  constructor(
    message: string,
    public readonly trace: string[],
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HR_RE = /\b(hr|human resources?|recruit\w*|talent|hiring|people (ops|partner|team)|staffing|acquisition)\b/i;

/**
 * One message to the HR / hiring contact per applied job, about 100 words, drafted by Claude in the
 * assessment (hrMessage) or built here from the assessment summary. Contacts come from the
 * "People who are hiring" scan (poster -> job) or a LinkedIn people search by company. NOTHING is
 * sent until the owner presses Send on the board; the backend then drives the LinkedIn app.
 */
@Injectable()
export class OutreachService {
  private readonly logger = new Logger(OutreachService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'outreach.json');
  private records: OutreachRecord[] | null = null;
  private busy = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly browserService: BrowserService,
    private readonly eventsGateway: EventsGateway,
    private readonly settingsService: SettingsService,
  ) {}

  // ------------------------------------------------------------------ storage

  private load(): OutreachRecord[] {
    if (this.records) return this.records;
    try {
      this.records = fs.existsSync(this.storePath) ? (JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as OutreachRecord[]) : [];
    } catch {
      this.records = [];
    }
    return this.records;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.records || [], null, 2));
    this.eventsGateway.server?.emit('outreach:update', {});
  }

  list(): OutreachRecord[] {
    return [...this.load()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /**
   * Records for a person, by name: "Bibi Hajeera" finds "Bibi H." (LinkedIn shows many surnames as an initial),
   * also matching the company, job title and profile URL.
   */
  find(q: string): OutreachRecord[] {
    return this.list().filter((r) => {
      const names = [r.contact, ...((r as any).candidates || [])].filter(Boolean) as OutreachContact[];
      return names.some((c) => nameMatches(q, c.name || '', `${c.url || ''} ${r.company} ${r.title}`));
    });
  }

  forJob(jobId: string): OutreachRecord | null {
    return this.load().find((r) => r.jobId === jobId) || null;
  }

  readyCount(): number {
    return this.load().filter((r) => r.status === 'draft' && r.contact).length;
  }

  // ------------------------------------------------------------------ prepare (contact + draft)

  /** Find a contact and draft the message for a job. Safe to call again; never sends. */
  async prepare(jobId: string, opts: { search?: boolean } = {}): Promise<OutreachRecord> {
    const job = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);
    const app = await this.appRepo.findOne({ where: { jobId } });
    const all = this.load();
    let rec = all.find((r) => r.jobId === jobId);
    const now = new Date().toISOString();
    if (!rec) {
      rec = { jobId, linkedinJobId: job.linkedinJobId, company: job.company, title: job.title, contact: null, candidates: [], message: '', status: 'no_contact', createdAt: now, updatedAt: now };
      all.push(rec);
    }
    if (rec.status === 'sent') return rec;

    // 1. contacts: the hiring-contacts scan knows who posted which job
    const candidates: OutreachContact[] = [];
    for (const c of this.contactsFromHiringScan(job.linkedinJobId)) candidates.push(c);
    // 2. people search by company (needs the LinkedIn view) when asked or nothing found
    if ((opts.search || !candidates.length) && job.company && !/unknown company/i.test(job.company)) {
      try {
        for (const c of await this.searchHrAtCompany(job.company)) if (!candidates.some((x) => x.url === c.url)) candidates.push(c);
      } catch (err: any) {
        this.logger.warn(`People search failed for ${job.company}: ${err.message}`);
      }
    }
    rec.candidates = candidates.slice(0, 5);
    if (!rec.contact && candidates.length) rec.contact = candidates[0];

    // 3. message: Claude's hrMessage, else built from the assessment
    if (!rec.message) rec.message = this.draftMessage(job, app);
    rec.status = rec.contact ? (rec.status === 'skipped' ? 'skipped' : 'draft') : 'no_contact';
    rec.updatedAt = now;
    this.save();
    return rec;
  }

  private contactsFromHiringScan(linkedinJobId?: string | null): OutreachContact[] {
    if (!linkedinJobId) return [];
    try {
      const p = path.resolve(process.cwd(), 'data', 'hiring-contacts.json');
      if (!fs.existsSync(p)) return [];
      const h = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, { jobIds: string[]; name?: string; headline?: string }>;
      return Object.entries(h)
        .filter(([, v]) => (v.jobIds || []).includes(linkedinJobId))
        .map(([url, v]) => {
          // Fallback name from the slug: drop trailing ids ("yogananda-kavali-a8a0b0250") and title-case.
          const slug = url.replace(/.*\/in\//, '').replace(/\/$/, '').replace(/-[0-9a-f]{6,}$/i, '').replace(/-\d+$/, '');
          const fromSlug = slug.split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
          return { url, name: v.name || fromSlug, headline: v.headline || 'posted this job (hiring contact)', source: 'hiring-contacts' as const };
        });
    } catch {
      return [];
    }
  }

  /** LinkedIn people search by company name; keep people whose headline reads like HR / talent / recruiting. */
  private async searchHrAtCompany(company: string): Promise<OutreachContact[]> {
    const free = !this.browserService.busy || this.browserService.busy === 'outreach';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('outreach');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      const q = encodeURIComponent(company.replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|llc)\b/gi, '').trim());
      await page.goto(`https://www.linkedin.com/search/results/people/?keywords=${q}&origin=GLOBAL_SEARCH_HEADER`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      for (let i = 0; i < 2; i++) {
        await page.mouse.wheel(0, 1500).catch(() => undefined);
        await sleep(800);
      }
      const people: { name: string; headline: string; url: string }[] = await page
        .evaluate(() => {
          const out: { name: string; headline: string; url: string }[] = [];
          const seen = new Set<string>();
          for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]'))) {
            const m = a.href.match(/https?:\/\/www\.linkedin\.com\/in\/[^/?#]+/);
            if (!m || seen.has(m[0])) continue;
            const card = a.closest('li, [data-chameleon-result-urn], div[role="listitem"], div.entity-result') || a.parentElement?.parentElement;
            const text = (card?.textContent || '').replace(/\s+/g, ' ').trim();
            const name = (a.textContent || '').replace(/\s+/g, ' ').replace(/View .* profile/i, '').trim();
            if (!name || name.length > 60) continue;
            seen.add(m[0]);
            out.push({ name, headline: text.slice(0, 220), url: m[0] + '/' });
          }
          return out;
        })
        .catch(() => []);
      const co = company.toLowerCase().split(/\s+/)[0];
      const clean = (p: { name: string; headline: string }) => {
        // Card text looks like "NAME is open to workNAME • 3rd+Human Resources InternPune, India...Message Current: ..."
        let h = p.headline.split(p.name).join(' ').replace(/is open to work/gi, ' ').replace(/•\s*(1st|2nd|3rd\+?)/g, ' ');
        h = h.replace(/\b(Message|Connect|Follow|View .*? profile)\b.*$/i, '').replace(/\s+/g, ' ').trim();
        return h.slice(0, 160);
      };
      const rank = (h: string) => (/\b(head|director|vp|lead|manager|partner|talent acquisition|recruit\w*|hiring)\b/i.test(h) ? 2 : 0) + (/\b(hr|human resources)\b/i.test(h) ? 1 : 0) - (/\bintern\b/i.test(h) ? 2 : 0);
      return people
        .map((p) => ({ ...p, headline: clean(p) }))
        .filter((p) => HR_RE.test(p.headline) && (!co || p.headline.toLowerCase().includes(co)))
        .sort((a, b) => rank(b.headline) - rank(a.headline))
        .slice(0, 5)
        .map((p) => ({ ...p, source: 'people-search' as const }));
    } finally {
      this.browserService.release('outreach');
    }
  }

  private draftMessage(job: Job, app: Application | null): string {
    const a: any = job.assessment || {};
    let text: string = (a.hrMessage || '').trim();
    if (!text) {
      const history = loadWorkHistory(this.settingsService.getRaw().assessment.masterResumePath);
      const current = history[0];
      const skills: string[] = (a.matchedSkills || []).slice(0, 3);
      const p = this.settingsService.getProfile();
      text = [
        `Hi, I have just applied for the ${job.title} role at ${job.company} and wanted to reach out directly.`,
        skills.length ? `The role lines up with what I do every day: ${skills.join(', ')}.` : '',
        current ? `I am currently ${current.title} at ${current.company}, and before that I spent ${history.length > 1 ? `${history[1].start} to ${history[1].end}` : 'several years'} building production AI and full stack products.` : '',
        noticeSentence(p.noticePeriodDays),
        'Happy to share more or walk through my work whenever convenient. Thanks for your time.',
      ]
        .filter(Boolean)
        .join(' ');
    }
    return humanize(text).text;
  }

  // ------------------------------------------------------------------ board actions

  setContact(jobId: string, contact: OutreachContact | null): OutreachRecord {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    rec.contact = contact;
    rec.status = contact ? 'draft' : 'no_contact';
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  setMessage(jobId: string, message: string): OutreachRecord {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    rec.message = humanize(message.trim()).text;
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  /** Correct a record by hand (e.g. the message went out but detection failed). */
  setStatus(jobId: string, status: OutreachStatus, kind?: 'message' | 'connect_note'): OutreachRecord {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    rec.status = status;
    if (kind) rec.kind = kind;
    if (status === 'sent') {
      rec.sentAt = rec.sentAt || new Date().toISOString();
      rec.error = undefined;
    }
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  skip(jobId: string): OutreachRecord {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    rec.status = 'skipped';
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  // ------------------------------------------------------------------ replies and the email they ask for

  /** How many replies wait for the owner's action (an email drafted and not sent yet). */
  replyActionCount(): number {
    return this.load().filter((r) => r.status === 'replied' && r.email && r.email.status !== 'sent').length;
  }

  /**
   * The contact answered on LinkedIn. Stores the reply; when it names an email address, drafts the
   * email (resume attached) for the owner to review and send from the board. Sends nothing.
   */
  async recordReply(jobId: string, text: string, source: 'manual' | 'scan' = 'manual'): Promise<OutreachRecord> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    const clean = (text || '').trim();
    if (!clean) throw new Error('Reply text is empty');
    const emails = Array.from(new Set((clean.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).map((e) => e.toLowerCase())));
    const sameReply = rec.reply?.text === clean;
    const emailSent = rec.email?.status === 'sent';
    rec.reply = sameReply && rec.reply ? rec.reply : { text: clean, at: new Date().toISOString(), source, emails };
    // A sent email stays sent: the same reply again keeps "emailed"; a new reply after it needs the owner again.
    rec.status = emailSent && sameReply ? 'emailed' : 'replied';
    rec.updatedAt = new Date().toISOString();
    const drafted = emails.length > 0 && !emailSent;
    if (drafted) rec.email = await this.buildEmailDraft(rec, emails[0]);
    this.save();
    this.eventsGateway.server?.emit('hunt:status', {
      stage: 'outreach_reply',
      status: `${rec.contact?.name || rec.company} replied${drafted ? `: asked to email ${emails[0]}. A draft is ready on the board.` : emailSent ? ' (the email for it was already sent).' : '.'}`,
      timestamp: new Date().toLocaleTimeString(),
    });
    this.logger.log(`Reply recorded for ${rec.company} (${source})${drafted ? `; email draft to ${emails[0]}` : emailSent ? '; email already sent, draft kept' : ''}`);
    return rec;
  }

  /**
   * Owner request 2026-12-28: a LinkedIn feed post (shared as a screenshot) asks for resumes by email. Draft the
   * application email with the same builder as an HR reply, keep it on the board (HR messages, "Replies needing your
   * action") and wait: it leaves only with the owner's Send. Never sends, never connects.
   */
  async draftPostEmail(
    input: { to: string; title?: string; company?: string; postText: string; poster?: string },
    tailor?: (jobId: string) => Promise<unknown>,
  ): Promise<OutreachRecord> {
    const to = input.to.trim();
    const title = tidyTitle((input.title || 'Open role').replace(/\s*\|.*$/, '')) || 'Open role';
    const company = (input.company || '').trim() || to.split('@')[1]?.split('.')[0] || 'the company';
    const key = createHash('sha1').update(`${to.toLowerCase()}|${title.toLowerCase()}`).digest('hex').slice(0, 16);
    const url = `feed-post:${key}`;
    let job = await this.jobRepo.findOne({ where: { url } });
    const master = this.masterText();
    if (!job) {
      job = this.jobRepo.create({ url, platform: JobPlatform.OTHER, source: 'feed-post', title, company });
    }
    job.jdText = input.postText;
    // The builder's "relevance" line reads matchedSkills: only skills the post names AND the master lists.
    job.assessment = { ...(job.assessment || {}), matchedSkills: sharedSkills(input.postText, master), summary: 'LinkedIn feed post shared by the owner (email application)', source: 'feed-post' } as any;
    job.ownerShared = true;
    job = await this.jobRepo.save(job);
    // Same as every other job (owner, 2026-12-28): a resume tailored to this post; the master PDF only if that fails.
    if (tailor) {
      try {
        await tailor(job.id);
      } catch (e: any) {
        this.logger.warn(`Feed post ${company}: tailored resume failed, the master PDF is attached instead: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    const all = this.load();
    let rec = all.find((r) => r.jobId === job!.id);
    const now = new Date().toISOString();
    if (!rec) {
      rec = { jobId: job.id, company, title, contact: null, candidates: [], message: '', status: 'replied', createdAt: now, updatedAt: now };
      all.push(rec);
    }
    if (rec.email?.status === 'sent') return rec;
    // Dismissed on the board (or sent by hand from Gmail): never drafted or sent again.
    if (rec.status === 'skipped') return rec;
    rec.reply = { text: `LinkedIn feed post${input.poster ? ` by ${input.poster}` : ''}: send resumes to ${to}.`, at: now, source: 'manual', emails: [to] } as OutreachReply;
    rec.status = 'replied';
    rec.email = await this.buildEmailDraft(rec, to);
    rec.updatedAt = now;
    this.save();
    // Owner rule 2026-12-28: these application emails go out by themselves, no Send click. Never twice to one address.
    const autoSend = this.settingsService.getRaw().outreach?.autoSendPostEmails !== false;
    // Another record to the same address that was sent, or handled by hand (skipped), blocks the automatic send.
    const already = all.some((r) => r !== rec && !!r.email && r.email.to.toLowerCase() === to.toLowerCase() && (r.email.status === 'sent' || r.status === 'skipped'));
    if (autoSend && !already) {
      try {
        return await this.sendEmail(job.id);
      } catch (e: any) {
        this.logger.warn(`Feed post ${company}: automatic send failed, the draft waits on the board: ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_reply', status: `Feed post: an application email to ${to} (${company}) is drafted on the board; it leaves only with your Send.`, timestamp: new Date().toLocaleTimeString() });
    return rec;
  }

  private masterText(): string {
    try {
      const configured = this.settingsService.getRaw().assessment.masterResumePath;
      const file = path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
      return fs.readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  }

  /** The master resume PDF next to the master text (attached when a job has no tailored resume). */
  private masterPdf(): string | null {
    try {
      const configured = this.settingsService.getRaw().assessment.masterResumePath;
      const file = (path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured)).replace(/\.txt$/i, '.pdf');
      return fs.existsSync(file) ? file : null;
    } catch {
      return null;
    }
  }

  /** Edit the drafted email (subject, body, recipient, attachments) before sending. */
  setEmail(jobId: string, patch: Partial<Pick<OutreachEmail, 'to' | 'subject' | 'body' | 'attachments'>>): OutreachRecord {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    if (!rec.email) throw new Error('No email draft for this job (record the reply first)');
    if (rec.email.status === 'sent') throw new Error('This email was already sent');
    if (patch.to !== undefined) rec.email.to = patch.to.trim();
    if (patch.subject !== undefined) rec.email.subject = patch.subject.trim();
    if (patch.body !== undefined) rec.email.body = patch.body.replace(/\r\n/g, '\n').trim();
    if (patch.attachments !== undefined) rec.email.attachments = patch.attachments.filter((p) => fs.existsSync(p));
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  /** The owner's Send for the email: SMTP with the mailbox from .env (EMAIL_USER + EMAIL_APP_PASSWORD). */
  async sendEmail(jobId: string): Promise<OutreachRecord> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    const mail = rec.email;
    if (!mail) throw new Error('No email draft for this job');
    if (mail.status === 'sent') return rec;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.to)) throw new Error(`Recipient "${mail.to}" is not a valid email address`);
    const user = process.env.EMAIL_USER;
    const pass = process.env.EMAIL_APP_PASSWORD;
    if (!user || !pass) throw new Error('EMAIL_USER / EMAIL_APP_PASSWORD are not set in backend/.env');
    const host = process.env.EMAIL_SMTP_HOST || (process.env.EMAIL_IMAP_HOST || 'imap.gmail.com').replace(/^imap\./, 'smtp.');
    const port = Number(process.env.EMAIL_SMTP_PORT || 465);
    const profile = this.settingsService.getProfile() as any;
    const fromName = profile.fullName || profile.name || 'Vikram Singh';
    mail.status = 'sending';
    mail.error = undefined;
    this.save();
    try {
      const transporter = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
      const attachments = mail.attachments.filter((p) => fs.existsSync(p)).map((p) => ({ filename: path.basename(p), path: p }));
      const info = await transporter.sendMail({
        from: `"${fromName}" <${user}>`,
        to: mail.to,
        replyTo: profile.email && profile.email !== user ? profile.email : undefined,
        subject: mail.subject,
        text: mail.body,
        attachments,
      });
      mail.status = 'sent';
      mail.sentAt = new Date().toISOString();
      rec.status = 'emailed';
      rec.updatedAt = mail.sentAt;
      this.save();
      this.logger.log(`Email sent to ${mail.to} for ${rec.company} (${info.messageId}); ${attachments.length} attachment(s)`);
      this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_emailed', status: `Email sent to ${mail.to} (${rec.company})`, timestamp: new Date().toLocaleTimeString() });
    } catch (err: any) {
      mail.status = 'failed';
      mail.error = String(err.message).slice(0, 200);
      rec.updatedAt = new Date().toISOString();
      this.save();
      this.logger.warn(`Email to ${mail.to} failed: ${mail.error}`);
    }
    return rec;
  }

  /**
   * A formal application email to the company (owner rule: it applies for the post, it does not answer the
   * LinkedIn contact, and it is not the conversational cover letter). Built from structured facts: the tailored
   * summary, the assessment's matched requirements, the two strongest achievements from different roles,
   * education and availability. No model involved; the owner edits it on the board.
   */
  private async buildEmailDraft(rec: OutreachRecord, to: string): Promise<OutreachEmail> {
    const app = await this.appRepo.findOne({ where: { jobId: rec.jobId } });
    const profile = this.settingsService.getProfile() as any;
    const fullName = profile.fullName || profile.name || 'Vikram Singh';
    const phone = [profile.phoneCountryCode, profile.phone].filter(Boolean).join(' ').trim();
    const email = profile.email || process.env.EMAIL_USER || '';
    const linkedin = (profile.linkedin || profile.linkedinUrl || '').replace(/^https?:\/\/(www\.)?/, '');

    // Formal paragraphs from structured facts (the assessment's cover letter is conversational, so it is not used here).
    const job = await this.jobRepo.findOne({ where: { id: rec.jobId } });
    const resume = (app?.resumeJson || {}) as any;
    const plain = (s: string) => (s || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    const sentence = (s: string) => (s && !/[.!?]$/.test(s) ? `${s}.` : s);

    // 1. Who I am: the first sentence of the tailored summary, in the first person.
    const summaryFirst = plain(resume.summary || '').split(/(?<=[.!?])\s+/)[0] || '';
    // The summary opens with the job title ("Full Stack AI Engineer with ..."); keep its capitalisation.
    const identity = summaryFirst
      ? /^I\b/.test(summaryFirst)
        ? sentence(summaryFirst)
        : sentence(`I am ${/^[AEIOU]/i.test(summaryFirst) ? 'an' : 'a'} ${summaryFirst}`)
      : openingSentence(this.masterText())
        ? sentence(`I am ${/^[AEIOU]/i.test(openingSentence(this.masterText())) ? 'an' : 'a'} ${openingSentence(this.masterText())}`)
        : `I am a Full Stack Engineer with ${profile.totalExperienceYears ? `${profile.totalExperienceYears} years` : 'several years'} of experience building production applications end to end.`;

    // 2. Relevance: the requirements the assessment matched (technologies and skills only, no near-duplicates).
    const matched: string[] = [];
    for (const raw of job?.assessment?.matchedSkills || []) {
      const s = plain(String(raw));
      if (!s || s.length > 28 || /portfolio|experience|habit|software|accessible/i.test(s)) continue;
      if (matched.some((m) => s.toLowerCase().includes(m.toLowerCase()) || m.toLowerCase().includes(s.toLowerCase()))) continue;
      matched.push(s);
      if (matched.length >= 7) break;
    }
    const joinList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
    const relevance = matched.length ? `My background matches the requirements of this role closely, in particular ${joinList(matched)}.` : '';

    // 3. Proof: one concrete achievement from each of the two most recent roles, as a sentence.
    const verb = /^(Own|Lead|Build|Design|Run|Maintain|Ship|Operate|Built|Designed|Developed|Led|Integrated|Migrated|Architected|Cut|Implemented|Managed|Delivered|Shipped|Created|Engineered|Automated|Reduced|Improved|Owned|Took|Deployed|Set up|Wrote|Handled|Scaled|Optimi[sz]ed|Launched|Drove|Introduced|Established|Rebuilt|Replaced|Added)\b/i;
    // Score every bullet (completed and quantified achievements first, recent roles ahead on ties), keep the
    // best two from different companies, and present them in the resume's order.
    const past = (b: string) => /^[A-Z][a-z]+ed\b|^(Built|Led|Cut|Took|Ran|Set up|Drove|Grew|Wrote)\b/.test(b);
    const scored: { company: string; index: number; text: string; score: number }[] = [];
    (resume.experience || []).forEach((e: any, index: number) => {
      for (const raw of e.bullets || []) {
        const b = plain(raw);
        if (!b || b.length < 40 || !verb.test(b)) continue;
        const score = (past(b) ? 3 : 0) + (/\d/.test(b) ? 2 : 0) + (index === 0 ? 1 : 0) + (b.length > 220 ? -1 : 0);
        scored.push({ company: e.company, index, text: b, score });
      }
    });
    const chosen: typeof scored = [];
    for (const s of scored.sort((a, b) => b.score - a.score || a.index - b.index)) {
      if (chosen.some((c) => c.company === s.company)) continue;
      chosen.push(s);
      if (chosen.length === 2) break;
    }
    const proofs = chosen.sort((a, b) => a.index - b.index).map((c) => sentence(`At ${c.company}, I ${c.text[0].toLowerCase()}${c.text.slice(1)}`));

    // 4. Education and availability.
    const edu = (resume.education || [])[0];
    const degree = edu?.degree ? plain(edu.degree).replace(/,\s*/, ' in ') : '';
    const education = edu && degree ? `I hold a ${degree} from ${plain(edu.institution)}.` : '';
    const body = [
      firstNameFromEmail(to) ? `Dear ${firstNameFromEmail(to)},` : 'Dear Hiring Team,',
      '',
      `I am writing to apply for the position of ${rec.title} at ${rec.company}. ${identity}`,
      '',
      [relevance, ...proofs].filter(Boolean).join(' '),
      '',
      [education, noticeSentence(profile.noticePeriodDays),`I have attached my resume for your review and would welcome the opportunity to discuss how I can contribute to ${rec.company}.`].filter(Boolean).join(' '),
      '',
      'Thank you for your time and consideration.',
      '',
      'Sincerely,',
      fullName,
      [phone, email, linkedin].filter(Boolean).join(' · '),
    ]
      .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
      .join('\n');
    // No tailored resume (a feed post has no application): the master resume PDF goes instead.
    const attachments = [app?.resumePath || this.masterPdf()].filter((p): p is string => !!p && fs.existsSync(p));
    return { to, subject: `Application for the position of ${rec.title} – ${fullName}`, body, attachments, status: 'draft' };
  }

  /** What the email would look like today, without touching the record (the board's preview; also the test hook). */
  async previewEmail(jobId: string, to = 'hr@example.com'): Promise<OutreachEmail> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    return this.buildEmailDraft(rec, to);
  }

  /** Paths the owner can attach: the job's tailored PDF and the master PDF when present. */
  async attachmentOptions(jobId: string): Promise<{ label: string; path: string }[]> {
    const out: { label: string; path: string }[] = [];
    const app = await this.appRepo.findOne({ where: { jobId } });
    if (app?.resumePath && fs.existsSync(app.resumePath)) out.push({ label: `Tailored resume (${path.basename(app.resumePath)})`, path: app.resumePath });
    const master = path.resolve(process.cwd(), '..', 'resumes', 'Master_Resume.pdf');
    if (fs.existsSync(master)) out.push({ label: 'Master resume PDF', path: master });
    return out;
  }

  /** The owner's on-screen Send: deliver through the LinkedIn app (Message, or Connect with a note). */
  async send(jobId: string, message?: string): Promise<OutreachRecord> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    if (!rec.contact) throw new Error('No contact selected');
    if (message && message.trim()) rec.message = humanize(message.trim()).text;
    if (!rec.message) throw new Error('The message is empty');
    // Drafts can be days old: state the notice period the profile says today, whatever the draft says.
    const facts = fixNotice(rec.message, this.settingsService.getProfile().noticePeriodDays);
    if (facts.changed) {
      this.logger.log(`Notice period corrected in the message to ${rec.contact.name} (${rec.company})`);
      rec.message = facts.text;
    }
    if (this.busy) throw new Error('Another message is being sent');
    const free = !this.browserService.busy || this.browserService.busy === 'outreach';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy}); try again in a minute`);
    rec.status = 'sending';
    rec.updatedAt = new Date().toISOString();
    this.save();
    this.busy = true;
    this.browserService.acquire('outreach');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(rec.contact.url);
      if (!page.url().startsWith(rec.contact.url.replace(/\/$/, ''))) await page.goto(rec.contact.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      const kind = await this.deliver(page, rec.contact, rec.message);
      rec.kind = kind;
      rec.status = 'sent';
      rec.sentAt = new Date().toISOString();
      rec.error = undefined;
      this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_sent', status: `${kind === 'message' ? 'Message' : 'Connection note'} sent to ${rec.contact.name} (${rec.company})`, timestamp: new Date().toLocaleTimeString() });
    } catch (err: any) {
      if (err instanceof ConnectOnlyError) {
        const at = new Date().toISOString();
        const already = /already pending/i.test(err.message);
        rec.status = 'draft';
        rec.error = err.message;
        rec.connection = { ...(rec.connection || { status: 'not_sent' }), status: 'pending', requestedAt: already ? rec.connection?.requestedAt || at : at, checkedAt: at, withNote: false, error: undefined, trace: err.trace.slice(-12) };
        this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_connect', status: `${already ? 'Connection request already pending' : 'Connection request sent (no note)'} to ${rec.contact.name} (${rec.company}); message waits for acceptance`, timestamp: new Date().toLocaleTimeString() });
        return rec;
      }
      rec.status = 'failed';
      rec.error = String(err.message).slice(0, 300);
      this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_failed', status: `Could not send to ${rec.contact.name}: ${rec.error}`, timestamp: new Date().toLocaleTimeString() });
    } finally {
      this.browserService.release('outreach');
      this.busy = false;
      rec.updatedAt = new Date().toISOString();
      this.save();
    }
    return rec;
  }

  // ------------------------------------------------------------------ reply detection (sessions)

  /** Messages of the conversation open in the LinkedIn view, oldest first. */
  private async readThread(page: Page): Promise<ThreadMessage[]> {
    return page
      .evaluate(() => {
        const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
        const items = Array.from(document.querySelectorAll('.msg-s-event-listitem, li.msg-s-message-list__event'));
        let sender = '';
        const out: { sender: string; text: string; time: string }[] = [];
        for (const it of items) {
          const nameEl = it.querySelector('.msg-s-message-group__name, .msg-s-message-group__profile-link, [data-anonymize="person-name"]');
          if (nameEl) sender = clean(nameEl.textContent);
          const timeEl = it.querySelector('time, .msg-s-message-group__timestamp');
          const bodyEl = it.querySelector('.msg-s-event-listitem__body, .msg-s-event__content p, p.msg-s-event-listitem__body') as HTMLElement | null;
          const text = bodyEl ? clean(bodyEl.innerText || bodyEl.textContent) : '';
          // The <li> wrapper and its inner item both match: keep one entry per message.
          const prev = out[out.length - 1];
          if (text && !(prev && prev.text === text && prev.sender === sender)) out.push({ sender, text, time: clean(timeEl?.textContent) });
        }
        return out;
      })
      .catch(() => [] as ThreadMessage[]);
  }

  /**
   * Fallback: the conversation list's preview line for the contact ("Ash: Send email to ..." / "You: ...").
   * Truncated for long messages, but reliable about who wrote last.
   */
  private async readConversationPreview(page: Page, contactName: string): Promise<ThreadMessage | null> {
    const first = (contactName || '').trim().split(/\s+/)[0].toLowerCase();
    return page
      .evaluate((firstName: string) => {
        const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
        const items = Array.from(document.querySelectorAll('.msg-conversation-listitem, .msg-conversation-card, li.msg-conversations-container__convo-item'));
        for (const it of items) {
          const name = clean((it.querySelector('.msg-conversation-listitem__participant-names, .msg-conversation-card__participant-names, h3') as HTMLElement | null)?.textContent);
          if (!name || !name.toLowerCase().includes(firstName)) continue;
          const snippet = clean((it.querySelector('.msg-conversation-card__message-snippet, .msg-conversation-listitem__message-snippet, p') as HTMLElement | null)?.textContent);
          const time = clean((it.querySelector('time, .msg-conversation-listitem__time-stamp, .msg-conversation-card__time-stamp') as HTMLElement | null)?.textContent);
          const m = snippet.match(/^([^:]{1,40}):\s*(.*)$/);
          if (!m) return { sender: '', text: snippet, time };
          return { sender: m[1].trim(), text: m[2].trim(), time };
        }
        return null;
      }, first)
      .catch(() => null);
  }

  private isOwnName(sender: string, ownName: string): boolean {
    const s = (sender || '').trim().toLowerCase();
    if (!s || s === 'you') return true;
    if (!ownName) return false;
    if (s === ownName) return true;
    const parts = ownName.split(/\s+/).filter(Boolean);
    return parts.length > 1 && s.includes(parts[0]) && s.includes(parts[parts.length - 1]);
  }

  /**
   * Open each sent contact's conversation and record a reply when the last message is theirs. Run by the
   * sessions (and the board's "Check replies"); sends nothing. A reply naming an email address gets its
   * email draft through recordReply().
   */
  async checkReplies(opts: { maxThreads?: number; olderThanHours?: number; jobIds?: string[] } = {}): Promise<{ checked: number; replies: { company: string; contact: string; text: string; emails: string[] }[]; errors: string[] }> {
    const max = opts.maxThreads ?? 10;
    const cutoff = Date.now() - (opts.olderThanHours ?? 0) * 3600_000;
    const candidates = this.load()
      .filter((r) => r.contact && (r.status === 'sent' || r.status === 'replied' || r.status === 'emailed') && r.kind !== 'connect_note')
      .filter((r) => !opts.jobIds || opts.jobIds.includes(r.jobId))
      .filter((r) => !r.replyCheckedAt || new Date(r.replyCheckedAt).getTime() < cutoff)
      .sort((a, b) => (a.replyCheckedAt || '').localeCompare(b.replyCheckedAt || ''))
      .slice(0, max);
    const result = { checked: 0, replies: [] as { company: string; contact: string; text: string; emails: string[] }[], errors: [] as string[] };
    if (!candidates.length) return result;
    const profile = this.settingsService.getProfile() as any;
    const ownName = String(profile.fullName || profile.name || '').toLowerCase();
    this.takeView();
    try {
      for (const rec of candidates) {
        try {
          const page = await this.openProfile(rec.contact!.url);
          const compose = await this.ownComposeLink(page, rec.contact!.name);
          rec.replyCheckedAt = new Date().toISOString();
          if (!compose) {
            result.errors.push(`${rec.company}: no Message link on ${rec.contact!.name}'s profile`);
            continue;
          }
          await page.goto(compose, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(3500);
          const msgs = await this.readThread(page);
          result.checked++;
          let last: ThreadMessage | null = msgs.length ? msgs[msgs.length - 1] : null;
          // The thread body can be unreadable in the compose overlay; the conversation list's preview still says who wrote last.
          if (!last || !last.text) last = await this.readConversationPreview(page, rec.contact!.name);
          const theirs = !!last && !!last.text && !this.isOwnName(last.sender, ownName) && (!!last.sender || !msgs.length);
          if (theirs && last!.text !== rec.reply?.text) {
            await this.recordReply(rec.jobId, last!.text, 'scan');
            result.replies.push({ company: rec.company, contact: rec.contact!.name, text: last!.text.slice(0, 240), emails: rec.reply?.emails || [] });
          }
        } catch (err: any) {
          result.errors.push(`${rec.company}: ${String(err.message).split('\n')[0].slice(0, 140)}`);
        }
        await sleep(1500 + Math.random() * 1500);
      }
    } finally {
      this.giveView();
      this.save();
    }
    this.logger.log(`Reply check: ${result.checked} conversation(s) read, ${result.replies.length} reply(ies)${result.errors.length ? `, ${result.errors.length} error(s)` : ''}`);
    return result;
  }

  /** Diagnostics: what the thread reader sees for one job's contact (sends nothing, records nothing). */
  async debugThread(jobId: string): Promise<Record<string, any>> {
    const rec = this.forJob(jobId);
    if (!rec?.contact) throw new NotFoundException('No contact for this job');
    this.takeView();
    try {
      const page = await this.openProfile(rec.contact.url);
      const compose = await this.ownComposeLink(page, rec.contact.name);
      if (!compose) return { compose: null, buttons: (await this.visibleButtons(page)).slice(0, 15) };
      await page.goto(compose, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      const messages = await this.readThread(page);
      const preview = await this.readConversationPreview(page, rec.contact.name);
      const probe = await page
        .evaluate(() => {
          const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
          const count = (sel: string) => document.querySelectorAll(sel).length;
          const main = (document.querySelector('.msg-s-message-list-content, .msg-s-message-list, main, body') as HTMLElement | null)?.innerText || '';
          const events = Array.from(document.querySelectorAll('.msg-s-event-listitem, li.msg-s-message-list__event')).slice(0, 6).map((e) => ({
            cls: (e as HTMLElement).className.slice(0, 120),
            visible: (e as HTMLElement).offsetParent !== null,
            name: clean(e.querySelector('.msg-s-message-group__name, .msg-s-message-group__profile-link')?.textContent),
            bodyInner: clean((e.querySelector('.msg-s-event-listitem__body') as HTMLElement | null)?.innerText).slice(0, 160),
            bodyText: clean(e.querySelector('.msg-s-event-listitem__body')?.textContent).slice(0, 160),
            all: clean((e as HTMLElement).textContent).slice(0, 200),
          }));
          return {
            url: location.href,
            counts: { events: count('.msg-s-event-listitem'), listEvents: count('li.msg-s-message-list__event'), names: count('.msg-s-message-group__name'), bodies: count('.msg-s-event-listitem__body'), times: count('time'), convos: count('.msg-conversation-listitem, .msg-conversation-card') },
            events,
            text: main.replace(/\s+/g, ' ').slice(0, 1500),
          };
        })
        .catch((e: any) => ({ error: String(e?.message || e) }));
      return { compose, messages, preview, probe };
    } finally {
      this.giveView();
    }
  }

  // ------------------------------------------------------------------ connection requests

  /** Open the contact's profile in the LinkedIn view (the caller holds the view lock). */
  private async openProfile(url: string): Promise<Page> {
    const page = await this.browserService.getOrOpenLinkedInPage(url);
    if (!page.url().startsWith(url.replace(/\/$/, ''))) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await sleep(3500);
    return page;
  }

  private takeView(): void {
    if (this.busy) throw new Error('Another LinkedIn action is running');
    const free = !this.browserService.busy || this.browserService.busy === 'outreach';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy}); try again in a minute`);
    this.busy = true;
    this.browserService.acquire('outreach');
  }

  private giveView(): void {
    this.browserService.release('outreach');
    this.busy = false;
  }

  /** The owner's on-screen Connect: send a connection request to the selected contact, with a short note unless told otherwise. */
  async connect(jobId: string, opts: { withNote?: boolean; note?: string } = {}): Promise<OutreachRecord> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    if (!rec.contact) throw new Error('No contact selected');
    const conn: OutreachConnection = rec.connection || { status: 'not_sent' };
    const steps: string[] = [];
    this.takeView();
    const now = new Date().toISOString();
    try {
      const page = await this.openProfile(rec.contact.url);
      const before = await this.readConnectionState(page, rec.contact, rec.company);
      steps.push(`${new Date().toLocaleTimeString()} profile read: ${before.detail}`);
      conn.checkedAt = now;
      if (before.state === 'connected') {
        conn.status = 'accepted';
        conn.acceptedAt = conn.acceptedAt || now;
        conn.error = undefined;
      } else if (before.state === 'pending') {
        conn.status = 'pending';
        conn.requestedAt = conn.requestedAt || now;
        conn.error = undefined;
      } else if (before.state === 'unavailable') {
        // Owner rule (2026-10-30): no Connect offered -> follow the person instead.
        await this.followInstead(page, rec.contact, rec.company, conn, steps, before.detail);
      } else {
        // Owner rule (2026-10-24): connection requests always go without a note, whatever the caller asked.
        const r = await this.sendInvite(page, rec.contact, null, rec.company, steps).catch(async (err: any) => {
          if (!/No Connect control|offers only Follow/i.test(String(err.message))) throw err;
          await this.followInstead(page, rec.contact!, rec.company, conn, steps, String(err.message));
          return null;
        });
        if (!r) return rec;
        if (!r.alreadyPending && !r.alreadyConnected) {
          // The sheet can close without complaint while LinkedIn drops the invitation (for example a person whose
          // earlier invitation was withdrawn cannot be invited again for about three weeks): read the profile back.
          await page.goto(rec.contact.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(3000);
          const after = await this.readConnectionState(page, rec.contact, rec.company);
          steps.push(`${new Date().toLocaleTimeString()} read back: ${after.detail}`);
          if (after.state === 'can_connect') throw new Error('LinkedIn did not keep the invitation (Connect is offered again). This happens when an earlier invitation to this person was withdrawn: LinkedIn blocks a new one for about three weeks.');
        }
        if (r.alreadyConnected) {
          conn.status = 'accepted';
          conn.acceptedAt = conn.acceptedAt || now;
        } else {
          conn.status = 'pending';
          conn.requestedAt = r.alreadyPending ? conn.requestedAt || now : now;
          if (!r.alreadyPending) conn.withNote = r.withNote;
        }
        conn.error = undefined;
        if (!r.alreadyPending && !r.alreadyConnected) this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_connect', status: `Connection request sent to ${rec.contact.name} (${rec.company})${r.withNote ? ' with a note' : ''}`, timestamp: new Date().toLocaleTimeString() });
      }
    } catch (err: any) {
      if (conn.status !== 'pending' && conn.status !== 'accepted') conn.status = 'failed';
      conn.error = String(err.message).slice(0, 300);
      this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_connect_failed', status: `Could not connect with ${rec.contact.name}: ${conn.error}`, timestamp: new Date().toLocaleTimeString() });
    } finally {
      this.giveView();
      conn.trace = steps.slice(-12);
      rec.connection = conn;
      rec.updatedAt = new Date().toISOString();
      this.save();
    }
    return rec;
  }

  /**
   * Owner rule 2026-11-09: every listed HR message gets its connection request (no note, Follow when LinkedIn offers
   * no Connect), since a message can only reach a connection. Runs in each session; capped per day for the account.
   */
  async connectNew(opts: { max?: number; dailyCap?: number } = {}): Promise<{ sent: string[]; followed: string[]; failed: string[]; capped: boolean }> {
    const max = opts.max ?? 8;
    const dailyCap = opts.dailyCap ?? 20;
    const today = new Date().toISOString().slice(0, 10);
    const all = this.load();
    const usedToday = all.filter((r) => (r.connection?.requestedAt || r.connection?.followedAt || '').startsWith(today)).length;
    const retryAfter = Date.now() - 24 * 3600000;
    const todo = all.filter((r) => {
      if (r.status !== 'draft' || !r.contact) return false;
      const c = r.connection;
      if (!c || c.status === 'not_sent') return true;
      // A failed attempt is tried again once a day; withdrawn ones stay blocked by LinkedIn for weeks.
      return c.status === 'failed' && (!c.checkedAt || new Date(c.checkedAt).getTime() < retryAfter);
    });
    const room = Math.max(0, Math.min(max, dailyCap - usedToday));
    const out = { sent: [] as string[], followed: [] as string[], failed: [] as string[], capped: todo.length > room };
    for (const r of todo.slice(0, room)) {
      const rec = await this.connect(r.jobId).catch((err: any) => {
        this.logger.warn(`Connect failed for ${r.company}: ${err.message}`);
        return null;
      });
      const who = `${r.contact!.name} (${r.company})`;
      const st = rec?.connection?.status;
      if (st === 'pending' || st === 'accepted') out.sent.push(who);
      else if (st === 'following') out.followed.push(who);
      else out.failed.push(who);
      await sleep(4000 + Math.random() * 4000);
    }
    return out;
  }

  /**
   * Owner rule 2026-11-10 ("100% automatic"): once an HR contact accepted the connection, the drafted message
   * is sent without the board's Send click. Only accepted contacts: a message to anyone else would turn into a
   * connection note, and connection requests never carry a note.
   */
  async sendAccepted(opts: { max?: number; dailyCap?: number } = {}): Promise<{ sent: string[]; failed: string[]; capped: boolean }> {
    const max = opts.max ?? 5;
    const dailyCap = opts.dailyCap ?? 15;
    const today = new Date().toISOString().slice(0, 10);
    const all = this.load();
    const usedToday = all.filter((r) => r.status === 'sent' && (r.sentAt || '').startsWith(today)).length;
    const ready = all.filter((r) => r.status === 'draft' && !!r.contact && !!r.message?.trim() && r.connection?.status === 'accepted' && !/\{\{[^}]+\}\}/.test(r.message));
    // A rejected or withdrawn application gets no message; one person gets one message (two jobs at one company).
    const apps = ready.length ? await this.appRepo.find({ where: { jobId: In(ready.map((r) => r.jobId)) } }) : [];
    const closed = new Set(apps.filter((a) => [ApplicationStatus.REJECTED, ApplicationStatus.WITHDRAWN].includes(a.status)).map((a) => a.jobId));
    const personKey = (r: OutreachRecord) => (r.contact?.url || r.contact?.name || '').toLowerCase().replace(/\/$/, '');
    const messaged = new Set(all.filter((r) => r.status === 'sent').map(personKey));
    const todo: OutreachRecord[] = [];
    for (const r of ready) {
      if (closed.has(r.jobId) || messaged.has(personKey(r))) continue;
      messaged.add(personKey(r));
      todo.push(r);
    }
    const room = Math.max(0, Math.min(max, dailyCap - usedToday));
    const out = { sent: [] as string[], failed: [] as string[], capped: todo.length > room };
    for (const r of todo.slice(0, room)) {
      const who = `${r.contact!.name} (${r.company})`;
      const rec = await this.send(r.jobId).catch((err: any) => {
        this.logger.warn(`Auto-send failed for ${r.company}: ${err.message}`);
        return null;
      });
      if (rec?.status === 'sent') out.sent.push(who);
      else out.failed.push(`${who}${rec?.error ? `: ${rec.error.slice(0, 80)}` : ''}`);
      await sleep(5000 + Math.random() * 5000);
    }
    return out;
  }

  /** Look at the contact's profile and record whether the request is pending, accepted or gone. Sends nothing. */
  async checkConnection(jobId: string): Promise<OutreachRecord> {
    const rec = this.forJob(jobId);
    if (!rec) throw new NotFoundException('No outreach record for this job');
    if (!rec.contact) throw new Error('No contact selected');
    this.takeView();
    try {
      const page = await this.openProfile(rec.contact.url);
      this.applyState(rec, await this.readConnectionState(page, rec.contact, rec.company));
    } finally {
      this.giveView();
      rec.updatedAt = new Date().toISOString();
      this.save();
    }
    return rec;
  }

  /** Session step: re-check every pending request not looked at for a while; returns who accepted. */
  async checkPendingConnections(opts: { maxProfiles?: number; olderThanHours?: number } = {}): Promise<{ checked: number; accepted: string[] }> {
    const max = opts.maxProfiles ?? 10;
    const cutoff = Date.now() - (opts.olderThanHours ?? 12) * 3600_000;
    const due = this.load()
      .filter((r) => r.contact && r.connection?.status === 'pending' && (!r.connection.checkedAt || Date.parse(r.connection.checkedAt) < cutoff))
      .slice(0, max);
    const accepted: string[] = [];
    if (!due.length) return { checked: 0, accepted };
    this.takeView();
    try {
      for (const rec of due) {
        try {
          const page = await this.openProfile(rec.contact!.url);
          const was = rec.connection!.status;
          this.applyState(rec, await this.readConnectionState(page, rec.contact!, rec.company));
          if (was !== 'accepted' && rec.connection!.status === 'accepted') accepted.push(`${rec.contact!.name} (${rec.company})`);
        } catch (err: any) {
          rec.connection!.error = String(err.message).slice(0, 200);
        }
        rec.updatedAt = new Date().toISOString();
        this.save();
        await sleep(2000 + Math.random() * 2000);
      }
    } finally {
      this.giveView();
    }
    for (const who of accepted) this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_accepted', status: `${who} accepted your connection request`, timestamp: new Date().toLocaleTimeString() });
    return { checked: due.length, accepted };
  }

  connectionCounts(): { pending: number; accepted: number } {
    const all = this.load();
    return { pending: all.filter((r) => r.connection?.status === 'pending').length, accepted: all.filter((r) => r.connection?.status === 'accepted').length };
  }

  /** Fold what the profile shows into the record's connection status. */
  private applyState(rec: OutreachRecord, seen: { state: ConnState; detail: string }): void {
    const now = new Date().toISOString();
    const conn: OutreachConnection = rec.connection || { status: 'not_sent' };
    conn.checkedAt = now;
    if (seen.state === 'connected') {
      conn.status = 'accepted';
      conn.acceptedAt = conn.acceptedAt || now;
      conn.error = undefined;
    } else if (seen.state === 'pending') {
      conn.status = 'pending';
      conn.requestedAt = conn.requestedAt || now;
      conn.error = undefined;
    } else if (seen.state === 'can_connect') {
      const wasPending = conn.status === 'pending' || conn.status === 'withdrawn';
      conn.status = wasPending ? 'withdrawn' : conn.status === 'following' ? 'following' : 'not_sent';
      conn.acceptedAt = undefined;
      conn.error = wasPending ? 'No longer pending: the invitation was withdrawn, declined or expired. You can send it again.' : undefined;
    } else if (seen.state === 'unavailable') {
      // A pending request that LinkedIn no longer shows as pending stays pending; otherwise there is simply no Connect.
      if (conn.status !== 'pending' && conn.status !== 'following') conn.status = 'unavailable';
      conn.acceptedAt = undefined;
      conn.error = seen.detail;
    } else {
      conn.error = `Could not read the connection state (${seen.detail.slice(0, 120)})`;
      if (conn.status === 'not_sent') conn.status = 'unknown';
    }
    rec.connection = conn;
  }

  /**
   * What the profile's top card says about us and this person: 'connected' (1st degree), 'pending'
   * (invitation sent, not accepted yet), 'can_connect' (Connect offered), or 'unknown'.
   */
  private async readConnectionState(page: Page, contact: OutreachContact, company?: string): Promise<{ state: ConnState; detail: string }> {
    // The Windows app shows no degree badge and no <h1>; it hides Connect for Follow-first (creator)
    // profiles even under "More". So: explicit controls on the profile, then the More menu
    // ("Remove connection" = 1st degree), then the person's own card on the people search, which
    // carries Connect / Pending / Message / Follow for everyone.
    if (await this.ownControl(page, 'pending', contact.name)) return { state: 'pending', detail: 'profile: Pending' };
    if (await this.ownControl(page, 'connect', contact.name)) return { state: 'can_connect', detail: 'profile: Connect' };
    const items = await this.moreMenuItems(page, contact.name);
    if (items.some((t) => /remove connection/i.test(t))) return { state: 'connected', detail: 'More menu: Remove connection' };
    if (items.some((t) => /^pending\b/i.test(t))) return { state: 'pending', detail: 'More menu: Pending' };
    if (items.some((t) => /^(connect|invite)\b/i.test(t))) return { state: 'can_connect', detail: 'More menu: Connect' };
    const card = await this.findCard(page, contact, company);
    if (card.degree === '1st') return { state: 'connected', detail: 'search card: 1st degree' };
    if (card.action === 'pending') return { state: 'pending', detail: 'search card: Pending' };
    if (card.action === 'connect') return { state: 'can_connect', detail: 'search card: Connect' };
    if (card.action === 'follow') return { state: 'unavailable', detail: `LinkedIn offers only Follow for this person in the app (creator profile${card.degree ? `, ${card.degree} degree` : ''}); no connection request is possible here. Send the message instead.` };
    if (card.action === 'message') return { state: 'unavailable', detail: `LinkedIn offers only Message for this person in the app (${card.degree || '3rd+'} degree, no Connect); send the message instead.` };
    return { state: 'unknown', detail: `no Connect found (${card.degree ? `search card ${card.degree} degree` : 'not on the people search'}); More menu: ${items.slice(0, 8).join(' | ')}`.slice(0, 220) };
  }

  private async gotoSearch(page: Page, keywords: string): Promise<void> {
    await page
      .goto(`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}&origin=GLOBAL_SEARCH_HEADER`, { waitUntil: 'domcontentloaded' })
      .catch(() => undefined);
    await sleep(3500);
  }

  /**
   * Find the person's card on the people search: name + company first (a bare name returns pages of
   * namesakes), then the name alone, scrolling for more results each time.
   */
  private async findCard(page: Page, contact: OutreachContact, company?: string): Promise<{ action: CardAction; loc: Locator | null; degree: string }> {
    const co = (company || '').replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|llc)\b/gi, '').trim();
    // A headline from the people search ("HR Executive | ...") narrows namesakes; the hiring-scan placeholder does not.
    const headline = /posted this job/i.test(contact.headline || '') ? '' : (contact.headline || '').split(/[|•·,-]/)[0].replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ');
    const queries = Array.from(new Set([co && !/unknown company/i.test(co) ? `${contact.name} ${co}` : '', headline ? `${contact.name} ${headline}` : '', contact.name].filter(Boolean)));
    let last: { action: CardAction; loc: Locator | null; degree: string } = { action: 'none', loc: null, degree: '' };
    for (const q of queries) {
      await this.gotoSearch(page, q);
      for (let i = 0; i < 3; i++) {
        last = await this.cardAction(page, contact);
        if (last.action !== 'none') return last;
        await page.mouse.wheel(0, 1600).catch(() => undefined);
        await sleep(1200);
      }
    }
    return last;
  }

  /**
   * The person's own card on the current page (people search results): its action control and
   * degree badge. The app's result list is a flat layout (no one element per result), so the control
   * is picked by position: the Connect / Message / Pending / Follow control on the same row as the
   * person's name link; the degree comes from the smallest ancestor of that link carrying a badge.
   */
  private async cardAction(page: Page, contact: OutreachContact): Promise<{ action: CardAction; loc: Locator | null; degree: string }> {
    const slug = contact.url.replace(/.*\/in\//, '').replace(/[/?#].*$/, '');
    if (!slug) return { action: 'none', loc: null, degree: '' };
    const first = (contact.name || '').trim().split(/\s+/)[0];
    const links = page.locator(`a[href*="/in/${slug}"]:visible`);
    const named = first ? links.filter({ hasText: new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }) : links;
    const link = (await named.count().catch(() => 0)) ? named.first() : links.first();
    if (!(await link.count().catch(() => 0))) return { action: 'none', loc: null, degree: '' };
    const found = await link
      .evaluate((a: Element) => {
        const vis = (e: Element) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const kindOf = (e: Element): string => {
          const t = (e.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          const aria = (e.getAttribute('aria-label') || '').toLowerCase();
          if (t === 'pending' || /^pending/.test(aria)) return 'pending';
          if (t === 'connect' || /^invite/.test(aria)) return 'connect';
          if (t === 'message' || /^send a message/.test(aria)) return 'message';
          if (t === 'follow' || /^follow/.test(aria)) return 'follow';
          return '';
        };
        const lb = a.getBoundingClientRect();
        const ly = (lb.top + lb.bottom) / 2;
        let best: { e: Element; d: number; kind: string } | null = null;
        for (const e of Array.from(document.querySelectorAll('button, a, [role="button"]'))) {
          const kind = kindOf(e);
          if (!kind || !vis(e)) continue;
          const b = e.getBoundingClientRect();
          if (b.right <= lb.left) continue; // controls sit to the right of the name
          const d = Math.abs((b.top + b.bottom) / 2 - ly);
          if (!best || d < best.d) best = { e, d, kind };
        }
        let degree = '';
        let text = '';
        for (let el: Element | null = a, i = 0; el && i < 8 && !degree; el = el.parentElement, i++) {
          text = ((el as HTMLElement).innerText || '').replace(/\s+/g, ' ');
          const m = text.match(/[·•]\s*(1st|2nd|3rd\+?)\b/);
          if (m) degree = m[1];
        }
        if (!best || best.d > 90) return { degree, kind: '', aria: '', idx: -1, text: text.slice(0, 240), rowDistance: best ? Math.round(best.d) : null };
        const aria = best.e.getAttribute('aria-label') || '';
        const pool = Array.from(document.querySelectorAll(aria ? `[aria-label="${aria.replace(/"/g, '\\"')}"]` : 'button, a, [role="button"]'));
        return { degree, kind: best.kind, aria, idx: pool.indexOf(best.e), text: text.slice(0, 240), rowDistance: Math.round(best.d) };
      })
      .catch(() => null);
    if (!found) return { action: 'none', loc: null, degree: '' };
    this.lastCardText = `${found.text} [row distance ${found.rowDistance ?? '-'}]`;
    if (!found.kind || found.idx < 0) return { action: 'none', loc: null, degree: found.degree };
    const loc = found.aria ? page.locator(`[aria-label="${found.aria.replace(/"/g, '\\"')}"]`).nth(found.idx) : page.locator('button, a, [role="button"]').nth(found.idx);
    return { action: found.kind as CardAction, loc, degree: found.degree };
  }

  private lastMoreDebug: Record<string, any> = {};
  private lastCardText = '';

  /**
   * The profile's OWN action control as a clickable locator. Rail items ("People also viewed") name
   * other people in their aria-labels; the own ones name this person or carry no aria-label. The app
   * also renders hidden layout duplicates and re-renders often, so only visible candidates count and
   * nothing is tagged in the DOM.
   */
  private async ownControl(page: Page, kind: 'connect' | 'more' | 'pending' | 'message' | 'follow', contactName = ''): Promise<Locator | null> {
    // Playwright's :text-matches() finds nothing in this app, so exact text goes through filter({ hasText }).
    const exact = (re: RegExp, tags: string) => page.locator(`${tags}`).filter({ hasText: re });
    const cands = {
      connect: exact(/^\s*connect\s*$/i, 'button:visible, a[href*="invite" i]:visible').or(page.locator('button[aria-label^="Invite" i]:visible, a[aria-label^="Invite" i][href*="invite" i]:visible')),
      more: page.locator('button[aria-label="More" i]:visible, button[aria-label="More actions" i]:visible'),
      pending: exact(/^\s*pending\s*$/i, 'button:visible, a:visible').or(page.locator('button[aria-label^="Pending" i]:visible, a[aria-label^="Pending" i]:visible')),
      message: exact(/^\s*message\s*$/i, 'a:visible, button:visible'),
      follow: page.locator('button[aria-label^="Follow" i]:visible'),
    }[kind];
    const n = Math.min(await cands.count().catch(() => 0), 30);
    if (kind === 'more') {
      // The global navigation bar has a "More" too: take the one on the same row as the person's own Message / Follow control.
      const anchor = (await this.ownControl(page, 'message', contactName)) || (await this.ownControl(page, 'follow', contactName));
      const abox = anchor ? await anchor.boundingBox().catch(() => null) : null;
      let best: { loc: Locator; d: number } | null = null;
      for (let i = 0; i < n; i++) {
        const loc = cands.nth(i);
        const box = await loc.boundingBox().catch(() => null);
        if (!box) continue;
        const d = abox ? Math.abs(box.y + box.height / 2 - (abox.y + abox.height / 2)) : box.y < 100 ? 1e6 : box.y;
        if (!best || d < best.d) best = { loc, d };
      }
      return best && best.d < 1e6 ? best.loc : null;
    }
    // Rail items name other people: a labelled control must name this person with whole words (first and last name),
    // never a substring ("B" matched "Invite Rekha Bavisetti").
    const words = (contactName || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const namesThem = (aria: string) => {
      if (!words.length) return false;
      const have = new Set(aria.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean));
      const rest = words.slice(1).filter((w) => w.length >= 2);
      return have.has(words[0]) && (!rest.length || rest.some((w) => have.has(w)));
    };
    for (let i = 0; i < n; i++) {
      const loc = cands.nth(i);
      const aria = ((await loc.getAttribute('aria-label').catch(() => null)) || '').trim().toLowerCase();
      if (!aria || namesThem(aria)) return loc;
    }
    return null;
  }

  /** Click; if something overlays the control (the app's sticky header, the navigation bell), fire the click event directly. */
  private async safeClick(loc: Locator, timeout = 2500): Promise<void> {
    const ok = await loc
      .click({ timeout })
      .then(() => true)
      .catch(() => false);
    if (!ok) await loc.dispatchEvent('click');
  }

  /** Open the profile's own "More" menu, read its items (text lines that were not on the page before), close it again. */
  private async moreMenuItems(page: Page, contactName: string): Promise<string[]> {
    const lines = () =>
      page
        .evaluate(() => (document.body.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean))
        .catch(() => [] as string[]);
    const before = await lines();
    const more = await this.ownControl(page, 'more', contactName);
    this.lastMoreDebug = { moreFound: !!more, linesBefore: before.length };
    if (!more) return [];
    await this.safeClick(more).catch((err: any) => (this.lastMoreDebug.clickError = String(err.message).slice(0, 300)));
    await sleep(1500);
    const after = await lines();
    const seen = new Set(before);
    const items = after.filter((l) => !seen.has(l));
    this.lastMoreDebug = { ...this.lastMoreDebug, linesAfter: after.length, newLines: items.slice(0, 20) };
    await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(400);
    return items;
  }

  /** Visible labels of anything clickable, dropdown items included (menus are position:fixed, so offsetParent would hide them). */
  private visibleLabels(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], li, [class*="dropdown"] div, [class*="menu"] div'))
          .filter((b) => {
            const r = (b as HTMLElement).getBoundingClientRect();
            return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden';
          })
          .map((b) => `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.trim().slice(0, 80))
          .filter((t) => t.length > 1),
      )
      .catch(() => []);
  }

  /**
   * No Connect for this person: press their Follow (profile first, then their people-search card) and record
   * status 'following'. Already following counts as done. Throws when there is no Follow either.
   */
  private async followInstead(page: Page, contact: OutreachContact, company: string | undefined, conn: OutreachConnection, steps: string[], why: string): Promise<void> {
    const step = (t: string) => {
      steps.push(`${new Date().toLocaleTimeString()} ${t}`);
      this.logger.log(`[connect ${contact.name}] ${t}`);
    };
    step(`no Connect (${why.slice(0, 120)}); following instead`);
    const first = (contact.name || '').trim().split(/\s+/)[0];
    const done = async () =>
      page
        .locator('button[aria-label^="Following" i]:visible, button[aria-label^="Unfollow" i]:visible')
        .evaluateAll((els: Element[], f: string) => els.some((e) => !f || (e.getAttribute('aria-label') || '').toLowerCase().includes(f.toLowerCase())), first)
        .catch(() => false);
    const mark = () => {
      conn.status = 'following';
      conn.followedAt = conn.followedAt || new Date().toISOString();
      conn.error = undefined;
      this.eventsGateway.server?.emit('hunt:status', { stage: 'outreach_connect', status: `No Connect for ${contact.name} (${company || ''}); followed instead`, timestamp: new Date().toLocaleTimeString() });
    };
    if (!page.url().startsWith(contact.url.replace(/\/$/, ''))) {
      await page.goto(contact.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3000);
    }
    if (await done()) {
      step('already following');
      return mark();
    }
    let btn = await this.ownControl(page, 'follow', contact.name);
    let where = 'profile Follow';
    if (!btn) {
      const card = await this.findCard(page, contact, company);
      if (card.action === 'follow' && card.loc) {
        btn = card.loc;
        where = 'search card Follow';
      }
    }
    if (!btn) throw new Error(`LinkedIn offers neither Connect nor Follow for ${contact.name} in the app; send the message instead.`);
    await this.safeClick(btn, 6000);
    step(`${where}: clicked`);
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      await sleep(700);
      if (await done()) {
        step('LinkedIn shows Following');
        return mark();
      }
      const label = ((await btn.getAttribute('aria-label').catch(() => null)) || (await btn.innerText().catch(() => '')) || '').trim();
      if (/^(following|unfollow)/i.test(label)) {
        step('LinkedIn shows Following');
        return mark();
      }
    }
    throw new Error(`Pressed Follow for ${contact.name} but LinkedIn did not switch to Following; check the app.`);
  }

  /**
   * Send the invitation, always without a note. Order: the profile's own Connect, "More > Connect",
   * then the person's card on the people search. That card's Connect is a link to the invitation page
   * (/preload/search-custom-invite/?vanityName=...) which the app does not open on click, so it is
   * navigated to directly. The invitation sheet offers "Add a note" / "Send without a note".
   */
  private async sendInvite(page: Page, contact: OutreachContact, _note: string | null, company?: string, steps: string[] = []): Promise<{ withNote: boolean; alreadyPending?: boolean; alreadyConnected?: boolean }> {
    const step = (t: string) => {
      steps.push(`${new Date().toLocaleTimeString()} ${t}`);
      this.logger.log(`[connect ${contact.name}] ${t}`);
    };
    if (!page.url().startsWith(contact.url.replace(/\/$/, ''))) {
      await page.goto(contact.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3000);
    }
    let opened = false;
    const slug = decodeURIComponent(contact.url.replace(/.*\/in\//, '').replace(/[/?#].*$/, ''));
    const connectBtn = await this.ownControl(page, 'connect', contact.name);
    if (connectBtn) opened = await this.openInvite(page, connectBtn, 'profile Connect', step, slug);
    if (!opened) {
      const more = await this.ownControl(page, 'more', contact.name);
      if (more) {
        await this.safeClick(more);
        await sleep(1200);
        const item = page
          .locator(':is([role="menuitem"], [role="menuitemradio"], [role="menu"] *, li, div[role="button"], button, span, div):not([aria-label^="Invite" i]):visible')
          .filter({ hasText: /^\s*Connect\s*$/i })
          .last();
        if ((await item.count().catch(() => 0)) > 0) {
          // In the app this item is often a link to the invitation page (clicks on it do nothing): use the link when there is one.
          const link = item.locator('xpath=ancestor-or-self::a[contains(@href, "invite")][1]');
          opened = await this.openInvite(page, (await link.count().catch(() => 0)) > 0 ? link : item, 'More > Connect', step, slug);
        }
        else await page.keyboard.press('Escape').catch(() => undefined);
      }
    }
    if (!opened) {
      const card = await this.findCard(page, contact, company);
      if (card.degree === '1st') return { withNote: false, alreadyConnected: true };
      if (card.action === 'pending') return { withNote: false, alreadyPending: true };
      if (card.action !== 'connect' || !card.loc) {
        if (card.action === 'follow') throw new Error('LinkedIn offers only Follow for this person in the app (creator profile), so no connection request can be sent. Send the message instead.');
        throw new Error(`No Connect control found for ${contact.name} (profile, More menu, or search card: ${card.action}).`);
      }
      opened = await this.openInvite(page, card.loc, 'search card Connect', step, slug);
    }
    if (!opened) {
      if (await this.inviteConfirmed(page, contact)) {
        step('the invitation went out straight away (no sheet)');
        return { withNote: false };
      }
      throw new Error(`The invitation sheet did not open. Buttons: ${(await this.visibleButtons(page)).filter((b) => !/^\/?(Skip|Close jump)/.test(b)).slice(0, 10).join(' | ')}`);
    }
    let sheet = await this.inviteSheet(page);
    if (/how do you know/i.test(sheet.text)) {
      const other = page.locator('label:has-text("Other"), button:has-text("Other"), [role="radio"]:has-text("Other")').first();
      if ((await other.count()) > 0) await other.click({ timeout: 4000 }).catch(() => undefined);
      const cont = page.locator('button:has-text("Connect"), button:has-text("Continue"), button:has-text("Next")').last();
      if ((await cont.count()) > 0) await cont.click({ timeout: 4000 }).catch(() => undefined);
      await sleep(1200);
      step('answered "How do you know" with Other');
      sheet = await this.inviteSheet(page);
    }
    if (/\bemail\b/i.test(sheet.text) && /verify|enter/i.test(sheet.text) && !/send without/i.test(sheet.text)) {
      await page.keyboard.press('Escape').catch(() => undefined);
      throw new Error("LinkedIn asks for this person's email address before connecting (they restrict invitations). Send the message instead.");
    }
    const sendBtn = await this.sendWithoutNoteButton(page);
    if (!sendBtn) {
      await page.keyboard.press('Escape').catch(() => undefined);
      throw new Error(`No "Send without a note" button on the invitation sheet. Sheet buttons: ${sheet.buttons.slice(0, 10).join(' | ')}`);
    }
    await this.safeClick(sendBtn, 6000);
    step('pressed "Send without a note"');
    const deadline = Date.now() + 12000;
    let sheetGoneAt = 0;
    while (Date.now() < deadline) {
      await sleep(800);
      if (await this.inviteConfirmed(page, contact)) {
        step('LinkedIn confirmed the invitation');
        return { withNote: false };
      }
      const open = (await this.inviteSheet(page)).open;
      if (!open) {
        if (!sheetGoneAt) sheetGoneAt = Date.now();
        const trouble = await page.evaluate(() => /something went wrong|try again|reached the (weekly|monthly)? ?limit|invitation limit|can.t send/i.test(document.body.innerText || '')).catch(() => false);
        if (trouble) throw new Error('LinkedIn refused the invitation (limit or error shown after Send); see the app.');
        // Sheet closed cleanly and nothing complained for 3 s: LinkedIn took it (the next status check verifies).
        if (Date.now() - sheetGoneAt > 3000) {
          step('sheet closed without complaint; treated as sent (verified on the next check)');
          return { withNote: false };
        }
      }
    }
    throw new Error('Could not confirm that the invitation went out; check the LinkedIn app before trying again.');
  }

  /** Open the invitation sheet from a Connect control: links to the invitation page are navigated to (the app ignores clicks on them), buttons are clicked. */
  private async openInvite(page: Page, control: Locator, how: string, step: (t: string) => void, slug = ''): Promise<boolean> {
    const href = await control.getAttribute('href').catch(() => null);
    const vanity = href ? new URL(href, 'https://www.linkedin.com').searchParams.get('vanityName') : null;
    if (vanity && slug && vanity.toLowerCase() !== slug.toLowerCase()) {
      step(`${how}: invitation link is for ${vanity}, not ${slug}; skipped`);
      return false;
    }
    if (href && /invite/i.test(href)) {
      const abs = new URL(href, 'https://www.linkedin.com').toString();
      step(`${how}: opening the invitation page`);
      await page.goto(abs, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    } else {
      step(`${how}: clicked`);
      await this.safeClick(control, 6000);
    }
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await sleep(700);
      if ((await this.inviteSheet(page)).open) {
        step('invitation sheet is open');
        return true;
      }
    }
    if (href && /invite/i.test(href)) return false;
    step(`${how}: nothing opened in 10 s`);
    return false;
  }

  /** The invitation sheet: open when "Send without a note" / "Add a note" / "Send invitation" is on screen. */
  private async inviteSheet(page: Page): Promise<{ open: boolean; text: string; buttons: string[] }> {
    return page
      .evaluate(() => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const btns = Array.from(document.querySelectorAll('button, a[role="button"], [role="button"]'))
          .filter(vis)
          .map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 60))
          .filter((t) => t.length > 1 && !/^\/?(Skip|Close jump)/.test(t));
        const open = btns.some((t) => /send without a note|add a note|send invitation|send now/i.test(t));
        const dlg = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"], .artdeco-modal, .send-invite')).filter(vis).pop() as HTMLElement | undefined;
        const text = (dlg ? dlg.innerText : open ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 1500);
        return { open, text, buttons: btns.slice(0, 20) };
      })
      .catch(() => ({ open: false, text: '', buttons: [] as string[] }));
  }

  /** The sheet's "Send without a note" (older sheets: "Send now" / "Send invitation"; a bare "Send" only inside the dialog, never page-wide: the messaging overlay has one too). */
  private async sendWithoutNoteButton(page: Page): Promise<Locator | null> {
    const cands = [
      page.locator('button[aria-label="Send without a note" i]:visible'),
      page.locator('button:visible').filter({ hasText: /^\s*send without a note\s*$/i }),
      page.locator('button[aria-label="Send now" i]:visible, button[aria-label="Send invitation" i]:visible'),
      page.locator('button:visible').filter({ hasText: /^\s*send (now|invitation)\s*$/i }),
      page.locator(':is([role="dialog"], [aria-modal="true"], .artdeco-modal, .send-invite) button:visible').filter({ hasText: /^\s*send\s*$/i }),
    ];
    for (const c of cands) if ((await c.count().catch(() => 0)) > 0) return c.last();
    return null;
  }

  /** LinkedIn's own evidence that the invitation went out: the toast, a Pending control, or the search card flipping to Pending. */
  private async inviteConfirmed(page: Page, contact: OutreachContact): Promise<boolean> {
    const toast = await page.evaluate(() => /invitation (was )?sent|invitation sent|request sent/i.test(document.body.innerText || '')).catch(() => false);
    if (toast) return true;
    if (await this.ownControl(page, 'pending', contact.name)) return true;
    if (/\/search\/results\/people/.test(page.url()) && (await this.cardAction(page, contact)).action === 'pending') return true;
    return false;
  }

  /**
   * The profile's own "Message" is a link to /messaging/compose/?profileUrn=... with no aria-label
   * (the "People also viewed" rail links carry other names). Returns its href, or null.
   */
  private async ownComposeLink(page: Page, contactName: string): Promise<string | null> {
    const first = (contactName || '').trim().split(/\s+/)[0].toLowerCase();
    return page
      .evaluate((firstName: string) => {
        const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/messaging/compose/"]')).filter((a) => (a as HTMLElement).offsetParent !== null);
        const own = links.find((a) => {
          const aria = (a.getAttribute('aria-label') || '').trim().toLowerCase();
          return !aria || (firstName && aria.includes(firstName));
        });
        return own ? own.href : null;
      }, first)
      .catch(() => null);
  }

  /** Message page -> type -> Send. Fallback: Connect -> Add a note -> trimmed note -> Send. */
  private async deliver(page: Page, contact: OutreachContact, message: string): Promise<'message' | 'connect_note'> {
    const compose = await this.ownComposeLink(page, contact.name);
    if (compose) {
      await page.goto(compose, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      const box = page.locator('div[role="textbox"][contenteditable="true"], .msg-form__contenteditable[contenteditable="true"], textarea[name="message"], [aria-label*="Write a message" i]').last();
      await box.waitFor({ state: 'visible', timeout: 15000 });
      await box.click({ timeout: 5000 });
      const paragraphs = message.replace(/\r/g, '').split('\n');
      for (let i = 0; i < paragraphs.length; i++) {
        if (paragraphs[i]) await page.keyboard.insertText(paragraphs[i]);
        if (i < paragraphs.length - 1) await page.keyboard.press('Shift+Enter');
      }
      await sleep(900);
      const typed = (await box.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      if (typed.length < Math.min(40, message.length * 0.5)) throw new Error('The message box did not accept the text');
      // The Send button renders once the box has text; give it a few seconds. If it never shows, press
      // Enter (LinkedIn's default "press Enter to send"), then verify by what the page shows.
      // Windows app: an icon-only circle button (class msg-form__send-btn, type=submit, no text or label).
      // Browser (2026-11-10): button.msg-form__send-button (type=submit, text "Send") sits next to an "Open send
      // options" toggle (.msg-form__send-toggle); a loose "has Send text" match picked the toggle, so the exact
      // buttons are tried first, in order, and the toggle never.
      const sendSels = [
        'button.msg-form__send-button',
        'button.msg-form__send-btn',
        'form.msg-form button[type="submit"]:not(.msg-form__send-toggle)',
        'button[aria-label="Send"]',
        'button[type="submit"]:text-is("Send")',
      ];
      let clicked = false;
      const btnDeadline = Date.now() + 8000;
      while (Date.now() < btnDeadline && !clicked) {
        for (const sel of sendSels) {
          const all = page.locator(sel);
          const n = await all.count().catch(() => 0);
          for (let i = n - 1; i >= 0 && !clicked; i--) {
            const send = all.nth(i);
            if ((await send.isVisible().catch(() => false)) && (await send.isEnabled().catch(() => false))) {
              await send.click({ timeout: 6000 }).catch(() => undefined);
              clicked = true;
            }
          }
          if (clicked) break;
        }
        if (!clicked) await sleep(500);
      }
      if (!clicked) {
        this.logger.warn('No Send button found; pressing Enter to send');
        await box.focus().catch(() => undefined);
        await page.keyboard.press('Enter').catch(() => undefined);
      }
      // Sent when the box empties, the page moves to the conversation thread, or our text shows as a sent message.
      const probe = message.replace(/\s+/g, ' ').trim().slice(0, 60);
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const still = (await box.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const inThread = await page.evaluate((p: string) => (document.body.innerText || '').replace(/\s+/g, ' ').includes(`You: ${p}`) || (document.body.innerText || '').replace(/\s+/g, ' ').split(p).length > 2, probe).catch(() => false);
        if (!still || still.length < 5 || /\/messaging\/thread\//.test(page.url()) || inThread) return 'message';
        await sleep(700);
      }
      throw new Error('Sent, but could not confirm: the message is still in the box. Check LinkedIn messaging before retrying.');
    }
    // No Message option (not a 1st-degree contact): send a plain connection request instead and keep the
    // message waiting for after they accept. Owner rule: never a note.
    const steps: string[] = [];
    const r = await this.sendInvite(page, contact, null, undefined, steps);
    throw new ConnectOnlyError(
      r.alreadyPending
        ? 'No Message option on this profile and a connection request is already pending; the message stays here until they accept.'
        : 'No Message option on this profile (not a 1st-degree contact yet). A connection request was sent without a note; the message stays here, send it once they accept.',
      steps,
    );
  }

  /**
   * The profile's OWN action button (Message / Connect), not one from the "People also viewed" rail:
   * walk up from the <h1> (the person's name) to the first ancestor that holds such a control.
   */
  private async topCardAction(page: Page, kind: 'message' | 'connect' | 'more', contactName = ''): Promise<{ label: string } | null> {
    const first = (contactName || '').trim().split(/\s+/)[0].toLowerCase();
    const label = await page
      .evaluate(({ k, firstName }: { k: string; firstName: string }) => {
        const re = k === 'message' ? /^message\b/i : k === 'more' ? /^more\b/i : /^(connect|invite)\b/i;
        const textOf = (b: Element) => `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.trim();
        const cands = Array.from(document.querySelectorAll('button, a[role="button"], a')).filter((b) => (b as HTMLElement).offsetParent !== null && re.test(textOf(b)));
        if (!cands.length) return null;
        // The person's own control: no aria-label naming someone else, or a label carrying their first name.
        const ariaOf = (b: Element) => (b.getAttribute('aria-label') || '').trim();
        const named = cands.filter((b) => !!firstName && ariaOf(b).toLowerCase().includes(firstName));
        const bare = cands.filter((b) => !ariaOf(b));
        // The top card's "More" carries a bare "More" / "More actions" label (rail items never do).
        const moreBare = k === 'more' ? cands.filter((b) => /^more( actions)?$/i.test(ariaOf(b))) : [];
        // The app renders layout duplicates (one hidden); tag every own candidate and let the caller click the visible one.
        const owns = named.length ? named : bare.length ? bare : moreBare;
        if (!owns.length) return null;
        document.querySelectorAll('[data-aa-action]').forEach((e) => e.removeAttribute('data-aa-action'));
        owns.forEach((o) => o.setAttribute('data-aa-action', k));
        return textOf(owns[0]).slice(0, 60);
      }, { k: kind, firstName: first })
      .catch(() => null);
    return label ? { label } : null;
  }

  private trimNote(message: string, limit: number): string {
    const sentences = message.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
    let out = '';
    for (const s of sentences) {
      if ((out + ' ' + s).trim().length > limit) break;
      out = (out + ' ' + s).trim();
    }
    return out || message.slice(0, limit - 1);
  }

  private visibleButtons(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll('button, a[role="button"]'))
          .filter((b) => (b as HTMLElement).offsetParent !== null)
          .map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 50))
          .filter((t) => t.length > 1),
      )
      .catch(() => []);
  }

  /** Diagnostics: what the connection-state reader sees on a profile, plus the More menu items and the top-card text. Sends nothing. */
  async debugConnection(url: string, name = '', company = ''): Promise<Record<string, any>> {
    const contact: OutreachContact = { name, url, headline: '', source: 'manual' };
    this.takeView();
    try {
      const page = await this.openProfile(url);
      const seen = await this.readConnectionState(page, contact, company);
      const moreDebug = this.lastMoreDebug;
      const card = /\/search\/results\/people/.test(page.url()) ? await this.cardAction(page, contact) : await this.findCard(page, contact, company);
      const cardLabel = card.loc ? `${(await card.loc.getAttribute('aria-label').catch(() => '')) || ''} ${(await card.loc.innerText().catch(() => '')) || ''}`.trim().slice(0, 80) : null;
      const cardText = this.lastCardText;
      const slug = contact.url.replace(/.*\/in\//, '').replace(/[/?#].*$/, '');
      const searchPage = await page
        .evaluate((s: string) => {
          const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]'));
          const hit = links.find((a) => a.href.includes(`/in/${s}`));
          const container = hit ? hit.closest('li, div[role="listitem"], [data-chameleon-result-urn]') : null;
          const ctrls = (el: Element | null) => (el ? Array.from(el.querySelectorAll('button, a')).map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 50)) : []);
          return {
            profileLinks: links.length,
            slugFound: !!hit,
            hitHref: hit ? hit.href.slice(0, 100) : null,
            containerTag: container ? `${container.tagName}.${(container.className || '').toString().slice(0, 40)}` : null,
            containerControls: ctrls(container).slice(0, 10),
            nearControls: hit ? ctrls(hit.parentElement?.parentElement?.parentElement || null).slice(0, 10) : [],
            bodyStart: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300),
          };
        }, slug)
        .catch((err: any) => ({ error: String(err.message) }));
      return { url: page.url(), state: seen, moreDebug, searchCard: { action: card.action, degree: card.degree, label: cardLabel, text: cardText }, searchPage };
    } finally {
      this.giveView();
    }
  }

  /**
   * Diagnostics for the invitation step: find the Connect control the way sendInvite does, click it, then record
   * what the app shows over the next seconds (dialog, invite page, note box, toast, Pending) without pressing any
   * Send. A dialog left open is dismissed with Escape. Only for a contact the owner has already asked to connect with.
   */
  async debugConnectClick(url: string, name = '', company = '', shot?: string, mode: 'click' | 'goto' | 'enter' | 'force' = 'click'): Promise<Record<string, any>> {
    const contact: OutreachContact = { name, url, headline: '', source: 'manual' };
    this.takeView();
    const samples: Record<string, any>[] = [];
    try {
      const page = await this.openProfile(url);
      const before = await this.readConnectionState(page, contact, company);
      let how = `state ${before.state}: nothing clicked`;
      if (before.state === 'can_connect' && (mode === 'enter' || mode === 'force')) {
        // Keyboard activation (focus + Enter) or a forced coordinate click on the search card's Connect link.
        const card = /\/search\/results\/people/.test(page.url()) ? await this.cardAction(page, contact) : await this.findCard(page, contact, company);
        if (card.action === 'connect' && card.loc) {
          const box = await card.loc.boundingBox().catch(() => null);
          const covered = await card.loc
            .evaluate((e: Element) => {
              const r = e.getBoundingClientRect();
              const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return top ? `${top.tagName.toLowerCase()}${top === e || e.contains(top) ? ' (self)' : ` class=${(top.className || '').toString().slice(0, 30)} aria=${top.getAttribute('aria-label') || ''} text=${(top.textContent || '').trim().slice(0, 30)}`}` : 'none';
            })
            .catch(() => 'n/a');
          samples.push({ at: `before ${mode}`, box: box ? `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}` : null, elementAtCenter: covered, url: page.url() });
          if (mode === 'enter') {
            await card.loc.focus().catch((e: any) => samples.push({ at: 'focus error', error: String(e.message).slice(0, 100) }));
            await page.keyboard.press('Enter').catch(() => undefined);
            how = 'search card Connect via Enter';
          } else {
            await card.loc.click({ force: true, timeout: 5000 }).catch((e: any) => samples.push({ at: 'force click error', error: String(e.message).slice(0, 100) }));
            how = 'search card Connect via force click';
          }
        } else how = `no Connect control (card: ${card.action})`;
      } else if (before.state === 'can_connect' && mode === 'goto') {
        // The search card's Connect is a link to /preload/search-custom-invite/?vanityName=…: open that route directly.
        const card = /\/search\/results\/people/.test(page.url()) ? await this.cardAction(page, contact) : await this.findCard(page, contact, company);
        const href = card.loc ? await card.loc.getAttribute('href').catch(() => null) : null;
        if (href) {
          const target = new URL(href, 'https://www.linkedin.com').toString();
          samples.push({ at: 'before goto', target, cardVisible: card.loc ? await card.loc.isVisible().catch(() => false) : null });
          await page.goto(target, { waitUntil: 'domcontentloaded' }).catch((e: any) => samples.push({ at: 'goto error', error: String(e.message).slice(0, 120) }));
          how = 'goto invite route';
        } else how = `no href on the card control (card: ${card.action})`;
      } else if (before.state === 'can_connect') {
        const btn = await this.ownControl(page, 'connect', contact.name);
        if (btn) {
          await this.safeClick(btn, 6000);
          how = 'profile Connect';
        } else {
          let viaMore = false;
          const more = await this.ownControl(page, 'more', contact.name);
          if (more) {
            await this.safeClick(more);
            await sleep(1200);
            const item = page
              .locator(':is([role="menuitem"], [role="menuitemradio"], [role="menu"] *, li, div[role="button"], button, span, div):not([aria-label^="Invite" i]):visible')
              .filter({ hasText: /^\s*Connect\s*$/i })
              .last();
            if ((await item.count().catch(() => 0)) > 0) {
              await this.safeClick(item, 6000);
              how = 'More > Connect';
              viaMore = true;
            } else await page.keyboard.press('Escape').catch(() => undefined);
          }
          if (!viaMore) {
            const card = /\/search\/results\/people/.test(page.url()) ? await this.cardAction(page, contact) : await this.findCard(page, contact, company);
            if (card.action === 'connect' && card.loc) {
              const control = await card.loc.evaluate((e: Element) => ({ tag: e.tagName.toLowerCase(), href: e.getAttribute('href'), aria: e.getAttribute('aria-label'), role: e.getAttribute('role'), target: e.getAttribute('target') })).catch(() => null);
              samples.push({ at: 'before click', control, url: page.url() });
              await this.safeClick(card.loc, 6000);
              how = 'search card Connect';
            } else how = `no Connect control (card: ${card.action})`;
          }
        }
      }
      const start = Date.now();
      for (let i = 0; i < 8; i++) {
        await sleep(1000);
        const s: any = await page
          .evaluate(() => {
            const vis = (e: Element) => e.getClientRects().length > 0;
            const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"], .artdeco-modal')).filter(vis);
            const body = (document.body.innerText || '').replace(/\s+/g, ' ');
            const buttons = Array.from(document.querySelectorAll('button, a[role="button"], [role="button"], a[href*="invite"]'))
              .filter(vis)
              .map((b) => `${b.tagName.toLowerCase()}:${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 44))
              .filter((t) => !/:\/?(Skip|Close jump)/.test(t));
            const editors = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], input[type="text"]')).filter(vis).map((e) => `${e.tagName.toLowerCase()} name=${e.getAttribute('name') || ''} aria=${(e.getAttribute('aria-label') || '').slice(0, 30)} ph=${(e.getAttribute('placeholder') || '').slice(0, 30)}`);
            const hints = ['Add a note', 'Add a free note', 'Send without a note', 'Send invitation', 'Send now', 'Invitation sent', 'invitation was sent', 'Pending', 'How do you know', 'verify', 'email address', 'Connect with', 'Include a note'].filter((h) => body.toLowerCase().includes(h.toLowerCase()));
            return { url: location.href, dialogs: dialogs.map((d) => (d as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 300)), editors, hints, buttons: buttons.slice(0, 30) };
          })
          .catch((e: any) => ({ error: String(e.message) }));
        samples.push({ t: Math.round((Date.now() - start) / 100) / 10, ...s });
        if (i >= 4 && (s.dialogs?.length || s.hints?.some((h: string) => /sent|Pending|Send/i.test(h)))) break;
      }
      if (shot) await page.screenshot({ path: shot }).catch(() => undefined);
      const cardNow = /\/search\/results\/people/.test(page.url()) ? (await this.cardAction(page, contact)).action : null;
      const pendingOnProfile = !!(await this.ownControl(page, 'pending', contact.name));
      await page.keyboard.press('Escape').catch(() => undefined);
      return { before, how, samples, after: { url: page.url(), cardNow, pendingOnProfile } };
    } finally {
      this.giveView();
    }
  }

  /** Diagnostics: the page the view is on right now, without navigating or clicking. */
  async debugCurrent(): Promise<Record<string, any>> {
    const page = await this.browserService.findLinkedInPage();
    if (!page) return { error: 'No LinkedIn page' };
    const info = await page
      .evaluate(() => {
        const vis = (e: Element) => (e as HTMLElement).offsetParent !== null;
        const editors = Array.from(document.querySelectorAll('[contenteditable="true"], textarea'))
          .filter(vis)
          .map((e) => ({ tag: e.tagName, role: e.getAttribute('role') || '', aria: (e.getAttribute('aria-label') || '').slice(0, 50), cls: (e.className || '').toString().slice(0, 60), text: ((e as HTMLElement).innerText || (e as HTMLTextAreaElement).value || '').replace(/\s+/g, ' ').trim().slice(0, 160) }));
        const buttons = Array.from(document.querySelectorAll('button, a[role="button"], input[type="submit"]'))
          .filter(vis)
          .map((b) => ({ tag: b.tagName, type: b.getAttribute('type') || '', aria: (b.getAttribute('aria-label') || '').slice(0, 50), text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), cls: (b.className || '').toString().slice(0, 70), disabled: (b as HTMLButtonElement).disabled === true }));
        return { url: location.href, title: document.title, editors, buttons: buttons.slice(0, 60) };
      })
      .catch((err: any) => ({ error: String(err.message) }));
    return info;
  }

  /** Diagnostics: open a profile, report Message/Connect availability and the box, send nothing. */
  async debugProfile(url: string, typeProbe = false): Promise<Record<string, any>> {
    const free = !this.browserService.busy || this.browserService.busy === 'outreach';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('outreach');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(url);
      if (!page.url().startsWith(url.replace(/\/$/, ''))) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      const buttons = await this.visibleButtons(page);
      const probe = await page
        .evaluate(() => {
          const h1 = document.querySelector('main h1') || document.querySelector('h1');
          const controls = Array.from(document.querySelectorAll('button, a, [role="button"]'))
            .filter((b) => (b as HTMLElement).offsetParent !== null)
            .map((b) => ({ tag: b.tagName, aria: (b.getAttribute('aria-label') || '').slice(0, 50), text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), href: (b.getAttribute('href') || '').slice(0, 80) }))
            .filter((c) => /^(message|connect|invite|follow|more|pending)/i.test(c.aria) || /^(message|connect|follow|more)$/i.test(c.text));
          return { h1: (h1?.textContent || '').trim().slice(0, 60), h1Tag: h1 ? h1.tagName : null, controls: controls.slice(0, 16) };
        })
        .catch(() => null);
      const nameGuess = (probe?.controls || []).map((c: any) => (c.aria || '').match(/^Follow (.+)$/)?.[1]).find(Boolean) || '';
      const compose = await this.ownComposeLink(page, nameGuess);
      const hasMessage = !!compose;
      if (!hasMessage) {
        const connectOwn0 = await this.topCardAction(page, 'connect', nameGuess);
        return { url: page.url(), hasMessage, hasConnect: !!connectOwn0, connectLabel: connectOwn0?.label, probe, buttons: buttons.slice(0, 20) };
      }
      let boxInfo: string[] = [];
      if (hasMessage) {
        const label = `compose link: ${compose}`;
        await page.goto(compose!, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
        // Poll up to 12s for the editor on the messaging page.
        const deadline = Date.now() + 12000;
        while (Date.now() < deadline) {
          boxInfo = await page
            .evaluate(() => Array.from(document.querySelectorAll('[contenteditable="true"], textarea')).filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => `${e.tagName} role=${e.getAttribute('role') || ''} aria=${(e.getAttribute('aria-label') || e.getAttribute('aria-placeholder') || '').slice(0, 50)} class=${(e.className || '').toString().slice(0, 50)}`))
            .catch(() => []);
          if (boxInfo.length) break;
          await sleep(700);
        }
        const after = await this.visibleButtons(page);
        const urlAfter = page.url();
        // With a throwaway word in the box, which controls appear? (deleted again before leaving)
        let typedState: Record<string, any> = {};
        if (typeProbe && boxInfo.length) {
          const box = page.locator('div[role="textbox"][contenteditable="true"], .msg-form__contenteditable[contenteditable="true"], textarea[name="message"]').last();
          await box.click({ timeout: 5000 }).catch(() => undefined);
          await page.keyboard.insertText('probe').catch(() => undefined);
          await sleep(2000);
          typedState = await page
            .evaluate(() => {
              const vis = (e: Element) => (e as HTMLElement).offsetParent !== null;
              return {
                buttons: Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]'))
                  .filter(vis)
                  .map((b) => ({ tag: b.tagName, type: b.getAttribute('type') || '', aria: (b.getAttribute('aria-label') || '').slice(0, 40), text: (b.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30), cls: (b.className || '').toString().slice(0, 60), disabled: (b as HTMLButtonElement).disabled === true }))
                  .filter((b) => /send|submit|msg-form/i.test(`${b.aria} ${b.text} ${b.cls} ${b.type}`)),
                boxText: ((document.querySelector('div[role="textbox"][contenteditable="true"], .msg-form__contenteditable') as HTMLElement | null)?.innerText || '').trim().slice(0, 40),
              };
            })
            .catch(() => ({}));
          await page.keyboard.press('Control+A').catch(() => undefined);
          await page.keyboard.press('Backspace').catch(() => undefined);
          await sleep(500);
          typedState.boxAfterDelete = (await box.innerText().catch(() => '')).trim().slice(0, 40);
        }
        // Leave the messaging page without sending anything.
        await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
        return { url: urlAfter, clicked: label, hasMessage, boxInfo, typedState, buttonsAfterClick: after.filter((b) => /send|close|dismiss|message|attach|emoji/i.test(b)).slice(0, 14), probe, buttons: buttons.slice(0, 20) };
      }
      const connectOwn = await this.topCardAction(page, 'connect');
      return { url: page.url(), hasMessage, hasConnect: !!connectOwn, connectLabel: connectOwn?.label, buttons: buttons.slice(0, 20) };
    } finally {
      this.browserService.release('outreach');
    }
  }
}
