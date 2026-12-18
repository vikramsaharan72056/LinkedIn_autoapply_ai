import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Page } from 'playwright';
import { AssessmentStatus, Job } from '../../database/entities/job.entity';
import { BrowserService } from '../browser/browser.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { LinkedInJobsService } from './linkedin-jobs.service';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

type SavedTab = 'saved' | 'in-progress';
/** Sub-types of the tracker's "In Progress" chip: Easy Apply drafts, or external postings where "Apply" was clicked. */
export type InProgressType = 'draft' | 'clicked';
interface ListItem {
  id: string;
  text: string;
  tab: SavedTab;
}

export interface SavedJobsScanOptions {
  /** New jobs to import per run (default 25). */
  maxJobs?: number;
  /** List pages to follow per tab (default 5, 10 jobs per page). */
  maxPages?: number;
  /** Queue the eligible jobs (Easy Apply, open, not applied, not assessed) for Claude Desktop (default true). */
  queue?: boolean;
  /** Also read the tracker's "In Progress" chip (default true). */
  includeInProgress?: boolean;
  /** Which In Progress types to read (default ['draft']: applications started in the app; 'clicked' = external postings). */
  inProgressTypes?: InProgressType[];
  /** Re-capture known records whose Easy Apply flag may be stale: stubs from email/notification imports, day-old captures, drafts (default true, at most 10). */
  refreshStale?: boolean;
}

export interface SavedJobsScanResult {
  /** Saved-job links seen on the list page(s). */
  found: number;
  /** Of those, listed under "In Progress" only (drafts the owner started). */
  inProgress: number;
  /** Of those, not in the database before this run. */
  newJobs: number;
  saved: number;
  /** Known records re-captured because their flags looked stale. */
  refreshed: number;
  jobs: Job[];
  /** Jobs already known before (returned so the caller can queue them too). */
  known: Job[];
  /** Jobs queued for assessment by this run (new and known). */
  queued: Job[];
  /** Listed jobs that cannot go through Easy Apply (external apply) or are already applied / closed. */
  skipped: { external: number; applied: number; closed: number };
  warnings: string[];
  pageUrl: string;
}

/** Checkbox/radio state behind a chip or option label (the input is a sibling referenced by `for`). */
const labelInputState = (l: Element) => {
  const input = (((l as HTMLLabelElement).control as HTMLInputElement | null) || l.querySelector('input') || document.getElementById(l.getAttribute('for') || '')) as HTMLInputElement | null;
  return { has: !!input, checked: !!input && !!input.checked };
};

/**
 * The owner's LinkedIn "Saved jobs" as a job source. In the Windows app the saved list is the Job tracker
 * (https://www.linkedin.com/jobs-tracker/): a row of chips "Saved · N", "In Progress · N" (a dropdown with the
 * types Draft / Clicked apply), "Applied", "Interview", "Archived", each a <label> over a checkbox input. The
 * service reads the Saved chip and the In Progress drafts, imports the unknown jobs through the normal job
 * capture (details, pre-score, Easy Apply flag) with source "saved", and queues the eligible ones for
 * assessment. Saved jobs are the owner's own picks, so they are queued regardless of pre-score. Nothing is
 * applied here.
 */
@Injectable()
export class LinkedInSavedJobsService {
  private readonly logger = new Logger(LinkedInSavedJobsService.name);
  private running = false;
  lastRunAt: Date | null = null;
  lastSummary = '';
  progress: { found: number; saved: number; queued: number } = { found: 0, saved: 0, queued: 0 };

  /** URLs the LinkedIn app may accept for the saved list (it redirects them to https://www.linkedin.com/jobs-tracker/). */
  static readonly LIST_URLS = ['https://www.linkedin.com/my-items/saved-jobs/', 'https://www.linkedin.com/jobs/tracker/saved/', 'https://www.linkedin.com/jobs/?showSavedJobs=true'];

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
    return { running: this.running, lastRunAt: this.lastRunAt, lastSummary: this.lastSummary, progress: this.progress };
  }

  private emit(stage: string, status: string) {
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString() });
  }

  /** Job links on the page right now (href only, no scrolling). */
  private async currentIds(page: Page): Promise<string[]> {
    const hrefs: string[] = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"]')).map((a) => a.href)).catch(() => []);
    return Array.from(new Set(hrefs.map((h) => h.match(/\/jobs\/view\/(\d{6,})/)?.[1]).filter((x): x is string => !!x)));
  }

  /** Open the saved list and return the URL that worked (the first variant that shows job links). */
  private async openList(page: Page): Promise<{ ok: boolean; url: string; text: string }> {
    for (const url of LinkedInSavedJobsService.LIST_URLS) {
      await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      const info = await page
        .evaluate(() => ({ url: location.href, links: document.querySelectorAll('a[href*="/jobs/view/"]').length, text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400) }))
        .catch(() => ({ url: '', links: 0, text: '' }));
      if (info.links > 0 || /saved jobs|my jobs|job tracker|saved\b/i.test(info.text)) return { ok: info.links > 0, url: info.url, text: info.text };
    }
    return { ok: false, url: page.url(), text: '' };
  }

  /** Checked state of the tracker chips ("Saved", "In Progress", ...), by the visible labels. */
  private async chipStates(page: Page): Promise<Record<string, boolean>> {
    return page
      .evaluate(() => {
        const out: Record<string, boolean> = {};
        Array.from(document.querySelectorAll('label')).forEach((l) => {
          const text = (l.textContent || '').replace(/\s+/g, ' ').trim();
          // Once a type is chosen the "In Progress" chip relabels itself "Draft · N" / "Clicked apply · N".
          const m = text.match(/^(Saved|In Progress|Draft|Clicked apply|Applied|Interview|Archived)\b/i);
          if (!m || l.offsetParent === null) return;
          const input = ((l.control as HTMLInputElement | null) || document.getElementById(l.getAttribute('for') || '')) as HTMLInputElement | null;
          const key = /^(draft|clicked apply)$/i.test(m[1]) ? 'in progress' : m[1].toLowerCase();
          out[key] = !!input && !!input.checked;
        });
        return out;
      })
      .catch(() => ({}));
  }

  /** First visible element matching the locator (the tracker renders its chip row twice, one hidden). */
  private async firstVisible(loc: ReturnType<Page['locator']>) {
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) return el;
    }
    return null;
  }

  /** Make sure the "Saved" chip is the selected one before reading the list (the app may remember another chip). */
  private async ensureSavedChip(page: Page, trace: string[] = []): Promise<void> {
    const states = await this.chipStates(page);
    if (states.saved !== false) return;
    const label = await this.firstVisible(page.locator('label').filter({ hasText: /^\s*Saved\b/i }));
    if (!label) return;
    await label.click({ timeout: 5000 }).catch(() => undefined);
    await sleep(2500);
    trace.push(`Saved chip re-selected: ${JSON.stringify(await this.chipStates(page))}`);
  }

  /** Tick (or untick) the visible option matching `re` (exact text) inside the open chip menu. */
  private async setOption(page: Page, re: RegExp, want: boolean, trace: string[]): Promise<void> {
    const option = await this.firstVisible(page.locator('label, [role="option"], [role="radio"], [role="checkbox"], [role="menuitemcheckbox"], [role="menuitemradio"], button, li, span, div').filter({ hasText: re }));
    if (!option) {
      const cands = await page
        .evaluate((src: string) => {
          const re2 = new RegExp(src, 'i');
          return Array.from(document.querySelectorAll('*'))
            .filter((el) => re2.test((el.textContent || '').replace(/\s+/g, ' ').trim()) && (el as HTMLElement).offsetParent !== null)
            .slice(0, 6)
            .map((el) => `${el.tagName.toLowerCase()}[role=${el.getAttribute('role')} class=${(el.className || '').toString().slice(0, 30)}]`);
        }, re.source)
        .catch(() => []);
      trace.push(`menu option ${re} not found; candidates: ${cands.join(' | ') || 'none'}`);
      return;
    }
    const state = await option
      .evaluate((el: Element) => {
        const input = (((el as HTMLLabelElement).control as HTMLInputElement | null) || el.querySelector('input') || document.getElementById(el.getAttribute('for') || '')) as HTMLInputElement | null;
        const aria = el.getAttribute('aria-checked') ?? el.closest('[aria-checked]')?.getAttribute('aria-checked') ?? null;
        return { has: !!input || aria !== null, checked: input ? !!input.checked : aria === 'true' };
      })
      .catch(() => ({ has: false, checked: false }));
    if (state.has && state.checked === want) return;
    if (!state.has && !want) return;
    await option.click({ timeout: 5000 }).catch((e: any) => trace.push(`option ${re} click error: ${String(e.message).slice(0, 80)}`));
    await sleep(600);
    trace.push(`option ${re} set to ${want}`);
  }

  /**
   * Switch the tracker to "In Progress" of the given type: open the chip's dropdown ("Select a type": Draft,
   * Clicked apply), tick the wanted type only, press Select. Success = the In Progress chip reports checked
   * (or Saved no longer does).
   */
  private async openInProgress(page: Page, type: InProgressType, trace: string[] = []): Promise<boolean> {
    if (!/jobs-tracker|saved-jobs/.test(page.url())) await this.openList(page);
    // Back to the top: the chip row scrolls away while the list is read, and the floating menu closes on scroll.
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
    await sleep(800);
    const wrapper = await this.firstVisible(page.locator('[role="button"]').filter({ has: page.locator('label', { hasText: /^\s*(In Progress|Draft|Clicked apply)\b/i }) }));
    if (!wrapper) {
      trace.push('no "In Progress" chip on the tracker');
      return false;
    }
    const expanded = async () => (await wrapper.getAttribute('aria-expanded').catch(() => null)) === 'true' || (await page.locator('text=/Select a type/i').first().isVisible().catch(() => false));
    for (let attempt = 0; attempt < 3 && !(await expanded()); attempt++) {
      await wrapper.click({ timeout: 5000 }).catch((e: any) => trace.push(`chip click error: ${String(e.message).slice(0, 80)}`));
      await sleep(1500);
    }
    if (!(await expanded())) {
      trace.push('the In Progress menu did not open');
      return false;
    }
    await this.setOption(page, /^\s*Draft\s*$/i, type === 'draft', trace);
    await this.setOption(page, /^\s*Clicked apply\s*$/i, type === 'clicked', trace);
    const select = await this.firstVisible(page.locator('button').filter({ hasText: /^\s*Select\s*$/i }));
    if (!select) {
      trace.push('no Select button in the In Progress menu');
      await page.keyboard.press('Escape').catch(() => undefined);
      return false;
    }
    await select.click({ timeout: 5000 }).catch((e: any) => trace.push(`Select click error: ${String(e.message).slice(0, 80)}`));
    await sleep(3000);
    const states = await this.chipStates(page);
    const ids = await this.currentIds(page);
    trace.push(`after Select (${type}): chips=${JSON.stringify(states)} links=${ids.length}`);
    return states['in progress'] === true || states.saved === false;
  }

  /** Job ids and card text on the current list page. */
  private async readListPage(page: Page, tab: SavedTab, scrolls = 4): Promise<ListItem[]> {
    for (let i = 0; i < scrolls; i++) {
      await page.mouse.wheel(0, 1500).catch(() => undefined);
      await sleep(600);
    }
    const raw: { href: string; text: string }[] = await page
      .evaluate(() => {
        const out: { href: string; text: string }[] = [];
        document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"]').forEach((a) => {
          const card = a.closest('li, [role="listitem"], .entity-result, .job-card-container, article') || a;
          out.push({ href: a.href, text: (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240) });
        });
        return out;
      })
      .catch(() => []);
    const seen = new Set<string>();
    const out: ListItem[] = [];
    for (const r of raw) {
      const m = r.href.match(/\/jobs\/view\/(\d{6,})/);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      out.push({ id: m[1], text: r.text, tab });
    }
    return out;
  }

  /** The list is paginated (10 per page): press Next while it is enabled. */
  private async nextPage(page: Page): Promise<boolean> {
    const next = page.locator('button[aria-label="Next"], button:has-text("Next")').last();
    if ((await next.count()) === 0) return false;
    if (!(await next.isVisible().catch(() => false)) || !(await next.isEnabled().catch(() => false))) return false;
    await next.click({ timeout: 5000 }).catch(() => undefined);
    await sleep(3000);
    return true;
  }

  /** All items of the current chip across its pages. */
  private async collect(page: Page, tab: SavedTab, maxPages: number): Promise<ListItem[]> {
    const items: ListItem[] = [];
    for (let p = 0; p < maxPages; p++) {
      for (const it of await this.readListPage(page, tab)) if (!items.some((x) => x.id === it.id)) items.push(it);
      if (!(await this.nextPage(page))) break;
    }
    return items;
  }

  /**
   * Queue the saved jobs that can go through the pipeline: Easy Apply (or a draft to continue), still open, not
   * applied, not assessed yet (skipped ones stay skipped). Returns the jobs queued.
   */
  async queueEligible(jobs: Job[]): Promise<Job[]> {
    const eligible = jobs.filter((j) => j.isEasyApply && !j.alreadyApplied && !j.isClosed && (!j.assessmentStatus || j.assessmentStatus === AssessmentStatus.NONE));
    if (!eligible.length) return [];
    for (const j of eligible) j.assessmentStatus = AssessmentStatus.PENDING;
    const saved = await this.jobRepo.save(eligible);
    this.eventsGateway.server?.emit('assessment:queued', { jobIds: saved.map((j) => j.id) });
    return saved;
  }

  async scan(opts: SavedJobsScanOptions = {}): Promise<SavedJobsScanResult> {
    if (this.running) throw new Error('A saved-jobs scan is already running');
    const free = !this.browserService.busy || this.browserService.busy === 'saved-jobs';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy}); try again in a minute`);
    const maxJobs = opts.maxJobs ?? 25;
    const maxPages = opts.maxPages ?? 5;
    const queue = opts.queue !== false;
    const includeInProgress = opts.includeInProgress !== false;
    const inProgressTypes = opts.inProgressTypes?.length ? opts.inProgressTypes : (['draft'] as InProgressType[]);
    const result: SavedJobsScanResult = { found: 0, inProgress: 0, newJobs: 0, saved: 0, refreshed: 0, jobs: [], known: [], queued: [], skipped: { external: 0, applied: 0, closed: 0 }, warnings: [], pageUrl: '' };
    this.running = true;
    this.progress = { found: 0, saved: 0, queued: 0 };
    this.browserService.acquire('saved-jobs');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      const opened = await this.openList(page);
      result.pageUrl = opened.url;
      if (!opened.ok) {
        result.warnings.push(`The saved-jobs list did not show any job links (landed on ${opened.url}).`);
        this.emit('saved_done', 'Saved jobs: the list page did not open in the app');
        return result;
      }
      // 1. Collect ids: the Saved chip, then In Progress (drafts).
      const items: ListItem[] = [];
      const add = (list: ListItem[]) => {
        for (const it of list) if (!items.some((x) => x.id === it.id)) items.push(it);
      };
      await this.ensureSavedChip(page);
      add(await this.collect(page, 'saved', maxPages));
      this.progress.found = items.length;
      const savedIds = new Set(items.map((i) => i.id));
      if (includeInProgress) {
        for (const type of inProgressTypes) {
          if (this.browserService.yieldRequested) break;
          const trace: string[] = [];
          if (await this.openInProgress(page, type, trace)) {
            const drafts = await this.collect(page, 'in-progress', maxPages);
            result.inProgress += drafts.filter((d) => !savedIds.has(d.id) && !items.some((x) => x.id === d.id)).length;
            add(drafts);
          } else {
            result.warnings.push(`The job tracker's "In Progress" (${type}) list could not be opened: ${trace.slice(-1)[0] || 'no detail'}.`);
          }
        }
      }
      result.found = items.length;
      this.progress.found = items.length;
      this.emit('saved_found', `Saved jobs: ${items.length} link(s) on the tracker${result.inProgress ? ` (${result.inProgress} in progress)` : ''}`);
      // 2. Which are new.
      const ids = items.map((i) => i.id);
      const known = ids.length ? await this.jobRepo.find({ where: { linkedinJobId: In(ids) } }) : [];
      const knownIds = new Set(known.map((k) => k.linkedinJobId));
      result.known = known;
      const fresh = items.filter((i) => !knownIds.has(i.id));
      result.newJobs = fresh.length;
      // 2b. Known records that look stale (stubs from email/notification imports, old captures, drafts recorded as
      //     external) are re-captured so the Easy Apply / closed flags are current before anything is decided.
      if (opts.refreshStale !== false) {
        const dayAgo = Date.now() - 24 * 3600_000;
        const byId = new Map(items.map((i) => [i.id, i]));
        const stale = known.filter(
          (j) => !j.alreadyApplied && !j.isClosed && !j.isEasyApply && ((j.jdText || '').length <= 50 || !j.updatedAt || new Date(j.updatedAt).getTime() < dayAgo || byId.get(j.linkedinJobId)?.tab === 'in-progress'),
        );
        for (const old of stale.slice(0, 10)) {
          if (this.browserService.yieldRequested) {
            result.warnings.push(`Refresh stopped early (${stale.length - result.refreshed} stale record(s) left): the LinkedIn view was requested by another task.`);
            break;
          }
          try {
            const job = await this.captureJob(page, old.linkedinJobId);
            const idx = known.findIndex((k) => k.id === job.id);
            if (idx >= 0) known[idx] = job;
            result.refreshed++;
            if (job.isEasyApply !== old.isEasyApply || job.isClosed !== old.isClosed || job.alreadyApplied !== old.alreadyApplied) {
              this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
              this.emit('saved_job', `Saved job refreshed: ${job.title} @ ${job.company} (${job.isEasyApply ? 'Easy Apply' : 'external apply'}${job.isClosed ? ', closed' : ''}${job.alreadyApplied ? ', already applied' : ''})`);
            }
          } catch (err: any) {
            result.warnings.push(`Refresh ${old.linkedinJobId}: ${String(err.message).slice(0, 120)}`);
          }
          await jitter(1200, 2500);
        }
      }
      // 3. Import the new ones through the normal capture (details pane, pre-score).
      for (const it of fresh.slice(0, maxJobs)) {
        if (this.browserService.yieldRequested) {
          result.warnings.push('Stopped early: the LinkedIn view was needed for an application.');
          break;
        }
        try {
          const job = await this.captureJob(page, it.id);
          if (job.source === 'scan' || !job.source) {
            job.source = 'saved';
            await this.jobRepo.save(job);
          }
          result.saved++;
          this.progress.saved = result.saved;
          result.jobs.push(job);
          this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
          this.emit('saved_job', `Saved job imported${it.tab === 'in-progress' ? ' (draft in progress)' : ''}: ${job.title} @ ${job.company} (pre-score ${job.preScore ?? '-'}${job.isEasyApply ? ', Easy Apply' : ', external apply'}${job.alreadyApplied ? ', already applied' : ''})`);
        } catch (err: any) {
          result.warnings.push(`Job ${it.id}: ${String(err.message).slice(0, 120)}`);
        }
        await jitter(1200, 2500);
      }
      // 4. Queue what can be processed (new and known alike: these are the owner's picks).
      const all = [...result.jobs, ...known];
      result.skipped.applied = all.filter((j) => j.alreadyApplied).length;
      result.skipped.closed = all.filter((j) => j.isClosed && !j.alreadyApplied).length;
      result.skipped.external = all.filter((j) => !j.isEasyApply && !j.alreadyApplied && !j.isClosed).length;
      if (queue) {
        result.queued = await this.queueEligible(all);
        this.progress.queued = result.queued.length;
      }
      const skippedText = [result.skipped.external ? `${result.skipped.external} external-apply` : '', result.skipped.applied ? `${result.skipped.applied} already applied` : '', result.skipped.closed ? `${result.skipped.closed} closed` : ''].filter(Boolean).join(', ');
      this.lastSummary = `${result.found} saved job(s) listed${result.inProgress ? ` (${result.inProgress} in progress)` : ''}, ${result.newJobs} new, ${result.saved} imported${result.refreshed ? `, ${result.refreshed} refreshed` : ''}, ${result.queued.length} queued for assessment${skippedText ? `; skipped: ${skippedText}` : ''}`;
      this.emit('saved_done', `Saved jobs scan done: ${this.lastSummary}`);
      this.logger.log(`Saved jobs scan: ${this.lastSummary}${result.warnings.length ? `; ${result.warnings.length} warning(s)` : ''}`);
      return result;
    } finally {
      this.browserService.release('saved-jobs');
      this.lastRunAt = new Date();
      this.running = false;
    }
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

  /**
   * Diagnostics (imports nothing): which list URL the app accepts, the chip states, the first Saved page; with
   * inProgress, also switches to In Progress (type) and lists it; shot = path for a screenshot afterwards.
   */
  async debug(opts: { inProgress?: boolean; type?: InProgressType; shot?: string } = {}): Promise<Record<string, any>> {
    const free = !this.browserService.busy || this.browserService.busy === 'saved-jobs';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('saved-jobs');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      const opened = await this.openList(page);
      const trace: string[] = [];
      if (opened.ok) await this.ensureSavedChip(page, trace);
      const chips = await this.chipStates(page);
      const items = opened.ok ? await this.readListPage(page, 'saved') : [];
      let inProgress: Record<string, any> | undefined;
      if (opts.inProgress && opened.ok) {
        const ok = await this.openInProgress(page, opts.type || 'draft', trace);
        const pageInfo = await page
          .evaluate(() => ({ text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 600) }))
          .catch(() => ({ text: '' }));
        inProgress = { opened: ok, url: page.url(), chips: await this.chipStates(page), items: ok ? (await this.readListPage(page, 'in-progress')).slice(0, 15) : [], ...pageInfo };
      }
      if (opts.shot) await page.screenshot({ path: opts.shot, fullPage: false }).catch((e: any) => trace.push(`screenshot failed: ${String(e.message).slice(0, 80)}`));
      return { ...opened, chips, items: items.slice(0, 15), trace, inProgress };
    } finally {
      this.browserService.release('saved-jobs');
    }
  }
}
