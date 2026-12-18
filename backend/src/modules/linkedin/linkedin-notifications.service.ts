import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Page } from 'playwright';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Job } from '../../database/entities/job.entity';
import { BrowserService } from '../browser/browser.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { LinkedInJobsService } from './linkedin-jobs.service';

export interface NotificationScanResult {
  toastsSeen: number;
  pageItems: number;
  jobIdsFound: number;
  newJobs: number;
  saved: number;
  jobs: Job[];
  warnings: string[];
}

interface NotificationItem {
  /** Stable key so the same notification is not processed twice. */
  key: string;
  text: string;
  ids: string[];
  at?: string;
  origin: 'toast' | 'page';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

const LINKEDIN_AUMID_RE = /linkedinforwindows/i;
const JOB_LIST_RE = /originToLandingJobPostings(?:%3D|=)([\d%2C,]+)/i;
const JOB_VIEW_RE = /\/jobs\/view\/(\d+)/;

/** FILETIME (100ns since 1601) -> Date */
const fromFileTime = (t: number | bigint): Date => new Date(Number(t) / 10000 - 11644473600000);

/**
 * LinkedIn notifications ("X's connection is hiring for ...", "Software Engineer at Y and 2 other
 * recommendations") link to job postings. Two sources:
 *  - the Windows notification database (toasts the LinkedIn app showed on this PC), no browser needed;
 *  - the app's own Notifications page, which keeps history (needs the LinkedIn view).
 * Every job id found is imported like a scanned job (source 'notification') and pre-scored.
 */
@Injectable()
export class LinkedInNotificationsService {
  private readonly logger = new Logger(LinkedInNotificationsService.name);
  private running = false;
  lastRunAt: Date | null = null;
  lastPageScanAt: Date | null = null;
  lastSummary = '';
  progress: { toastsSeen: number; pageItems: number; jobIdsFound: number; newJobs: number; saved: number } | null = null;

  private readonly historyPath = path.resolve(process.cwd(), 'data', 'notifications.json');
  private history: { seen: Record<string, string>; lastPageScanAt?: string } = { seen: {} };

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browserService: BrowserService,
    private readonly eventsGateway: EventsGateway,
    private readonly linkedInJobs: LinkedInJobsService,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  status() {
    this.loadHistory();
    return {
      running: this.running,
      progress: this.progress,
      lastRunAt: this.lastRunAt,
      lastPageScanAt: this.history.lastPageScanAt || null,
      lastSummary: this.lastSummary,
      notificationsSeen: Object.keys(this.history.seen).length,
      toastDbAvailable: fs.existsSync(this.toastDbPath()),
    };
  }

  private emit(stage: string, status: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString(), ...extra });
  }

  // ------------------------------------------------------------------ history

  private loadHistory(): void {
    try {
      if (fs.existsSync(this.historyPath)) this.history = JSON.parse(fs.readFileSync(this.historyPath, 'utf8')) || { seen: {} };
      if (!this.history.seen) this.history.seen = {};
    } catch (err: any) {
      this.logger.warn(`Could not read ${this.historyPath}: ${err.message}`);
      this.history = { seen: {} };
    }
  }

  private saveHistory(): void {
    try {
      fs.mkdirSync(path.dirname(this.historyPath), { recursive: true });
      fs.writeFileSync(this.historyPath, JSON.stringify(this.history, null, 2));
    } catch (err: any) {
      this.logger.warn(`Could not write ${this.historyPath}: ${err.message}`);
    }
  }

  // ------------------------------------------------------------------ scan

  /**
   * @param opts.usePage also open the app's Notifications page (needs the LinkedIn view; slower, more history)
   * @param opts.maxJobs cap on job pages visited this run
   */
  async scan(opts: { usePage?: boolean; maxJobs?: number } = {}): Promise<NotificationScanResult> {
    if (this.running) throw new Error('A notifications scan is already running');
    const maxJobs = Math.max(1, opts.maxJobs ?? 30);
    const result: NotificationScanResult = { toastsSeen: 0, pageItems: 0, jobIdsFound: 0, newJobs: 0, saved: 0, jobs: [], warnings: [] };
    this.running = true;
    this.progress = result;
    this.loadHistory();
    let holdingView = false;
    try {
      const items: NotificationItem[] = [];

      // 1. Windows toasts (no browser needed).
      try {
        const toasts = await this.readToasts();
        result.toastsSeen = toasts.length;
        items.push(...toasts);
      } catch (err: any) {
        result.warnings.push(`Toast database: ${String(err.message).slice(0, 140)}`);
      }

      // 2. The app's Notifications page.
      const viewFree = !this.browserService.busy || this.browserService.busy === 'notifications';
      if (opts.usePage && viewFree) {
        this.browserService.acquire('notifications');
        holdingView = true;
        try {
          const page = await this.browserService.getOrOpenLinkedInPage('https://www.linkedin.com/notifications/');
          const pageItems = await this.readPage(page);
          result.pageItems = pageItems.length;
          items.push(...pageItems);
          this.history.lastPageScanAt = new Date().toISOString();
          this.lastPageScanAt = new Date();
        } catch (err: any) {
          result.warnings.push(`Notifications page: ${String(err.message).slice(0, 140)}`);
        }
      } else if (opts.usePage && !viewFree) {
        result.warnings.push(`Notifications page skipped: LinkedIn view is busy (${this.browserService.busy})`);
      }

      // 3. New job ids only.
      const fresh = items.filter((it) => !this.history.seen[it.key]);
      const ids: string[] = [];
      for (const it of fresh) for (const id of it.ids) if (!ids.includes(id)) ids.push(id);
      result.jobIdsFound = ids.length;
      const known = ids.length ? await this.jobRepo.find({ where: { linkedinJobId: In(ids) }, select: ['linkedinJobId'] }) : [];
      const knownIds = new Set(known.map((k) => k.linkedinJobId));
      const newIds = ids.filter((id) => !knownIds.has(id));
      result.newJobs = newIds.length;
      if (fresh.length) {
        this.emit('notifications_found', `${fresh.length} new job notification(s): ${fresh.map((f) => f.text.slice(0, 70)).join(' | ').slice(0, 300)}`);
      }

      // 4. Import the new jobs (needs the view).
      const handled = new Set<string>(knownIds);
      if (newIds.length) {
        if (!holdingView) {
          const free = !this.browserService.busy || this.browserService.busy === 'notifications';
          if (!free) {
            result.warnings.push(`Import deferred: LinkedIn view is busy (${this.browserService.busy})`);
            // Keep the notifications unprocessed so the next run imports them.
            this.finish(result, []);
            return result;
          }
          this.browserService.acquire('notifications');
          holdingView = true;
        }
        const page = await this.browserService.getOrOpenLinkedInPage();
        for (const id of newIds.slice(0, maxJobs)) {
          if (this.browserService.yieldRequested) {
            result.warnings.push('Stopped early: the LinkedIn view was needed for an application.');
            break;
          }
          try {
            const job = await this.captureJob(page, id);
            handled.add(id);
            if (job.source === 'scan') {
              job.source = 'notification';
              await this.jobRepo.save(job);
            }
            result.saved++;
            result.jobs.push(job);
            this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
            this.emit('notification_job', `Saved ${job.title} @ ${job.company} (pre-score ${job.preScore ?? '-'}${job.isEasyApply ? ', Easy Apply' : ''})`);
          } catch (err: any) {
            handled.add(id); // do not retry a page that cannot be read
            result.warnings.push(`Job ${id}: ${String(err.message).slice(0, 120)}`);
          }
          await jitter(1200, 2500);
        }
      }

      // Notifications whose ids were all handled are done; the rest wait for the next run (cap or stop).
      this.finish(result, fresh.filter((it) => it.ids.every((id) => handled.has(id))));
      return result;
    } finally {
      if (holdingView) this.browserService.release('notifications');
      this.lastRunAt = new Date();
      this.running = false;
    }
  }

  private finish(result: NotificationScanResult, processed: NotificationItem[]): void {
    const now = new Date().toISOString();
    for (const it of processed) this.history.seen[it.key] = now;
    // Keep the history bounded.
    const keys = Object.keys(this.history.seen);
    if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete this.history.seen[k];
    this.saveHistory();
    this.lastSummary = `${result.toastsSeen} toast(s), ${result.pageItems} page item(s), ${result.jobIdsFound} job id(s), ${result.saved} new job(s) saved`;
    this.emit('notifications_done', `Notifications scan done: ${this.lastSummary}`);
  }

  // ------------------------------------------------------------------ sources

  private toastDbPath(): string {
    return path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
  }

  /** LinkedIn toasts from the Windows notification platform database (copied first; the live file is locked). */
  private async readToasts(): Promise<NotificationItem[]> {
    const src = this.toastDbPath();
    if (!fs.existsSync(src)) return [];
    let sqlite: any;
    try {
      // Built into Node >= 22.13 / 24; loaded lazily so the backend still starts without it.
      sqlite = (eval('require') as NodeRequire)('node:sqlite');
    } catch {
      this.logger.warn('node:sqlite is not available in this Node version; toast notifications are skipped');
      return [];
    }
    const tmp = path.join(os.tmpdir(), `autoapply-wpn-${process.pid}-${Date.now()}.db`);
    fs.copyFileSync(src, tmp);
    if (fs.existsSync(`${src}-wal`)) fs.copyFileSync(`${src}-wal`, `${tmp}-wal`);
    const db = new sqlite.DatabaseSync(tmp, { readOnly: true });
    try {
      const handlers: any[] = db.prepare('select RecordId, PrimaryId from NotificationHandler').all();
      const handlerIds = handlers.filter((h) => LINKEDIN_AUMID_RE.test(String(h.PrimaryId))).map((h) => h.RecordId);
      if (!handlerIds.length) return [];
      const rows: any[] = db
        .prepare(`select cast(Id as text) as Id, Payload, cast(ArrivalTime as text) as ArrivalTime from Notification where Type = 'toast' and HandlerId in (${handlerIds.map(() => '?').join(',')}) order by ArrivalTime desc`)
        .all(...handlerIds);
      const out: NotificationItem[] = [];
      for (const r of rows) {
        const xml = Buffer.from(r.Payload || '').toString('utf8');
        const texts = Array.from(xml.matchAll(/<text[^>]*>(.*?)<\/text>/gs)).map((m) => this.decodeXml(m[1].replace(/<[^>]+>/g, '')).trim());
        const launch = this.decodeXml((xml.match(/launch='([^']*)'|launch="([^"]*)"/) || [])[1] || (xml.match(/launch="([^"]*)"/) || [])[1] || '');
        const ids = this.jobIdsFromUrl(launch);
        if (!ids.length) continue;
        out.push({
          key: `toast:${r.Id}`,
          text: texts.filter((t) => t && t !== 'LinkedIn').join(' / '),
          ids,
          at: r.ArrivalTime ? fromFileTime(Number(r.ArrivalTime)).toISOString() : undefined,
          origin: 'toast',
        });
      }
      return out;
    } finally {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** Job links on the app's Notifications page. */
  private async readPage(page: Page): Promise<NotificationItem[]> {
    if (!/linkedin\.com\/notifications/.test(page.url())) {
      await page.goto('https://www.linkedin.com/notifications/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    }
    const start = Date.now();
    while (Date.now() - start < 20000 && !/linkedin\.com\/notifications/.test(page.url())) await sleep(500);
    await sleep(2500);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1500).catch(() => undefined);
      await sleep(700);
    }
    const raw: { href: string; text: string }[] = await page
      .evaluate(() => {
        const out: { href: string; text: string }[] = [];
        document.querySelectorAll<HTMLAnchorElement>('a[href*="originToLandingJobPostings"], a[href*="/jobs/view/"]').forEach((a) => {
          const item = a.closest('article, li, [role="listitem"], [data-finite-scroll-hotkey-item]') || a;
          out.push({ href: a.href, text: (item.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200) });
        });
        return out;
      })
      .catch(() => []);
    const out: NotificationItem[] = [];
    const seen = new Set<string>();
    for (const r of raw) {
      const ids = this.jobIdsFromUrl(r.href);
      if (!ids.length) continue;
      const key = `page:${ids.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, text: r.text, ids, origin: 'page' });
    }
    return out;
  }

  // ------------------------------------------------------------------ helpers

  private jobIdsFromUrl(url: string): string[] {
    const ids: string[] = [];
    const list = url.match(JOB_LIST_RE);
    if (list) {
      let v = list[1];
      try {
        v = decodeURIComponent(v);
      } catch {
        /* keep raw */
      }
      for (const id of v.split(',')) if (/^\d{6,}$/.test(id) && !ids.includes(id)) ids.push(id);
    }
    const view = url.match(JOB_VIEW_RE);
    if (view && !ids.includes(view[1])) ids.push(view[1]);
    return ids;
  }

  private decodeXml(s: string): string {
    return s
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;|&#39;/g, "'");
  }

  private async captureJob(page: Page, id: string): Promise<Job> {
    let lastErr: any = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.goto(`https://www.linkedin.com/jobs/view/${id}/`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      const start = Date.now();
      while (Date.now() - start < 20000 && !page.url().includes(`/jobs/view/${id}`)) await sleep(500);
      await jitter(1500, 2500);
      try {
        return await this.linkedInJobs.captureActiveJob();
      } catch (err: any) {
        lastErr = err;
        await sleep(2500);
      }
    }
    throw lastErr || new Error('capture failed');
  }
}
