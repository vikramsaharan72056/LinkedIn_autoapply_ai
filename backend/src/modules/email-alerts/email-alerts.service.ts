import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Interval } from '@nestjs/schedule';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { JobAlert, JobAlertStatus } from '../../database/entities/job-alert.entity';
import { Job, JobPlatform } from '../../database/entities/job.entity';
import { SettingsService } from '../settings/settings.service';
import { BrowserService } from '../browser/browser.service';
import { LinkedInJobsService } from '../linkedin/linkedin-jobs.service';
import { AssessmentService } from '../assessment/assessment.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { parseAlertHtml, isAlertSender, looksLikeJobAlert, isExcludedSubject, normalizeLinkedInUrl } from './alert-parser';

export interface EmailAlertsStatus {
  enabled: boolean;
  configured: boolean;
  user?: string;
  host?: string;
  folder: string;
  pollMinutes: number;
  lastCheckAt?: string;
  lastResult?: string;
  checking: boolean;
  processing: boolean;
  nextCheckInSec?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Watches the mailbox for LinkedIn job-alert emails and feeds them into the
 * LinkedIn scan pipeline: open the alert's "See all jobs" link in the connected
 * LinkedIn host, scan the list, then capture any job linked in the email that
 * the scan did not cover.
 */
@Injectable()
export class EmailAlertsService {
  private readonly logger = new Logger(EmailAlertsService.name);
  private lastCheckAt: Date | null = null;
  private lastResult = '';
  private checking = false;
  private processing = false;
  /** Set by the session scheduler: with sessions enabled, the mailbox is only checked inside a session. */
  sessionMode = false;
  sessionActive = false;
  /** Remaining LinkedIn page visits allowed in the current check. */
  /** Failed capture attempts per LinkedIn job id (in-memory; a job is given up after 3). */
  private captureAttempts = new Map<string, number>();

  private detailBudget = 40;

  constructor(
    @InjectRepository(JobAlert) private readonly alertRepo: Repository<JobAlert>,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly configService: ConfigService,
    private readonly settingsService: SettingsService,
    private readonly browserService: BrowserService,
    private readonly linkedInJobs: LinkedInJobsService,
    private readonly assessmentService: AssessmentService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  // ------------------------------------------------------------------ config

  private creds() {
    return {
      host: this.configService.get<string>('EMAIL_IMAP_HOST') || 'imap.gmail.com',
      port: parseInt(this.configService.get<string>('EMAIL_IMAP_PORT') || '993', 10),
      user: this.configService.get<string>('EMAIL_USER') || '',
      pass: this.configService.get<string>('EMAIL_APP_PASSWORD') || '',
    };
  }

  isConfigured(): boolean {
    const c = this.creds();
    return !!(c.user && c.pass);
  }

  status(): EmailAlertsStatus {
    const s = this.settingsService.getRaw().emailAlerts;
    const c = this.creds();
    const next = this.lastCheckAt ? Math.max(0, Math.round((this.lastCheckAt.getTime() + s.pollMinutes * 60000 - Date.now()) / 1000)) : 0;
    return {
      enabled: s.enabled,
      configured: this.isConfigured(),
      user: c.user ? c.user.replace(/^(.{3}).*(@.*)$/, '$1***$2') : undefined,
      host: c.host,
      folder: s.folder,
      pollMinutes: s.pollMinutes,
      lastCheckAt: this.lastCheckAt?.toISOString(),
      lastResult: this.lastResult,
      checking: this.checking,
      processing: this.processing,
      nextCheckInSec: s.enabled ? next : undefined,
    };
  }

  /**
   * IMAP client with an error listener attached. Without one, a dropped socket (Gmail resets idle
   * connections) makes ImapFlow emit an unhandled 'error' event, which crashes the whole backend.
   */
  private newClient(c: { host: string; port: number; user: string; pass: string }): ImapFlow {
    const client = new ImapFlow({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.pass }, logger: false });
    client.on('error', (err: any) => this.logger.warn(`IMAP connection error: ${err?.message || err}`));
    client.on('close', () => undefined);
    return client;
  }

  private emit(stage: string, status: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString(), ...extra });
    this.eventsGateway.server?.emit('email:status', { stage, status, ...extra });
  }

  // --------------------------------------------------------------- scheduler

  @Interval(60_000)
  async tick(): Promise<void> {
    const s = this.settingsService.getRaw().emailAlerts;
    if (!s.enabled || !this.isConfigured() || this.checking || this.processing) return;
    if (this.sessionMode && !this.sessionActive) return;
    const due = !this.lastCheckAt || Date.now() - this.lastCheckAt.getTime() >= s.pollMinutes * 60000;
    if (!due) return;
    try {
      await this.checkNow();
    } catch (err: any) {
      this.logger.warn(`Scheduled mailbox check failed: ${err.message}`);
    }
  }

  // ------------------------------------------------------------------ IMAP

  /** Fetch new alert emails, store them, and process each one. */
  async checkNow(): Promise<{ newAlerts: number; processed: number; errors: string[] }> {
    if (this.checking || this.processing) throw new Error('A mailbox check is already running; wait for it to finish');
    if (!this.isConfigured()) {
      throw new Error('Mailbox not configured. Set EMAIL_USER and EMAIL_APP_PASSWORD in backend/.env (Gmail: use an App Password).');
    }
    this.checking = true;
    const s = this.settingsService.getRaw().emailAlerts;
    const c = this.creds();
    const errors: string[] = [];
    const found: JobAlert[] = [];
    try {
      this.emit('email_check', `Checking ${c.user} for LinkedIn job alerts...`);
      const client = this.newClient(c);
      await client.connect();
      try {
        const lock = await client.getMailboxLock(s.folder || 'INBOX');
        try {
          // First run: look back `lookbackDays`. Later runs: only the last `recentWindowMinutes`.
          // IMAP SINCE has day granularity, so fetch from the start of that day and filter by
          // the envelope date client-side. Read/unread does not matter; messageId dedupes.
          // Every run reads the last lookbackDays; messageId skips alerts already stored. A "last recentWindowMinutes"
          // window dropped ~13 of the ~15 daily alerts (checks run only inside sessions and the laptop sleeps, 1-9 Nov 2026).
          const firstRun = !this.lastCheckAt && (await this.alertRepo.count()) === 0;
          const cutoff = new Date(Date.now() - s.lookbackDays * 86400000);
          const sinceDay = new Date(cutoff);
          sinceDay.setHours(0, 0, 0, 0);
          const uids = (await client.search({ since: sinceDay }, { uid: true })) || [];
          this.logger.log(`${uids.length} emails since ${sinceDay.toISOString().slice(0, 10)}; window cutoff ${cutoff.toISOString()} (${firstRun ? 'first run' : 'recent window'})`);
          const toMark: number[] = [];
          for (const uid of uids) {
            const head = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
            const env = head ? head.envelope : undefined;
            if (!env) continue;
            const from = env.from?.map((a) => `${a.name || ''} <${a.address || ''}>`).join(', ') || '';
            const subject = env.subject || '';
            if (isExcludedSubject(subject)) continue; // "your application was sent", interview mails, etc.
            if (!isAlertSender(from, s.senders) && !looksLikeJobAlert(subject, from)) continue;
            const envDate = env.date ? new Date(env.date as any) : new Date();
            if (envDate < cutoff) continue;
            const messageId = env?.messageId || `uid-${uid}-${envDate.toISOString()}`;
            if (await this.alertRepo.findOne({ where: { messageId } })) {
              toMark.push(uid);
              continue;
            }
            const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const parsed = await simpleParser(msg.source);
            const html = typeof parsed.html === 'string' ? parsed.html : '';
            const result = parseAlertHtml(html, parsed.text || '');
            // Rule: take only the first N jobs of each alert email (N = emailAlerts.maxJobsPerAlert, currently 1).
            // The first link is the top listing LinkedIn chose for the alert.
            const perAlert = Math.max(1, s.maxJobsPerAlert || 1);
            if (result.jobIds.length > perAlert) {
              const keep = result.jobIds.slice(0, perAlert);
              this.emit('email_alert', `Alert "${subject}" lists ${result.jobIds.length} jobs; keeping the first ${perAlert}.`);
              result.jobIds = keep;
            }
            const alert = this.alertRepo.create({
              messageId,
              subject,
              sender: from,
              receivedAt: envDate,
              seeAllUrl: result.seeAllUrls[0] || undefined,
              jobIds: result.jobIds,
              jobsMeta: this.toMeta(result),
              status: JobAlertStatus.NEW,
            });
            found.push(await this.alertRepo.save(alert));
            toMark.push(uid);
            // List the jobs right away, like a LinkedIn scan does; details are filled in when processed.
            const stubs = await this.createJobStubs(result);
            this.emit('email_alert', `Alert: "${subject}" (${result.jobIds.length} job links, ${stubs} new listed${result.seeAllUrls.length ? ', see-all link' : ''})`);
            this.eventsGateway.server?.emit('jobs:scanned', { source: 'email' });
          }
          if (s.markSeen && toMark.length) {
            await client.messageFlagsAdd(toMark, ['\\Seen'], { uid: true }).catch(() => undefined);
          }
        } finally {
          lock.release();
        }
      } finally {
        await client.logout().catch(() => undefined);
      }
    } catch (err: any) {
      this.lastResult = `Mailbox error: ${err.message}`;
      this.checking = false;
      this.lastCheckAt = new Date();
      throw new Error(this.lastResult);
    }
    this.lastCheckAt = new Date();
    this.checking = false;

    // Process new alerts plus any that were waiting for a browser, newest first,
    // within a per-check budget of LinkedIn page visits so we never hammer LinkedIn.
    const pending = await this.alertRepo.find({ where: { status: In([JobAlertStatus.NEW, JobAlertStatus.PENDING_BROWSER]) }, order: { receivedAt: 'DESC' } });
    let processed = 0;
    this.detailBudget = Math.max(1, s.maxDetailsPerCheck || 40);
    for (const alert of pending) {
      if (this.detailBudget <= 0 || this.browserService.yieldRequested) break;
      try {
        const r = await this.processAlert(alert.id);
        if (r.status === JobAlertStatus.PROCESSED) processed++;
      } catch (err: any) {
        errors.push(`${alert.subject}: ${err.message}`);
      }
    }
    // Stubs from earlier alerts whose page could not be read yet: retry them with the remaining budget.
    let retried = 0;
    const viewFree = !this.browserService.busy || this.browserService.busy === 'email-alerts';
    if (s.captureLinkedJobs && this.detailBudget > 0 && !this.browserService.yieldRequested && viewFree) {
      // Hold the LinkedIn view while retrying, otherwise Autopilot's scans navigate it under us.
      this.browserService.acquire('email-alerts');
      this.processing = true;
      try {
        const stubs = await this.jobRepo.find({ where: { source: In(['email', 'whatsapp']), jdText: '', isClosed: false }, order: { scrapedAt: 'DESC' }, take: this.detailBudget });
        for (const stub of stubs) {
          if (this.detailBudget <= 0 || this.browserService.yieldRequested) break;
          if (!stub.linkedinJobId) continue;
          this.detailBudget--;
          retried++;
          await this.captureJobById(stub.linkedinJobId);
        }
      } finally {
        this.processing = false;
        this.browserService.release('email-alerts');
      }
      if (retried) this.logger.log(`Retried ${retried} stub(s) awaiting details`);
    }
    const stubsLeft = await this.jobRepo.count({ where: { source: In(['email', 'whatsapp']), jdText: '', isClosed: false } });
    this.lastResult = `${found.length} new alert(s), ${processed} processed${stubsLeft ? `, ${stubsLeft} job(s) still awaiting details` : ''}${errors.length ? `, ${errors.length} error(s)` : ''}`;
    this.emit('email_done', this.lastResult);
    this.eventsGateway.server?.emit('email:alerts', { newAlerts: found.length, processed });
    return { newAlerts: found.length, processed, errors };
  }

  /**
   * Re-create job stubs for every stored alert that still has links without a
   * Job row (e.g. alerts fetched before stub creation existed, or after a crash).
   */
  async rebuildStubs(): Promise<{ alerts: number; created: number; updated: number; refetched: number }> {
    const alerts = await this.alertRepo.find({ order: { receivedAt: 'DESC' } });
    let created = 0;
    let updated = 0;
    let refetched = 0;

    // Alerts stored before titles were persisted: re-read the email over IMAP.
    const missingMeta = alerts.filter((a) => a.jobIds?.length && !a.jobsMeta && a.messageId && !a.messageId.startsWith('uid-'));
    if (missingMeta.length && this.isConfigured()) {
      const c = this.creds();
      const client = this.newClient(c);
      try {
        await client.connect();
        const lock = await client.getMailboxLock(this.settingsService.getRaw().emailAlerts.folder || 'INBOX');
        try {
          for (const a of missingMeta) {
            try {
              const uids = (await client.search({ header: { 'message-id': a.messageId } }, { uid: true })) || [];
              if (!uids.length) continue;
              const msg = await client.fetchOne(String(uids[0]), { source: true }, { uid: true });
              if (!msg || !msg.source) continue;
              const parsed = await simpleParser(msg.source);
              const result = parseAlertHtml(typeof parsed.html === 'string' ? parsed.html : '', parsed.text || '');
              a.jobsMeta = this.toMeta(result);
              if (!a.seeAllUrl && result.seeAllUrls[0]) a.seeAllUrl = result.seeAllUrls[0];
              await this.alertRepo.save(a);
              refetched++;
            } catch (err: any) {
              this.logger.warn(`Re-fetch failed for "${a.subject}": ${err.message}`);
            }
          }
        } finally {
          lock.release();
        }
      } catch (err: any) {
        this.logger.warn(`IMAP re-fetch unavailable: ${err.message}`);
      } finally {
        await client.logout().catch(() => undefined);
      }
    }

    for (const a of alerts) {
      if (!a.jobIds?.length) continue;
      const meta = a.jobsMeta || {};
      const titles: Record<string, string> = {};
      const m: Record<string, { company?: string; location?: string }> = {};
      for (const [id, v] of Object.entries(meta)) {
        if (v.title) titles[id] = v.title;
        m[id] = { company: v.company, location: v.location };
      }
      created += await this.createJobStubs({ jobIds: a.jobIds, titles, meta: m }, a.subject);
      // Upgrade placeholder rows created earlier.
      for (const id of a.jobIds) {
        const v = meta[id];
        if (!v?.title && !v?.company) continue;
        const job = await this.jobRepo.findOne({ where: { linkedinJobId: id } });
        // Only stubs (no description yet) are overwritten from the email text.
        if (!job || (job.jdText && job.jdText.length > 50)) continue;
        let changed = false;
        if (v.title && job.title !== v.title) {
          job.title = v.title;
          changed = true;
        }
        if (v.company && job.company !== v.company) {
          job.company = v.company;
          changed = true;
        }
        if ((v.location || '') !== (job.location || '')) {
          job.location = v.location || '';
          changed = true;
        }
        if (changed) {
          await this.jobRepo.save(job);
          updated++;
        }
      }
    }
    this.eventsGateway.server?.emit('jobs:scanned', { source: 'email' });
    return { alerts: alerts.length, created, updated, refetched };
  }

  private toMeta(result: { jobIds: string[]; titles: Record<string, string>; meta: Record<string, { company?: string; location?: string }> }) {
    const out: Record<string, { title?: string; company?: string; location?: string }> = {};
    for (const id of result.jobIds) out[id] = { title: result.titles[id], ...(result.meta[id] || {}) };
    return out;
  }

  /** Create Job rows for jobs linked in an email so they appear in the list immediately. */
  private async createJobStubs(
    parsed: { jobIds: string[]; titles: Record<string, string>; meta: Record<string, { company?: string; location?: string }> },
    alertSubject = '',
  ): Promise<number> {
    let created = 0;
    for (const id of parsed.jobIds) {
      const url = `https://www.linkedin.com/jobs/view/${id}/`;
      try {
        const existing = await this.jobRepo.findOne({ where: [{ linkedinJobId: id }, { url }] });
        if (existing) continue;
        const m = parsed.meta[id] || {};
        // Alert subjects look like "Full Stack AI Engineer at Cube: 5 new jobs" - use as a hint.
        const hint = alertSubject.match(/^(.+?)\s+at\s+(.+?)(?::|$)/i);
        await this.jobRepo.save(
          this.jobRepo.create({
            url,
            applyUrl: url,
            linkedinJobId: id,
            platform: JobPlatform.LINKEDIN,
            source: 'email',
            title: parsed.titles[id] || (hint ? `${hint[1]} (from alert)` : 'Job from email alert'),
            company: m.company || (hint ? hint[2] : 'Unknown Company'),
            location: m.location || '',
            jdText: '',
            isEasyApply: false,
            preScoreReasons: ['Details not loaded yet'],
          }),
        );
        created++;
      } catch (err: any) {
        this.logger.warn(`Could not create stub for job ${id}: ${err.message}`);
      }
    }
    return created;
  }

  // -------------------------------------------------------------- processing

  /** Open the alert in the LinkedIn host, scan, and capture linked jobs. */
  /**
   * Visit one job page and save it (title, description, Easy Apply, pre-score). After three failed
   * visits the job is marked closed so it stops showing as "awaiting details".
   */
  private async captureJobById(id: string): Promise<Job | null> {
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      await page.goto(`https://www.linkedin.com/jobs/view/${id}/`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(1800 + Math.random() * 1200);
      const job = await this.linkedInJobs.captureActiveJob();
      this.captureAttempts.delete(id);
      this.emit('email_captured', `Captured ${job.title} @ ${job.company} (pre-score ${job.preScore}${job.isEasyApply ? ', Easy Apply' : ''})`);
      return job;
    } catch (err: any) {
      // A broken connection to the LinkedIn view says nothing about the job: do not count it toward giving up.
      if (/has been closed|No LinkedIn host|no open window|not connected|ECONNREFUSED/i.test(err.message || '')) {
        this.logger.warn(`Could not capture job ${id}: LinkedIn view unavailable (${String(err.message).split('\n')[0]})`);
        return null;
      }
      const n = (this.captureAttempts.get(id) ?? 0) + 1;
      this.captureAttempts.set(id, n);
      this.logger.warn(`Could not capture job ${id} (attempt ${n}): ${err.message}`);
      if (n >= 3) {
        const stub = await this.jobRepo.findOne({ where: { linkedinJobId: id } });
        if (stub && (!stub.jdText || stub.jdText.length <= 50)) {
          stub.isClosed = true;
          stub.preScore = 0;
          stub.filterReason = `Job page could not be read after ${n} attempts (removed or unavailable)`;
          await this.jobRepo.save(stub);
          this.emit('email_gave_up', `Giving up on job ${id}: ${stub.title || 'untitled'} (page unreadable after ${n} attempts)`);
        }
        this.captureAttempts.delete(id);
      }
      return null;
    }
  }

  async processAlert(alertId: string): Promise<JobAlert> {
    const alert = await this.alertRepo.findOneOrFail({ where: { id: alertId } });
    if (this.processing) throw new Error('Another alert is being processed');
    const s = this.settingsService.getRaw().emailAlerts;
    // Never steal the LinkedIn view from a running Easy Apply or a user-triggered scan.
    if (this.browserService.busy && this.browserService.busy !== 'email-alerts') {
      alert.status = JobAlertStatus.PENDING_BROWSER;
      alert.error = `LinkedIn view busy (${this.browserService.busy}); will retry on the next check`;
      return this.alertRepo.save(alert);
    }
    this.processing = true;
    this.browserService.acquire('email-alerts');
    try {
      const status = await this.browserService.status();
      if (!status.connected) {
        alert.status = JobAlertStatus.PENDING_BROWSER;
        alert.error = 'LinkedIn host not connected; will retry on the next check';
        return this.alertRepo.save(alert);
      }

      let jobsFound = 0;
      const seen = new Set<string>();

      // The email usually lists the jobs already; the "See all jobs" scan is only needed
      // when it does not (or when explicitly enabled).
      const wantScan = s.autoScan && alert.seeAllUrl && (alert.jobIds.length === 0 || s.scanSeeAllWhenLinksPresent);
      if (wantScan && this.detailBudget > 0) {
        this.emit('email_open', `Opening alert search in LinkedIn: ${alert.seeAllUrl}`);
        const page = await this.browserService.getOrOpenLinkedInPage(alert.seeAllUrl);
        if (!page.url().startsWith(normalizeLinkedInUrl(alert.seeAllUrl).split('?')[0])) {
          await page.goto(alert.seeAllUrl, { waitUntil: 'domcontentloaded' });
        }
        await sleep(2500);
        const scan = await this.linkedInJobs.scanJobList({ maxJobs: Math.min(s.maxJobsPerAlert, this.detailBudget), skipApplied: true, onlyEasyApply: true });
        this.detailBudget -= scan.scanned;
        jobsFound += scan.saved;
        for (const j of scan.jobs) if (j.linkedinJobId) seen.add(j.linkedinJobId);
        this.emit('email_scanned', `Scanned ${scan.saved} jobs from "${alert.subject}"`);
      }

      if (s.captureLinkedJobs && alert.jobIds.length) {
        // Jobs that already have a description do not need another visit; email stubs do.
        const known = await this.jobRepo.find({ where: { linkedinJobId: In(alert.jobIds) }, select: ['linkedinJobId', 'jdText'] });
        for (const k of known) if (k.jdText && k.jdText.length > 50) seen.add(k.linkedinJobId);
        const missing = alert.jobIds.filter((id) => !seen.has(id)).slice(0, s.maxJobsPerAlert);
        let deferred = 0;
        for (const id of missing) {
          if (this.detailBudget <= 0 || this.browserService.yieldRequested) {
            deferred++;
            continue;
          }
          this.detailBudget--;
          const job = await this.captureJobById(id);
          if (job) {
            jobsFound++;
            seen.add(id);
          }
        }
        if (deferred > 0) {
          // Budget exhausted: keep the alert pending so the next check finishes it.
          alert.jobsFound = jobsFound;
          alert.status = JobAlertStatus.PENDING_BROWSER;
          alert.error = `${deferred} job(s) deferred to the next check (per-check limit)`;
          return await this.alertRepo.save(alert);
        }
      }

      if (s.autoQueueMinPreScore > 0 && seen.size) {
        const candidates = await this.jobRepo.find({ where: { linkedinJobId: In([...seen]) } });
        const ids = candidates.filter((j) => (j.preScore ?? 0) >= s.autoQueueMinPreScore && j.isEasyApply && !j.alreadyApplied && j.assessmentStatus === 'none').map((j) => j.id);
        if (ids.length) {
          await this.assessmentService.queueForAssessment(ids);
          this.emit('email_queued', `Queued ${ids.length} job(s) for Claude Desktop`);
        }
      }

      alert.jobsFound = jobsFound;
      alert.status = JobAlertStatus.PROCESSED;
      alert.error = null as any;
      alert.processedAt = new Date();
      return await this.alertRepo.save(alert);
    } catch (err: any) {
      alert.status = JobAlertStatus.FAILED;
      alert.error = err.message;
      await this.alertRepo.save(alert);
      throw err;
    } finally {
      this.processing = false;
      this.browserService.release('email-alerts');
    }
  }

  list(limit = 30): Promise<JobAlert[]> {
    return this.alertRepo.find({ order: { receivedAt: 'DESC' }, take: limit });
  }

  async retry(alertId: string): Promise<JobAlert> {
    const alert = await this.alertRepo.findOneOrFail({ where: { id: alertId } });
    alert.status = JobAlertStatus.NEW;
    await this.alertRepo.save(alert);
    return this.processAlert(alertId);
  }

  /** Test the IMAP login without processing anything. */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.isConfigured()) return { ok: false, message: 'EMAIL_USER / EMAIL_APP_PASSWORD not set in backend/.env' };
    const c = this.creds();
    const client = this.newClient(c);
    try {
      await client.connect();
      const box = await client.mailboxOpen(this.settingsService.getRaw().emailAlerts.folder || 'INBOX');
      await client.logout();
      return { ok: true, message: `Connected to ${c.host} as ${c.user}; ${box.exists} messages in ${box.path}` };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  }
}
