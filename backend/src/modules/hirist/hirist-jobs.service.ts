import { parseAppliedJobs, postedAtFrom, statusKind, titleKey, AppliedRow } from './hirist-insights';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Page } from 'playwright';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { preScore } from '../linkedin/prescore';
import { guardPosting, guardSummary } from '../assessment/posting-guard';
import { HiristBrowserService, HIRIST_BASE } from './hirist-browser.service';

export interface HiristListedJob {
  id: string;
  url: string;
  title: string;
  company: string;
  expText: string;
  salaryRaw: string;
  location: string;
  postedText: string;
  skills: string[];
}

/** What one job page says (schema.org JobPosting block first, page text as fallback). */
export interface HiristJobInfo {
  url: string;
  title: string;
  company: string;
  description: string;
  location: string;
  expText: string;
  salaryRaw: string;
  postedText: string;
  recruiter: string;
  jobCode: string;
  thirdParty: boolean;
  skills: string[];
  isRemote: boolean;
  applied: boolean;
  canApply: boolean;
  closed: boolean;
}

export interface HiristScanResult {
  pagesScanned: number;
  seen: number;
  saved: number;
  detailed: number;
  jobs: Job[];
  warnings: string[];
  /** Applied Jobs page read after the scan: status changes recruiters made (viewed, downloaded, shortlisted, not suitable). */
  applied?: AppliedSync;
}

export interface AppliedChange {
  applicationId: string;
  company: string;
  title: string;
  status: string;
  kind: 'viewed' | 'downloaded' | 'shortlisted' | 'rejected';
  recruiter: string;
}

export interface AppliedSync {
  rows: number;
  matched: number;
  opened: number;
  changes: AppliedChange[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

/** "today", "yesterday", "5 hours ago", "2 days ago", "1 week ago" -> days (99 when unknown). */
export function postedDays(posted: string): number {
  const p = (posted || '').toLowerCase().trim();
  if (!p) return 99;
  if (/today|just now|hour|minute/.test(p)) return 0;
  if (/yesterday/.test(p)) return 1;
  const m = p.match(/(\d+)\s+(day|week|month)/);
  if (!m) return 99;
  return parseInt(m[1], 10) * (m[2] === 'week' ? 7 : m[2] === 'month' ? 30 : 1);
}


/**
 * Hirist jobs: the logged-in feed (/jobfeed, 50 recommended jobs per page, paged with ?page=N) and
 * any category / keyword list pages, each job at /j/<slug>-<id>. Jobs land in the same table as
 * LinkedIn's (platform 'hirist', source 'hirist') and go through the same pre-score, Claude
 * assessment and apply flow.
 */
@Injectable()
export class HiristJobsService {
  private readonly logger = new Logger(HiristJobsService.name);
  private running = false;
  lastRunAt: Date | null = null;
  lastSummary = '';

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly browser: HiristBrowserService,
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  static jobId(url: string): string | null {
    const m = (url || '').split('?')[0].match(/\/j\/[^/]*?-(\d+)\/?$/);
    return m ? m[1] : null;
  }

  private emit(stage: string, status: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString(), ...extra });
  }

  // ------------------------------------------------------------------ scan

  async scan(opts: { pages?: number; maxDetails?: number; urls?: string[] } = {}): Promise<HiristScanResult> {
    if (this.running) throw new Error('A Hirist scan is already running');
    const cfg = this.settingsService.getRaw().hirist || ({} as any);
    const pages = Math.max(0, opts.pages ?? cfg.feedPages ?? 2);
    const maxDetails = Math.max(0, opts.maxDetails ?? cfg.maxDetailsPerScan ?? 40);
    const extra = (opts.urls ?? cfg.listUrls ?? []).filter(Boolean);
    const result: HiristScanResult = { pagesScanned: 0, seen: 0, saved: 0, detailed: 0, jobs: [], warnings: [] };
    this.browser.acquire('hirist-scan');
    this.running = true;
    try {
      const page = await this.browser.getOrOpenPage(`${HIRIST_BASE}/jobfeed`);
      await page.bringToFront().catch(() => undefined);
      // Always start from the feed: the login check reads the member header, which a job page may not show.
      if (!/\/jobfeed/.test(page.url())) await page.goto(`${HIRIST_BASE}/jobfeed`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(2500);
      if (!(await this.browser.isLoggedIn(page))) {
        throw new Error('Not logged in to Hirist in the AutoApply Chrome. Log in there once (the window opened by scripts/start-chrome.ps1 -Url https://www.hirist.tech/), then scan again.');
      }
      const lists = [...Array.from({ length: pages }, (_, i) => `${HIRIST_BASE}/jobfeed${i ? `?page=${i + 1}` : ''}`), ...extra];
      const listed = new Map<string, HiristListedJob>();
      for (const url of lists) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(2500);
          for (let i = 0; i < 4; i++) {
            await page.mouse.wheel(0, 1600).catch(() => undefined);
            await sleep(500);
          }
          const items = await this.readList(page);
          for (const it of items) if (!listed.has(it.id)) listed.set(it.id, it);
          result.pagesScanned++;
          this.emit('hirist_list', `${url.replace(HIRIST_BASE, '')}: ${items.length} job(s) (${listed.size} so far)`);
        } catch (err: any) {
          result.warnings.push(`${url}: ${String(err.message).slice(0, 120)}`);
        }
        await jitter(800, 1500);
      }
      result.seen = listed.size;

      // Stubs first (cheap), then details for the ones we have never opened.
      const needDetails: Job[] = [];
      for (const it of listed.values()) {
        const { job, created } = await this.upsertListed(it);
        if (created) result.saved++;
        if (!job.jdText && !job.isClosed && !job.alreadyApplied) needDetails.push(job);
      }
      // Backlog: postings the internal Hirist judge parked as "Awaiting details" (no description yet) are
      // opened too, even when today's feed no longer lists them, so the judge can decide on the next pass.
      const seenIds = new Set(needDetails.map((j) => j.id));
      const backlog = await this.jobRepo
        .createQueryBuilder('job')
        .where('job.platform = :p', { p: JobPlatform.HIRIST })
        .andWhere("job.assessmentStatus = 'none'")
        .andWhere("job.filterReason like 'Awaiting details%'")
        .andWhere('job.isClosed = false')
        .andWhere('job.alreadyApplied = false')
        .orderBy('job.preScore', 'DESC', 'NULLS LAST')
        .limit(Math.max(0, maxDetails * 2))
        .getMany();
      for (const job of backlog) if (!job.jdText && !seenIds.has(job.id)) needDetails.push(job);
      if (backlog.length) this.emit('hirist_list', `${backlog.length} posting(s) awaiting details from an earlier scan added to the detail pass`);
      needDetails.sort((a, b) => (b.preScore ?? 0) - (a.preScore ?? 0));
      for (const job of needDetails.slice(0, maxDetails)) {
        try {
          await this.captureJob(page, job);
          result.detailed++;
          result.jobs.push(job);
          this.emit('hirist_job', `Saved ${job.title} @ ${job.company} (pre-score ${job.preScore ?? '-'}${job.alreadyApplied ? ', already applied' : ''}${job.isClosed ? ', closed' : ''})`);
        } catch (err: any) {
          result.warnings.push(`${job.title}: ${String(err.message).slice(0, 120)}`);
        }
        await jitter(1200, 2200);
      }
      // What recruiters did with earlier applications (the Applied Jobs page); never fails the scan.
      try {
        result.applied = await this.syncApplied(page);
      } catch (err: any) {
        result.warnings.push(`applied jobs: ${String(err.message).slice(0, 120)}`);
      }
      this.lastSummary = `${result.pagesScanned} page(s), ${result.seen} listed, ${result.saved} new, ${result.detailed} detailed`;
      this.emit('hirist_done', `Hirist scan done: ${this.lastSummary}`);
      this.eventsGateway.server?.emit('jobs:scanned', { jobs: result.jobs, platform: 'hirist' });
      return result;
    } finally {
      this.lastRunAt = new Date();
      this.running = false;
      this.browser.release('hirist-scan');
    }
  }

  /**
   * Owner rule 2026-11-09: the "application submitted" page lists "Similar Jobs" (links with ref=aj_rl...). Keep the
   * recent ones with few applicants and save them with details, so the Hirist judge and autopilot take them next.
   * Applicant counts come from the job page's public data (jobDetailInsights.competitionData: applicants by
   * experience band), fetched over HTTP so the tab is only used for the jobs kept. The caller holds the tab.
   */
  async importRelated(page: Page): Promise<{ listed: number; kept: { title: string; applicants: number; posted: string }[]; saved: number }> {
    const cfg = { enabled: true, maxDaysOld: 3, maxApplicants: 100, maxOpen: 8, ...((this.settingsService.getRaw().hirist as any)?.relatedJobs || {}) };
    const out = { listed: 0, kept: [] as { title: string; applicants: number; posted: string }[], saved: 0 };
    if (!cfg.enabled) return out;
    const cards: { href: string; text: string }[] = await page
      .evaluate(() =>
        [...document.querySelectorAll('a[href*="/j/"][href*="ref=aj_rl"]')].map((a) => {
          let card: HTMLElement = a as HTMLElement;
          for (let i = 0; i < 6 && card.parentElement && !/Posted/i.test(card.innerText || ''); i++) card = card.parentElement;
          return { href: (a as HTMLAnchorElement).href, text: (/Posted/i.test(card.innerText || '') ? card.innerText : (a as HTMLElement).innerText) || '' };
        }),
      )
      .catch(() => []);
    const seen = new Set<string>();
    const fresh: (HiristListedJob & { days: number })[] = [];
    for (const c of cards) {
      const id = HiristJobsService.jobId(c.href);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const lines = c.text.split('\n').map((l) => l.trim()).filter(Boolean);
      const posted = (c.text.match(/Posted\s*(today|yesterday|just now|\d+\s+\w+\s+ago)/i) || [])[1] || '';
      const days = postedDays(posted);
      const expText = lines.find((l) => /\d+\s*-\s*\d+\s*yrs?/i.test(l)) || '';
      const expIdx = lines.indexOf(expText);
      const full = lines[0] || '';
      const dash = full.indexOf(' - ');
      fresh.push({
        id,
        url: c.href.split('?')[0],
        title: full,
        company: dash > 0 ? full.slice(0, dash).trim() : '',
        expText,
        salaryRaw: '',
        location: expIdx >= 0 ? lines[expIdx + 1] || '' : '',
        postedText: posted,
        skills: [],
        days,
      });
    }
    out.listed = fresh.length;
    // Newest first; each kept card is opened once (that also captures its description for the judge).
    const recent = fresh.filter((j) => j.days <= cfg.maxDaysOld).sort((a, b) => a.days - b.days).slice(0, cfg.maxOpen ?? 8);
    for (const it of recent) {
      try {
        if (await this.jobRepo.findOne({ where: { url: it.url, alreadyApplied: true } })) continue;
        const { job, created } = await this.upsertListed(it);
        job.source = created ? 'hirist-related' : job.source;
        await this.captureJob(page, job);
        // Logged-in job pages show "<n> JOB VIEWS / <n> APPLICATIONS / <n> RECRUITER ACTIONS" in the posted-by card.
        const counts = await page.evaluate(() => {
          const t = document.body.innerText || '';
          const num = (label: string) => {
            const m = t.match(new RegExp(`([0-9][0-9,.]*)\\s*([kK])?\\s*\\n+\\s*${label}`));
            return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1)) : null;
          };
          return { views: num('JOB VIEWS'), applications: num('APPLICATIONS'), actions: num('RECRUITER ACTIONS') };
        });
        if (counts.applications !== null) {
          job.applicantsText = `${counts.applications} applications · ${counts.views ?? '?'} views · ${counts.actions ?? 0} recruiter actions · posted ${it.postedText}`;
          await this.jobRepo.save(job);
        }
        if (created) out.saved++;
        if (counts.applications !== null && counts.applications <= cfg.maxApplicants) out.kept.push({ title: it.title, applicants: counts.applications, posted: it.postedText });
      } catch (err: any) {
        this.logger.warn(`Related job ${it.url}: ${err.message}`);
      }
      await jitter(800, 1500);
    }
    out.kept.sort((a, b) => a.applicants - b.applicants);
    if (out.kept.length) this.eventsGateway.server?.emit('jobs:scanned', { platform: 'hirist' });
    return out;
  }

  async importRelatedFromOpen() {
    if (this.browser.busy) throw new Error(`The Hirist tab is busy (${this.browser.busy}); try again in a minute`);
    this.browser.acquire('hirist-related');
    try {
      const page = await this.browser.findPage();
      if (!page || !/\/job\/applied/.test(page.url())) throw new Error('Open a Hirist "application submitted" page (hirist.tech/job/applied?jobId=...) first');
      return await this.importRelated(page);
    } finally {
      this.browser.release('hirist-related');
    }
  }

  /** Save the job open in the Hirist tab (a /j/ page). */
  async captureActive(): Promise<Job> {
    this.browser.acquire('hirist-capture');
    try {
      const page = await this.browser.findPage();
      if (!page || !/\/j\//.test(page.url())) throw new Error('Open a Hirist job page (hirist.tech/j/...) in the AutoApply Chrome first');
      const id = HiristJobsService.jobId(page.url());
      if (!id) throw new Error(`Not a Hirist job URL: ${page.url()}`);
      const url = page.url().split('?')[0];
      let job = await this.findByUrl(url, id);
      if (!job) job = this.jobRepo.create({ url, platform: JobPlatform.HIRIST, source: 'hirist', title: '', company: '' });
      await this.captureJob(page, job, { alreadyOpen: true });
      this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job], platform: 'hirist' });
      return job;
    } finally {
      this.browser.release('hirist-capture');
    }
  }

  /** Navigate the Hirist tab to this job (the board's "open" action for Hirist jobs). */
  async openJob(job: Job): Promise<Page> {
    const page = await this.browser.getOrOpenPage(job.url);
    if (page.url().split('?')[0] !== job.url.split('?')[0]) await page.goto(job.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await page.bringToFront().catch(() => undefined);
    return page;
  }

  // ------------------------------------------------------------------ persistence

  private async findByUrl(url: string, id: string): Promise<Job | null> {
    return (
      (await this.jobRepo.findOne({ where: { url } })) ||
      (await this.jobRepo.createQueryBuilder('job').where('job.platform = :p', { p: JobPlatform.HIRIST }).andWhere('job.url LIKE :like', { like: `%-${id}` }).getOne())
    );
  }

  private async upsertListed(it: HiristListedJob): Promise<{ job: Job; created: boolean }> {
    let job = await this.findByUrl(it.url, it.id);
    const created = !job;
    if (!job) job = this.jobRepo.create({ url: it.url, platform: JobPlatform.HIRIST, source: 'hirist' });
    job.title = job.title && job.jdText ? job.title : it.title || job.title || 'Untitled';
    job.company = job.company && job.company !== 'Unknown' && job.jdText ? job.company : it.company || job.company || 'Unknown';
    job.location = job.location || it.location;
    job.salaryRaw = job.salaryRaw || it.salaryRaw;
    job.postedText = it.postedText || job.postedText;
    this.notePosted(job, it.postedText);
    if (it.skills.length && !(job.techStack || []).length) job.techStack = it.skills;
    job.isEasyApply = true; // applied on the site itself
    job.applyUrl = job.url;
    if (it.expText) job.experienceText = it.expText;
    if (!job.jdText) this.rescore(job, { expText: it.expText });
    await this.jobRepo.save(job);
    return { job, created };
  }

  /** Open the job page (unless already there) and store what it says. */
  async captureJob(page: Page, job: Job, opts: { alreadyOpen?: boolean } = {}): Promise<Job> {
    if (!opts.alreadyOpen) {
      await page.goto(job.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await this.settle(page);
    }
    const info = await this.readJob(page);
    if (info.closed) {
      job.isClosed = true;
      job.filterReason = 'Posting closed or expired on Hirist';
      job.preScore = 0;
      job.preScoreReasons = ['Posting closed on Hirist'];
      await this.jobRepo.save(job);
      return job;
    }
    job.company = info.company || job.company || 'Unknown';
    let title = info.title || job.title || 'Untitled';
    // Page titles often read "Company - Role": keep the role only when the company is known.
    if (job.company && job.company !== 'Unknown' && title.toLowerCase().startsWith(job.company.toLowerCase() + ' - ')) title = title.slice(job.company.length + 3).trim() || title;
    job.title = title.replace(/\s*\(\d+\s*-\s*\d+\s*yrs\)\s*$/i, '').trim();
    if (info.description) {
      const g = guardPosting(info.description);
      job.jdText = g.cleaned;
      job.guardRisk = g.risk;
      job.guardFindings = guardSummary(g);
    }
    job.location = info.location || job.location;
    job.salaryRaw = info.salaryRaw || job.salaryRaw;
    job.postedText = info.postedText || job.postedText;
    this.notePosted(job, info.postedText);
    job.viaThirdParty = info.thirdParty;
    job.isRemote = info.isRemote;
    job.alreadyApplied = info.applied;
    job.isEasyApply = true;
    job.applyUrl = job.url;
    if (info.skills.length) job.techStack = info.skills;
    if (info.recruiter || info.jobCode) job.applicantsText = [info.recruiter ? `Posted by ${info.recruiter}` : '', info.jobCode ? `Job code ${info.jobCode}` : ''].filter(Boolean).join(' · ');
    if (info.expText) job.experienceText = info.expText;
    this.rescore(job, { expText: info.expText });
    await this.jobRepo.save(job);
    return job;
  }

  private rescore(job: Job, extra: { expText?: string }): void {
    const filters = this.settingsService.getRaw().filters;
    const ps = preScore(
      {
        title: job.title || '',
        company: job.company || '',
        location: job.location,
        jdText: job.jdText || [extra.expText, (job.techStack || []).join(', ')].filter(Boolean).join('. '),
        isEasyApply: true,
        alreadyApplied: job.alreadyApplied,
        isRemote: job.isRemote,
      },
      filters,
    );
    job.preScore = ps.score;
    job.preScoreReasons = ps.reasons;
    if (!ps.eligible && job.assessmentStatus === AssessmentStatus.NONE) job.filterReason = ps.reasons.join('; ');
  }

  // ------------------------------------------------------------------ page readers

  private async settle(page: Page, timeoutMs = 20000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ready = await page
        .evaluate(() => !!document.querySelector('script[type="application/ld+json"]') || /Job Description|no longer|expired|My Jobfeed/i.test(document.body.innerText || ''))
        .catch(() => false);
      if (ready) break;
      await sleep(600);
    }
    await sleep(800);
  }

  /** Jobs on a feed / list page: the schema.org ItemList (title + url) plus the card chips (experience, salary, location, skills, posted). */
  async readList(page: Page): Promise<HiristListedJob[]> {
    const raw = await page
      .evaluate(() => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const txt = (e: Element | null) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
        const named: Record<string, string> = {};
        for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
          try {
            const j = JSON.parse(s.textContent || '');
            const items = j && j['@type'] === 'ItemList' ? j.itemListElement || [] : [];
            for (const it of items) if (it && it.url) named[String(it.url).split('?')[0]] = String(it.name || '');
          } catch {
            /* not JSON */
          }
        }
        const out: any[] = [];
        const seen = new Set<string>();
        for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/j/"]')).filter(vis)) {
          const href = (a.getAttribute('href') || '').split('?')[0];
          if (!href) continue;
          const abs = new URL(href, location.origin).toString().replace(/\/$/, '');
          const m = abs.match(/-(\d+)$/);
          if (!m || seen.has(m[1])) continue;
          seen.add(m[1]);
          let card: Element = a;
          for (let d = 0; d < 6 && card.parentElement; d++) {
            const p = card.parentElement;
            if (p.querySelectorAll('a[href*="/j/"]').length > 1) break;
            card = p;
            if (txt(card).length > txt(a).length + 30) break;
          }
          const lines = Array.from(new Set(Array.from(card.querySelectorAll('span, p, div, li, small, time, a')).filter(vis).map(txt).filter((t) => t && t.length < 70)));
          const text = txt(card);
          const expText = (text.match(/\d+\s*-\s*\d+\s*yrs?/i) || [])[0] || '';
          const salaryRaw = (text.match(/\d+\s*-\s*\d+\s*LPA/i) || [])[0] || '';
          const posted = (text.match(/Posted\s*(today|yesterday|\d+\s+\w+\s+ago)/i) || [])[1] || '';
          let title = (named[abs] || '').trim();
          if (!title) title = txt(a).replace(/\d+\s*-\s*\d+\s*yrs.*$/i, '').trim();
          const expIdx = lines.findIndex((l) => /^\d+\s*-\s*\d+\s*yrs?$/i.test(l));
          let locationText = '';
          for (let i = expIdx + 1; i < lines.length && i <= expIdx + 4; i++) {
            const l = lines[i];
            if (/LPA|Reviews|^\d|Posted|preferred/i.test(l) || l === title) continue;
            if (l.length < 45) {
              locationText = l;
              break;
            }
          }
          const skills = lines.filter((l, i) => i > expIdx && l.length < 32 && l !== locationText && l !== title && !/yrs|LPA|Posted|preferred|Reviews|^\d|^\+\d/i.test(l) && !l.includes(locationText || '\u0000'));
          out.push({ id: m[1], url: abs, title, expText, salaryRaw, location: locationText, postedText: posted, skills: skills.slice(0, 12) });
        }
        return out;
      })
      .catch(() => [] as any[]);
    return raw.map((r) => {
      // Cards often read "Company - Title - Stack"; keep the company when the first segment is short and not a role.
      let company = '';
      let title = r.title as string;
      const parts = title.split(/\s+-\s+/);
      if (parts.length >= 2 && parts[0].length <= 40 && !/developer|engineer|manager|lead|architect|analyst|consultant|intern|designer|scientist|stack/i.test(parts[0])) {
        company = parts[0].trim();
        title = parts.slice(1).join(' - ').trim();
      }
      return { ...r, title: title.replace(/\s*\(\d+\s*-\s*\d+\s*yrs\)\s*$/i, '').trim(), company } as HiristListedJob;
    });
  }

  /** One job page: schema.org JobPosting first, visible text as fallback; also whether it is closed or already applied. */
  async readJob(page: Page): Promise<HiristJobInfo> {
    return page.evaluate(() => {
      const vis = (e: Element) => e.getClientRects().length > 0;
      const txt = (e: Element | null) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
      const body = (document.body.innerText || '').replace(/\s+/g, ' ');
      const onFeed = location.pathname.replace(/\/$/, '') === '/jobfeed';
      const closed = onFeed || /no longer (active|available|accepting)|job has (expired|been closed)|this job is closed|position (has been )?closed|job not found/i.test(body);
      let ld: any = null;
      for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
        try {
          const j = JSON.parse(s.textContent || '');
          if (j && j['@type'] === 'JobPosting') {
            ld = j;
            break;
          }
        } catch {
          /* not JSON */
        }
      }
      const strip = (html: string) => {
        const d = document.createElement('div');
        d.innerHTML = html;
        d.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
        d.querySelectorAll('p, li, div, h1, h2, h3, h4').forEach((p) => p.append('\n'));
        return (d.textContent || '').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      };
      const h1 = document.querySelector('h1');
      const h1Text = txt(h1);
      const title = String(ld?.title || h1Text || document.title.split('|')[0].split(' - ')[0]).trim();
      let company = String(ld?.hiringOrganization?.name || '').trim();
      if (!company) {
        const m = document.title.match(/-\s*([^|]+?)\s*\|/);
        if (m) company = m[1].trim();
      }
      if (!company && h1Text) {
        const after = body.slice(body.indexOf(h1Text) + h1Text.length).trim();
        company = ((after.match(/^(.*?)(?=\s*\d+\s*-\s*\d+\s*Years|\s*\d+\+?\s*Years)/i) || [])[1] || '').trim();
      }
      let description = '';
      if (ld?.description) description = strip(String(ld.description));
      if (!description) {
        const h = Array.from(document.querySelectorAll('h2, h3')).find((e) => /job description/i.test(txt(e)));
        const n = h?.parentElement;
        description = n ? (n as HTMLElement).innerText.trim().slice(0, 15000) : '';
      }
      const loc = ld?.jobLocation;
      let jobLocation = '';
      if (Array.isArray(loc)) jobLocation = loc.map((l: any) => l?.address?.addressLocality || l?.address?.addressRegion || (typeof l === 'string' ? l : '')).filter(Boolean).join(' / ');
      else if (loc) jobLocation = loc?.address?.addressLocality || loc?.address?.addressRegion || (typeof loc === 'string' ? loc : '');
      if (!jobLocation) jobLocation = ((body.match(/\d+\s*-\s*\d+\s*Years\s+([A-Za-z][A-Za-z /,()&.-]{2,40}?)(?=\s(Full Stack|Backend|Frontend|Python|Java|Node|React|Angular|\w+\.js|Posted|Apply))/) || [])[1] || '').trim();
      const expText = (body.match(/\d+\s*-\s*\d+\s*Years/i) || [])[0] || '';
      const salaryRaw = (body.match(/\d+\s*-\s*\d+\s*LPA/i) || [])[0] || '';
      const postedText = (body.match(/Posted on:?\s*([\d/-]+)/i) || [])[1] || String(ld?.datePosted || '');
      const recruiter = ((body.match(/Posted by\s*:?\s*(.+?)(?=\s(Last Active|JOB VIEWS|Job Views|Job Code|Posted on|Apply|Save|Similar jobs|Functional)|$)/i) || [])[1] || '').slice(0, 80).trim();
      const jobCode = (body.match(/Job Code\s*:?\s*(\d+)/i) || [])[1] || '';
      const buttons = Array.from(document.querySelectorAll('button, a[role="button"]')).filter(vis).map(txt);
      const applied = buttons.some((t) => /^applied$/i.test(t)) || /you have already applied|already applied|applied on \d/i.test(body);
      const canApply = buttons.some((t) => /^apply( now)?$/i.test(t));
      const descHeading = Array.from(document.querySelectorAll('h2, h3')).find((e) => /job description/i.test(txt(e)));
      const skills = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/k/"]'))
        .filter(vis)
        .filter((a) => !descHeading || (a.compareDocumentPosition(descHeading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
        .map(txt)
        .filter(Boolean)
        .slice(0, 25);
      const isRemote = /\bremote\b|work from home|\bWFH\b/i.test(body.slice(0, 2000)) || /remote/i.test(jobLocation);
      const thirdParty = /posted (this job )?through (a )?third[- ]party tool/i.test(body);
      return { url: window.location.href.split('?')[0], title, company, description, location: jobLocation, expText, salaryRaw, postedText, recruiter, jobCode, thirdParty, skills, isRemote, applied, canApply, closed };
    });
  }

  /**
   * Read hirist.tech/applied-jobs and record what recruiters did: Viewed / Downloaded -> 'viewed' (with a note),
   * Shortlisted -> 'shortlisted', Not suitable -> 'rejected'. Only moves an application forward; returns the changes.
   * The caller holds the tab (scan) or this takes it (POST /hirist/sync-applied).
   */
  async syncApplied(pageIn?: Page): Promise<AppliedSync> {
    const own = !pageIn;
    if (own) this.browser.acquire('hirist-applied');
    try {
      const page = pageIn || (await this.browser.getOrOpenPage(`${HIRIST_BASE}/applied-jobs`));
      await page.goto(`${HIRIST_BASE}/applied-jobs`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3000);
      let last = 0;
      for (let i = 0; i < 30; i++) {
        const n = await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); return document.body.innerText.length; }).catch(() => 0);
        await sleep(1200);
        if (n === last) break;
        last = n;
      }
      const text = await page.evaluate(() => document.body.innerText).catch(() => '');
      const rows = parseAppliedJobs(text);
      const out: AppliedSync = { rows: rows.length, matched: 0, opened: 0, changes: [] };
      if (!rows.length) return out;
      const apps = await this.appRepo
        .createQueryBuilder('app')
        .innerJoinAndSelect('app.job', 'job')
        .where('job.platform = :p', { p: JobPlatform.HIRIST })
        .andWhere('app.appliedAt IS NOT NULL')
        .getMany();
      const dmy = (d: Date) => { const x = new Date(d); return `${String(x.getDate()).padStart(2, '0')}-${String(x.getMonth() + 1).padStart(2, '0')}-${x.getFullYear()}`; };
      const rank: Record<string, number> = { applied: 0, viewed: 1, shortlisted: 2, interview_scheduled: 3, interview_done: 3, offer: 4, rejected: 5 };
      const used = new Set<string>();
      for (const r of rows) {
        const key = titleKey(r.title);
        const app = apps.find((a) => {
          if (used.has(a.id)) return false;
          const t = titleKey(a.job.title);
          const ct = titleKey(`${a.job.company} - ${a.job.title}`);
          return (key === t || key === ct || key.endsWith(t) || ct.endsWith(key)) && dmy(a.appliedAt!) === r.appliedOn;
        });
        if (!app) continue;
        used.add(app.id);
        out.matched++;
        const kind = statusKind(r.status);
        if (kind === 'none') continue;
        out.opened++;
        const target = kind === 'shortlisted' ? ApplicationStatus.SHORTLISTED : kind === 'rejected' ? ApplicationStatus.REJECTED : ApplicationStatus.VIEWED;
        const who = [r.recruiter, r.recruiterRole].filter(Boolean).join(', ');
        const note = `Hirist: ${r.status}${who ? ` by ${who}` : ''}`;
        const notes = app.notes || '';
        const known = notes.includes(note);
        // An earlier note for the same status without the recruiter (before 2026-11-17's parser fix) is completed in place.
        const bare = `Hirist: ${r.status} (seen `;
        const sameStatusNoted = known || notes.includes(bare);
        const forward = (rank[target] ?? 0) > (rank[app.status] ?? 0);
        if (!forward && known) continue;
        if (forward) app.status = target;
        if (!known) {
          app.notes = notes.includes(bare) ? notes.replace(`Hirist: ${r.status} (seen `, `${note} (seen `) : `${notes ? `${notes}\n` : ''}${note} (seen ${new Date().toISOString().slice(0, 10)})`;
        }
        await this.appRepo.save(app);
        // Only a new status is a change (alerts); filling in a name is not.
        if (forward || !sameStatusNoted) out.changes.push({ applicationId: app.id, company: app.job.company, title: app.job.title, status: r.status, kind: kind as AppliedChange['kind'], recruiter: who });
      }
      this.emit('hirist_applied', `Applied Jobs: ${out.rows} row(s), ${out.matched} matched, ${out.opened} opened by recruiters, ${out.changes.length} new`);
      return out;
    } finally {
      if (own) this.browser.release('hirist-applied');
    }
  }

  /** Keep the posting date: an exact date always wins; a relative text only fills an empty one. */
  private notePosted(job: Job, text: string): void {
    const at = postedAtFrom(text);
    if (!at) return;
    const exact = /^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test((text || '').trim());
    if (exact || !job.postedAt) job.postedAt = at;
  }

  async getJob(id: string): Promise<Job> {
    const job = await this.jobRepo.findOne({ where: { id } });
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    return job;
  }
}
