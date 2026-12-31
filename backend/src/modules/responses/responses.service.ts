import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Interval } from '@nestjs/schedule';
import { In, IsNull, MoreThan, Not, Repository } from 'typeorm';
import { ImapFlow } from 'imapflow';
import { answeredByOwner, SentMail } from './owner-replied';
/** One inbox email for the daily inbox report (same shape as session/inbox-digest InboxMail). */
export interface InboxMailRaw { messageId: string; inReplyTo?: string; fromAddress: string; fromName: string; subject: string; text: string; date: string; seen: boolean }
import { simpleParser } from 'mailparser';
import * as fs from 'fs';
import * as path from 'path';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { ApplicationResponse } from '../../database/entities/application-response.entity';
import { Job } from '../../database/entities/job.entity';
import { AlertService } from '../alerts/alert.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { ConvItem, groupConversations } from './conversations';
import { AppRef, classifyMail, isBulkSender, MailIn, matchApplication, NEEDS_OWNER, ResponseKind } from './response-classifier';

export interface ResponsesSettings {
  enabled: boolean;
  pollMinutes: number;
  /** How far back the first check reads the mailbox. */
  firstLookbackDays: number;
  /** Speak and banner new interview / assessment / offer / recruiter emails. */
  alertOwner: boolean;
  /** Senders never read as responses: whole domains ("phoenixlabs.cloud") or addresses (your employer, clients, family). */
  ignoreSenders: string[];
  /** To-dos older than this when first read (a backfill, or a long outage) are recorded as already seen. */
  staleDays: number;
  /** Start of the last successful check; the next one reads from the day before it. */
  lastCheckAt?: string;
}

const DEFAULTS: ResponsesSettings = { enabled: true, pollMinutes: 20, firstLookbackDays: 45, alertOwner: true, ignoreSenders: [], staleDays: 14 };

const bodyOf = (text: string) => (text || '').replace(/\s+/g, ' ').trim().slice(0, 3000);

/** Drop the fields the board does not need (body text, joined helpers). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const strip = ({ body, appCompany, appTitle, ...r }: any) => r;

/** Most urgent first, for the spoken alert. */
const URGENCY: ResponseKind[] = ['offer', 'interview', 'assessment', 'recruiter_reply', 'update'];

/** Statuses an application can move up through; a response never moves it down. */
const RANK: Partial<Record<ApplicationStatus, number>> = {
  [ApplicationStatus.APPLIED]: 1,
  [ApplicationStatus.VIEWED]: 2,
  [ApplicationStatus.SHORTLISTED]: 3,
  [ApplicationStatus.INTERVIEW_SCHEDULED]: 4,
  [ApplicationStatus.INTERVIEW_DONE]: 5,
  [ApplicationStatus.OFFER]: 6,
};

/** What each kind of email makes of the application. 'sent', 'acknowledged', 'recruiter_reply' and 'update' leave the status alone. */
const STATUS_FOR: Partial<Record<ResponseKind, ApplicationStatus>> = {
  viewed: ApplicationStatus.VIEWED,
  assessment: ApplicationStatus.SHORTLISTED,
  interview: ApplicationStatus.INTERVIEW_SCHEDULED,
  offer: ApplicationStatus.OFFER,
  rejected: ApplicationStatus.REJECTED,
};

/** Kinds that count as the employer answering (sets responseAt); 'sent' and 'acknowledged' are automatic. */
const IS_RESPONSE: ResponseKind[] = ['viewed', 'rejected', 'assessment', 'interview', 'offer', 'recruiter_reply', 'update'];

const KIND_WORDS: Record<string, string> = {
  assessment: 'sent you an assessment',
  interview: 'wants an interview or a call',
  offer: 'sent an offer',
  recruiter_reply: 'replied',
  update: 'updated your application',
};

/**
 * Reads the mailbox for employers' answers to applications and records them: LinkedIn "application viewed" and
 * rejection notices, ATS rejections, assessment and interview invitations, recruiter replies. Each email is matched
 * to its application, whose status moves forward (or to rejected); emails that need the owner raise an alert.
 * Read-only on the mailbox: it never marks mail read, moves it, or replies.
 */
@Injectable()
export class ResponsesService implements OnModuleInit {
  private readonly logger = new Logger(ResponsesService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'responses.json');
  private checking = false;
  private lastCheckAt: Date | null = null;
  private lastResult = '';
  /** Message-ids already read this run that were not responses, so later checks skip their bodies. */
  private ignored = new Set<string>();

  constructor(
    @InjectRepository(ApplicationResponse) private readonly repo: Repository<ApplicationResponse>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly config: ConfigService,
    private readonly alerts: AlertService,
    private readonly events: EventsGateway,
  ) {}

  onModuleInit() {
    const last = this.settings().lastCheckAt;
    if (last) this.lastCheckAt = new Date(last);
    // First check soon after start-up, not on the first 60 s tick.
    setTimeout(() => this.tick().catch(() => undefined), 90_000);
  }

  // ---------------------------------------------------------------- settings

  settings(): ResponsesSettings {
    try {
      if (fs.existsSync(this.storePath)) return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.storePath, 'utf8')) };
    } catch {
      /* defaults */
    }
    return { ...DEFAULTS };
  }

  update(patch: Partial<ResponsesSettings>): ResponsesSettings {
    const next = { ...this.settings(), ...patch };
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(next, null, 2));
    return next;
  }

  private creds() {
    return {
      host: this.config.get<string>('EMAIL_IMAP_HOST') || 'imap.gmail.com',
      port: parseInt(this.config.get<string>('EMAIL_IMAP_PORT') || '993', 10),
      user: this.config.get<string>('EMAIL_USER') || '',
      pass: this.config.get<string>('EMAIL_APP_PASSWORD') || '',
    };
  }

  async status() {
    const s = this.settings();
    // Counted per conversation: three emails about one interview are one thing to do.
    const [needsOwner, total, matched] = await Promise.all([
      this.openConversations(),
      this.repo.count({ where: { kind: Not(In(['sent', 'acknowledged'])) } }),
      this.repo.count({ where: { kind: Not(In(['sent', 'acknowledged'])), applicationId: Not(IsNull()) } }),
    ]);
    const byKind = await this.repo
      .createQueryBuilder('r')
      .select('r.kind', 'kind')
      .addSelect('COUNT(*)', 'n')
      .groupBy('r.kind')
      .getRawMany();
    return {
      ...s,
      configured: !!(this.creds().user && this.creds().pass),
      checking: this.checking,
      lastCheckAt: this.lastCheckAt?.toISOString(),
      lastResult: this.lastResult,
      needsOwner,
      responses: total,
      matched,
      byKind: Object.fromEntries(byKind.map((r) => [r.kind, parseInt(r.n, 10)])),
    };
  }

  // --------------------------------------------------------------- scheduler

  @Interval(60_000)
  async tick(): Promise<void> {
    const s = this.settings();
    if (!s.enabled || this.checking) return;
    if (this.lastCheckAt && Date.now() - this.lastCheckAt.getTime() < s.pollMinutes * 60000) return;
    try {
      await this.checkNow();
    } catch (err: any) {
      this.logger.warn(`Response check failed: ${err.message}`);
    }
  }

  // -------------------------------------------------------------------- check

  async checkNow(opts: { lookbackDays?: number; reclassify?: boolean } = {}): Promise<{ read: number; recorded: number; needsOwner: number; statusChanges: number; rejudged?: string[] }> {
    if (this.checking) throw new Error('A response check is already running');
    const c = this.creds();
    if (!c.user || !c.pass) throw new Error('Mailbox not configured: set EMAIL_USER and EMAIL_APP_PASSWORD in backend/.env');
    this.checking = true;
    let read = 0;
    const recorded: ApplicationResponse[] = [];
    const rejudged: string[] = [];
    let sent: SentMail[] = [];
    try {
      // From the last successful check (minus a day: IMAP SINCE is by date), or a long look back the first time.
      const last = this.settings().lastCheckAt;
      const days = opts.lookbackDays ?? (last ? 0 : this.settings().firstLookbackDays);
      const since = days ? new Date(Date.now() - days * 86400000) : new Date(new Date(last!).getTime() - 86400000);
      since.setHours(0, 0, 0, 0);
      const startedAt = new Date();

      const apps = await this.applicationRefs();
      const ignore = (this.settings().ignoreSenders || []).map((s) => s.toLowerCase().trim()).filter(Boolean);
      const isIgnoredSender = (addr: string) => ignore.some((s) => (s.includes('@') ? addr === s : addr.endsWith(`@${s}`) || addr.endsWith(`.${s}`)));
      const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false });
      // Without a listener a dropped socket emits an unhandled 'error' and crashes the backend.
      client.on('error', (err: any) => this.logger.warn(`IMAP connection error: ${err?.message || err}`));
      await client.connect();
      try {
        const lock = await client.getMailboxLock('INBOX');
        try {
          // Envelopes first; bodies only for senders that can be employers, in one fetch.
          const wanted: { uid: number; messageId: string; date: Date; addr: string; name: string }[] = [];
          for await (const m of client.fetch({ since }, { envelope: true }, { uid: true })) {
            const env = m.envelope;
            if (!env) continue;
            const f = env.from?.[0] || ({} as any);
            const addr = (f.address || '').toLowerCase();
            const messageId = env.messageId || `uid-${m.uid}-${env.date ? new Date(env.date as any).toISOString() : ''}`;
            if (this.ignored.has(messageId)) continue;
            const linkedin = /@linkedin\.com$/.test(addr);
            if (linkedin ? !/^(jobs-noreply|hit-reply)@/.test(addr) : isBulkSender(addr) || isIgnoredSender(addr)) continue;
            // LinkedIn's job mails are mostly alerts and reminders; only these subjects are answers.
            if (linkedin && addr.startsWith('jobs-') && !/^(vikram, )?your application (was sent|was viewed|to )/i.test(env.subject || '')) continue;
            wanted.push({ uid: m.uid, messageId, date: env.date ? new Date(env.date as any) : new Date(), addr, name: f.name || '' });
          }
          const known = new Set(
            wanted.length ? (await this.repo.find({ where: { messageId: In(wanted.map((w) => w.messageId)) }, select: ['messageId'] })).map((r) => r.messageId) : [],
          );
          // reclassify: emails already stored are read again and judged with the current rules.
          const todo = opts.reclassify ? wanted : wanted.filter((w) => !known.has(w.messageId));
          const byUid = new Map(todo.map((w) => [w.uid, w]));
          if (todo.length) {
            // source = BODY.PEEK[]: reading does not mark the mail as read.
            for await (const msg of client.fetch(todo.map((w) => w.uid), { source: true }, { uid: true })) {
              const w = byUid.get(msg.uid);
              if (!w || !msg.source) continue;
              read++;
              try {
                const parsed = await simpleParser(msg.source);
                const mail: MailIn = {
                  fromAddress: w.addr,
                  fromName: w.name,
                  subject: parsed.subject || '',
                  text: parsed.text || '',
                  html: typeof parsed.html === 'string' ? parsed.html : '',
                  // mailparser folds every List-* header (Unsubscribe, Id) into one 'list' entry.
                  bulk: parsed.headers.has('list') || /^(bulk|list)$/i.test(String(parsed.headers.get('precedence') || '')),
                };
                if (known.has(w.messageId)) {
                  const note = await this.rejudge(mail, w.messageId, w.date);
                  if (note) rejudged.push(note);
                  continue;
                }
                const rec = await this.record(mail, w.messageId, w.date, apps);
                if (rec) recorded.push(rec);
                else this.ignored.add(w.messageId);
              } catch (err: any) {
                this.logger.warn(`Could not read "${w.messageId}": ${err.message}`);
              }
            }
          }
        } finally {
          lock.release();
        }
        // Owner rule 2026-12-30: read the Sent folder too, so an email he already answered is not "waiting for you".
        sent = await this.readSent(client).catch((e) => {
          this.logger.warn(`Sent folder not read: ${e.message}`);
          return [] as SentMail[];
        });
      } finally {
        await client.logout().catch(() => undefined);
      }
      this.update({ lastCheckAt: startedAt.toISOString() });
    } catch (err: any) {
      this.lastResult = `Mailbox error: ${err.message}`;
      throw err;
    } finally {
      this.checking = false;
      this.lastCheckAt = new Date();
    }

    const answers = recorded.filter((r) => IS_RESPONSE.includes(r.kind as ResponseKind));
    const owner = recorded.filter((r) => r.needsOwner);
    const changes = recorded.filter((r) => r.statusChange).length;
    this.lastResult = answers.length
      ? `${answers.length} new response(s): ${this.countText(answers)}${owner.length ? `; ${owner.length} need you` : ''}`
      : `No new responses (${read} email(s) read)`;
    this.logger.log(`Response check: ${this.lastResult}`);
    // A rejection closes its conversation: reminders and older to-dos on it stop waiting for the owner.
    await this.settle();
    await this.closeAnswered(sent);
    if (recorded.length) this.events.server?.emit('responses:new', { count: recorded.length, needsOwner: owner.length });
    // Count what is still open after newer messages on the same thread closed older ones.
    const open = owner.length ? await this.repo.find({ where: { id: In(owner.map((r) => r.id)), needsOwner: true } }) : [];
    if (open.length && this.settings().alertOwner) this.alertOwner(open);
    return { read, recorded: recorded.length, needsOwner: open.length, statusChanges: changes, ...(opts.reclassify ? { rejudged } : {}) };
  }

  /**
   * Every inbox email of the last `hours`, read or unread (owner 2026-12-31: "even if it was already read by me").
   * BODY.PEEK: nothing is marked read. Also returns the Sent envelopes so answered mail can be marked replied.
   */
  async readInbox(hours = 24): Promise<{ mails: InboxMailRaw[]; sent: SentMail[] }> {
    const c = this.creds();
    if (!c.user || !c.pass) throw new Error('Mailbox not configured: set EMAIL_USER and EMAIL_APP_PASSWORD in backend/.env');
    const cutoff = Date.now() - hours * 3600000;
    const since = new Date(cutoff);
    since.setHours(0, 0, 0, 0);
    const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false });
    client.on('error', (err: any) => this.logger.warn(`IMAP connection error (inbox report): ${err?.message || err}`));
    const mails: InboxMailRaw[] = [];
    let sent: SentMail[] = [];
    await client.connect();
    try {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const uids: number[] = [];
        const meta = new Map<number, { seen: boolean; date: Date }>();
        for await (const m of client.fetch({ since }, { envelope: true, flags: true }, { uid: true })) {
          const date = m.envelope?.date ? new Date(m.envelope.date as any) : new Date();
          if (date.getTime() < cutoff) continue;
          uids.push(m.uid);
          meta.set(m.uid, { seen: !!m.flags?.has('\\Seen'), date });
        }
        if (uids.length) {
          for await (const msg of client.fetch(uids.slice(-300), { source: true, envelope: true }, { uid: true })) {
            if (!msg.source) continue;
            try {
              const parsed = await simpleParser(msg.source);
              const f = msg.envelope?.from?.[0] || ({} as any);
              const text = parsed.text || (typeof parsed.html === 'string' ? parsed.html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ') : '');
              mails.push({
                messageId: msg.envelope?.messageId || `uid-${msg.uid}`,
                inReplyTo: msg.envelope?.inReplyTo || undefined,
                fromAddress: String(f.address || '').toLowerCase(),
                fromName: f.name || '',
                subject: parsed.subject || msg.envelope?.subject || '',
                text: text.slice(0, 6000),
                date: (meta.get(msg.uid)?.date || new Date()).toISOString(),
                seen: meta.get(msg.uid)?.seen ?? false,
              });
            } catch (err: any) {
              this.logger.warn(`Inbox report: could not read uid ${msg.uid}: ${err.message}`);
            }
          }
        }
      } finally {
        lock.release();
      }
      sent = await this.readSent(client).catch(() => [] as SentMail[]);
    } finally {
      await client.logout().catch(() => undefined);
    }
    mails.sort((a, b) => b.date.localeCompare(a.date));
    return { mails, sent };
  }

  /** Envelopes of the owner's own sent mail from the last 45 days (read only). */
  private async readSent(client: ImapFlow): Promise<SentMail[]> {
    const boxes = await client.list();
    const box = boxes.find((b: any) => b.specialUse === '\\Sent')?.path || '[Gmail]/Sent Mail';
    const lock = await client.getMailboxLock(box);
    const out: SentMail[] = [];
    try {
      const since = new Date(Date.now() - 45 * 86400000);
      for await (const m of client.fetch({ since }, { envelope: true }, { uid: true })) {
        const env = m.envelope;
        if (!env) continue;
        const to = [...(env.to || []), ...(env.cc || [])].map((a: any) => String(a.address || '').toLowerCase()).filter(Boolean);
        out.push({ to, inReplyTo: env.inReplyTo || undefined, date: env.date ? new Date(env.date as any) : new Date(0) });
      }
    } finally {
      lock.release();
    }
    return out;
  }

  /** Close every open employer email the owner has answered since it arrived (owner rule 2026-12-30). */
  private async closeAnswered(sent: SentMail[]): Promise<number> {
    if (!sent.length) return 0;
    const open = await this.repo.find({ where: { needsOwner: true } });
    const ids = answeredByOwner(open as any, sent);
    for (const id of ids) await this.markHandled(id, true, false);
    if (ids.length) this.logger.log(`Closed ${ids.length} email(s) the owner already answered (Sent folder)`);
    return ids.length;
  }

  private countText(list: ApplicationResponse[]): string {
    const n: Record<string, number> = {};
    for (const r of list) n[r.kind] = (n[r.kind] || 0) + 1;
    return Object.entries(n)
      .map(([k, v]) => `${v} ${k.replace('_', ' ')}`)
      .join(', ');
  }

  private alertOwner(list: ApplicationResponse[]) {
    const rank = (r: ApplicationResponse) => URGENCY.indexOf(r.kind as ResponseKind);
    const top = [...list].sort((a, b) => rank(a) - rank(b) || b.receivedAt.getTime() - a.receivedAt.getTime())[0];
    const who = top.company || top.fromName || top.fromAddress;
    const more = list.length > 1 ? ` And ${list.length - 1} more on the Applications page.` : '';
    this.alerts.raise('employer_reply', `${who} ${KIND_WORDS[top.kind] || 'wrote back'}. Open Employer replies on the Applications page.${more}`, { repeat: 2, intervalSec: 120 });
  }

  /**
   * Applications that can receive answers, newest first. Skipped and failed ones are included but marked not sent:
   * LinkedIn's "application sent" emails show some of them did go out (sent by hand, or the wizard misread the result).
   */
  private async applicationRefs(): Promise<AppRef[]> {
    const rows = await this.appRepo.find({
      where: { status: Not(In([ApplicationStatus.ASSESSED, ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION, ApplicationStatus.PENDING_REVIEW])) },
      order: { appliedAt: 'DESC' },
    });
    return rows.map((a) => ({
      id: a.id,
      company: a.job?.company || '',
      title: a.job?.title || '',
      appliedAt: a.appliedAt ? new Date(a.appliedAt) : null,
      linkedinJobId: a.job?.linkedinJobId || null,
      sent: ![ApplicationStatus.SKIPPED, ApplicationStatus.FAILED].includes(a.status),
    }));
  }

  /**
   * Guardrail 2026-11-10: applicant systems (Workable, Greenhouse...) email "a copy of your application". The resume
   * named there must be this application's PDF: InnovKaro's PDF reached Awesome Motive while the record said
   * otherwise. A mismatch is written on the application and raised to the owner.
   */
  private async auditSubmittedCopy(mail: MailIn, appId: string): Promise<void> {
    const text = mail.text || '';
    if (!/copy of your application|application data for safekeeping|your application (details|summary)/i.test(text)) return;
    const sent = text.match(/Resume:\s*([^\s]+\.(?:pdf|docx?))/i)?.[1];
    if (!sent) return;
    const app = await this.appRepo.findOne({ where: { id: appId } });
    if (!app?.resumePath) return;
    const ours = path.basename(app.resumePath);
    if (sent.toLowerCase() === ours.toLowerCase()) return;
    const note = `Resume check: the employer received "${sent}", not "${ours}" (from the application copy email).`;
    if (!(app.notes || '').includes(note)) {
      app.notes = `${app.notes ? `${app.notes}\n` : ''}${note}`;
      await this.appRepo.save(app);
    }
    this.logger.warn(`${app.job?.company}: ${note}`);
    this.alerts.raise('info', `${app.job?.company || 'An employer'} received the wrong resume: ${sent} instead of ${ours}. Open the application to fix or withdraw it.`, { repeat: 2, intervalSec: 60 });
  }

  /** LinkedIn says a job was applied to but no application exists (applied by hand in the app): record it. */
  private async createFromSent(jobId: string, at: Date, apps: AppRef[]): Promise<AppRef | null> {
    const job = await this.jobRepo.findOne({ where: { linkedinJobId: jobId } });
    if (!job) return null;
    const app = await this.appRepo.save(
      this.appRepo.create({ jobId: job.id, status: ApplicationStatus.APPLIED, appliedAt: at, submissionConfirmed: true, notes: 'Recorded from LinkedIn\'s "your application was sent" email' }),
    );
    if (!job.alreadyApplied) await this.jobRepo.update(job.id, { alreadyApplied: true });
    const ref: AppRef = { id: app.id, company: job.company, title: job.title, appliedAt: at, linkedinJobId: jobId, sent: true };
    apps.unshift(ref);
    return ref;
  }

  /** Classify, match, store, and move the application's status. Returns null when the email is not a response. */
  private async record(mail: MailIn, messageId: string, receivedAt: Date, apps: AppRef[]): Promise<ApplicationResponse | null> {
    const c = classifyMail(mail);
    if (!c) return null;
    let m = matchApplication(c, mail, apps, receivedAt);
    // LinkedIn names the job: it was sent (an employer cannot view or reject an application that was not), so record it.
    if (!m && c.jobId) {
      const created = await this.createFromSent(c.jobId, receivedAt, apps);
      if (created) m = { app: created, how: `LinkedIn job ${c.jobId} (application recorded from the email)` };
    }
    // Unmatched acknowledgements and "sent" notices are noise (other boards, old applications).
    if (!m && (c.kind === 'sent' || c.kind === 'acknowledged')) return null;
    const rec = this.repo.create({
      messageId,
      kind: c.kind,
      applicationId: m?.app.id ?? null,
      matchedBy: m?.how ?? null,
      fromAddress: mail.fromAddress,
      fromName: mail.fromName,
      subject: mail.subject.slice(0, 500),
      snippet: c.snippet,
      body: bodyOf(mail.text),
      company: c.company ?? null,
      title: c.title ?? null,
      actionUrl: c.actionUrl ?? null,
      why: c.why,
      needsOwner: NEEDS_OWNER.includes(c.kind) && Date.now() - receivedAt.getTime() < this.settings().staleDays * 86400000,
      receivedAt,
      statusChange: null,
    });
    if (m) {
      rec.statusChange = await this.applyToApplication(m.app.id, c.kind, receivedAt, m.how.startsWith('LinkedIn job'));
      m.app.sent = true;
      await this.auditSubmittedCopy(mail, m.app.id).catch((err) => this.logger.warn(`Submitted-copy audit failed: ${err.message}`));
    }
    if (!rec.company && m) rec.company = m.app.company;
    // One to-do per LinkedIn thread or assessment link: only the newest message on it stays open.
    if (rec.needsOwner && rec.actionUrl && (await this.repo.count({ where: { actionUrl: rec.actionUrl, receivedAt: MoreThan(receivedAt) } }))) rec.needsOwner = false;
    try {
      const saved = await this.repo.save(rec);
      if (saved.needsOwner && saved.actionUrl) {
        await this.repo
          .createQueryBuilder()
          .update()
          .set({ needsOwner: false })
          .where('"actionUrl" = :u AND "needsOwner" = true AND "receivedAt" < :t', { u: saved.actionUrl, t: saved.receivedAt })
          .execute();
      }
      return saved;
    } catch (err: any) {
      // Same message seen twice in one fetch (Gmail labels): the unique index keeps one.
      if (/duplicate key/i.test(err.message)) return null;
      throw err;
    }
  }

  /**
   * Move the application forward (never back), or to rejected; returns "from -> to" when the status changed.
   * `exact` = matched by LinkedIn job id; only then may an email turn a skipped or failed application into a sent one.
   */
  private async applyToApplication(appId: string, kind: ResponseKind, at: Date, exact: boolean): Promise<string | null> {
    const app = await this.appRepo.findOne({ where: { id: appId } });
    if (!app) return null;
    const before = app.status;
    let changed = false;
    const notSent = [ApplicationStatus.FAILED, ApplicationStatus.SKIPPED].includes(app.status);
    if (notSent && (exact || kind !== 'sent')) {
      // The board said failed or skipped, but the employer has it (LinkedIn's sent email, or the employer answered).
      app.status = ApplicationStatus.APPLIED;
      app.appliedAt = app.appliedAt || at;
      changed = true;
    }
    if (kind === 'sent' && exact && !app.submissionConfirmed) {
      app.submissionConfirmed = true;
      changed = true;
    }
    const target = STATUS_FOR[kind];
    if (target) {
      if (target === ApplicationStatus.REJECTED) {
        if (![ApplicationStatus.REJECTED, ApplicationStatus.OFFER, ApplicationStatus.WITHDRAWN].includes(app.status)) app.status = target;
      } else if (app.status !== ApplicationStatus.REJECTED && (RANK[app.status] ?? 0) < (RANK[target] ?? 0)) {
        app.status = target;
      }
    }
    if (IS_RESPONSE.includes(kind) && (!app.responseAt || new Date(app.responseAt) > at)) {
      app.responseAt = at;
      changed = true;
    }
    if (app.status !== before) changed = true;
    if (!changed) return null;
    await this.appRepo.save(app);
    return app.status !== before ? `${before} -> ${app.status}` : null;
  }

  // -------------------------------------------------------------------- board

  /** Rows for the board with their application joined. */
  private async rows(opts: { all?: boolean; limit?: number } = {}) {
    const qb = this.repo.createQueryBuilder('r').orderBy('r.receivedAt', 'DESC').take(Math.min(opts.limit || 300, 1000));
    if (!opts.all) qb.where('r.kind NOT IN (:...k)', { k: ['sent', 'acknowledged'] });
    const rows = await qb.getMany();
    const ids = [...new Set(rows.map((r) => r.applicationId).filter(Boolean))] as string[];
    const apps = ids.length ? await this.appRepo.find({ where: { id: In(ids) } }) : [];
    const byId = new Map(apps.map((a) => [a.id, a]));
    return rows.map((r) => {
      const a = r.applicationId ? byId.get(r.applicationId) : undefined;
      return {
        ...r,
        appCompany: a?.job?.company ?? null,
        appTitle: a?.job?.title ?? null,
        application: a ? { id: a.id, status: a.status, company: a.job?.company, title: a.job?.title, platform: a.job?.platform, appliedAt: a.appliedAt } : null,
      };
    });
  }

  /** Employer emails grouped into conversations (one card each), open ones first. */
  async conversations(opts: { all?: boolean; limit?: number } = {}) {
    const rows = await this.rows(opts);
    return groupConversations(rows as any[]).map((c: any) => ({
      key: c.key,
      stage: c.stage,
      needsOwner: c.needsOwner,
      closedBy: c.closedBy ? { id: c.closedBy.id, receivedAt: c.closedBy.receivedAt, subject: c.closedBy.subject } : null,
      headline: strip(c.headline),
      application: c.items.find((i: any) => i.application)?.application ?? null,
      items: c.items.map(strip),
    }));
  }

  async list(opts: { all?: boolean; limit?: number } = {}) {
    return (await this.rows(opts)).map(strip);
  }

  /** Closed conversations (a rejection is the newest decisive email) keep no open to-dos. */
  async settle(): Promise<number> {
    const rows = await this.rows({ limit: 1000 });
    const ids = groupConversations(rows as ConvItem[]).flatMap((c) => c.superseded.map((x) => x.id));
    if (!ids.length) return 0;
    await this.repo.update({ id: In(ids) }, { needsOwner: false });
    this.logger.log(`Responses: ${ids.length} to-do(s) closed by a later rejection or test submission on the same conversation`);
    if (!(await this.repo.count({ where: { needsOwner: true } }))) this.alerts.clear('employer_reply');
    return ids.length;
  }

  /** Open conversations: what the owner still has to act on. */
  async openConversations(): Promise<number> {
    const rows = await this.rows({ limit: 1000 });
    return groupConversations(rows as ConvItem[]).filter((c) => c.needsOwner).length;
  }

  /** Done (or undo) for one email, or with thread=true for every email of its conversation. */
  async markHandled(id: string, handled = true, thread = false) {
    let targets = [await this.repo.findOneOrFail({ where: { id } })];
    if (thread) {
      const conv = groupConversations((await this.rows({ limit: 1000 })) as ConvItem[]).find((c) => c.items.some((i) => i.id === id));
      if (conv) targets = await this.repo.find({ where: { id: In(conv.items.map((i) => i.id)) } });
    }
    const changed = targets.filter((r) => r.id === id || (handled ? r.needsOwner : !!r.handledAt));
    for (const r of changed) {
      // Undo reopens only the email the card shows; the others stay settled.
      r.needsOwner = handled ? false : r.id === id && NEEDS_OWNER.includes(r.kind as ResponseKind);
      r.handledAt = handled ? new Date() : null;
    }
    await this.repo.save(changed);
    if (!(await this.repo.count({ where: { needsOwner: true } }))) this.alerts.clear('employer_reply');
    return changed.find((r) => r.id === id);
  }

  /** Judge an email already stored again with the current rules (after a rule fix). Returns what changed. */
  private async rejudge(mail: MailIn, messageId: string, receivedAt: Date): Promise<string | null> {
    const r = await this.repo.findOne({ where: { messageId } });
    if (!r) return null;
    const c = classifyMail(mail);
    const label = `${r.fromName || r.fromAddress}: "${r.subject.slice(0, 60)}"`;
    if (!c) {
      // Matched rows came from strong signals (job ids, company names); only unmatched ones are dropped.
      if (r.applicationId) return null;
      await this.repo.delete({ id: r.id });
      this.ignored.add(messageId);
      return `${label}: ${r.kind} -> not an employer reply (removed)`;
    }
    const before = r.kind;
    r.body = bodyOf(mail.text);
    if (c.kind !== r.kind) {
      r.kind = c.kind;
      r.why = c.why;
      r.snippet = c.snippet;
      r.needsOwner = !r.handledAt && NEEDS_OWNER.includes(c.kind) && Date.now() - receivedAt.getTime() < this.settings().staleDays * 86400000;
      if (r.applicationId) await this.applyToApplication(r.applicationId, c.kind, receivedAt, false);
    }
    await this.repo.save(r);
    return before !== c.kind ? `${label}: ${before} -> ${c.kind}` : null;
  }

  /** The owner links an unmatched email to its application (or fixes a wrong match). */
  async link(id: string, applicationId: string) {
    const r = await this.repo.findOneOrFail({ where: { id } });
    await this.appRepo.findOneOrFail({ where: { id: applicationId } });
    r.applicationId = applicationId;
    r.matchedBy = 'linked by the owner';
    r.statusChange = await this.applyToApplication(applicationId, r.kind as ResponseKind, r.receivedAt, true);
    return this.repo.save(r);
  }
}
