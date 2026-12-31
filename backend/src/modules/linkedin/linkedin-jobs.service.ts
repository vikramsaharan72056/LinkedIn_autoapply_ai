import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Page, Locator } from 'playwright';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { BrowserService } from '../browser/browser.service';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { preScore } from './prescore';
import { guardPosting, guardSummary } from '../assessment/posting-guard';

export interface ScannedCard {
  linkedinJobId: string;
  title: string;
  company: string;
  location: string;
  isEasyApply: boolean;
  alreadyApplied: boolean;
  promoted: boolean;
}

export interface ExtractedJob {
  linkedinJobId: string;
  url: string;
  title: string;
  company: string;
  location: string;
  applicantsText: string;
  postedText: string;
  jdText: string;
  isEasyApply: boolean;
  alreadyApplied: boolean;
  isClosed: boolean;
  isRemote: boolean;
  salaryRaw: string;
  /** Employer's own apply link, when the page shows one (employer-site jobs). */
  employerUrl?: string;
}

export interface ScanResult {
  scanned: number;
  saved: number;
  jobs: Job[];
  warnings: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

/**
 * Reads jobs from the LinkedIn Jobs tab that is open in the user's Chrome.
 * All selectors have fallbacks and text-based detection because LinkedIn
 * renames classes frequently.
 */
@Injectable()
export class LinkedInJobsService {
  private readonly logger = new Logger(LinkedInJobsService.name);
  private scanning = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browserService: BrowserService,
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  private emit(stage: string, status: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.eventsGateway.server?.emit('hunt:status', {
      stage,
      status,
      timestamp: new Date().toLocaleTimeString(),
      ...extra,
    });
  }

  static jobIdFromUrl(url: string): string | null {
    const view = url.match(/\/jobs\/view\/(\d+)/);
    if (view) return view[1];
    const cur = url.match(/currentJobId=(\d+)/);
    if (cur) return cur[1];
    return null;
  }

  static canonicalUrl(jobId: string): string {
    return `https://www.linkedin.com/jobs/view/${jobId}/`;
  }

  // -------------------------------------------------------------------
  // Job list scanning
  // -------------------------------------------------------------------

  async debugSearch(url: string): Promise<Record<string, any>> {
    if (this.browserService.busy && this.browserService.busy !== 'debug-search') throw new Error(`LinkedIn view busy (${this.browserService.busy})`);
    this.browserService.acquire('debug-search');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(url);
      if (!page.url().includes('keywords=')) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(6000);
      await this.loadAllCards(page);
      return await page.evaluate(() => {
        const ids = new Map<string, string[]>();
        const add = (id: string, how: string) => ids.set(id, [...(ids.get(id) || []), how]);
        document.querySelectorAll('a[href]').forEach((a) => {
          const h = (a as HTMLAnchorElement).href;
          const m = h.match(/\/jobs\/view\/(\d{6,})/) || h.match(/currentJobId=(\d{6,})/);
          if (m) add(m[1], 'a:' + h.replace(/^https:\/\/www\.linkedin\.com/, '').slice(0, 60));
        });
        document.querySelectorAll('*').forEach((el) => {
          for (const at of Array.from(el.attributes)) {
            const m = at.value.match(/^(?:urn:li:\w+:)?(\d{9,11})$/);
            if (m && at.name !== 'id') add(m[1], `${el.tagName.toLowerCase()}[${at.name}]`);
          }
        });
        const sample = [...ids.keys()].slice(0, 3).map((id) => {
          const el = document.querySelector(`[data-job-id="${id}"], [data-occludable-job-id="${id}"], a[href*="${id}"]`);
          let c: Element | null = el;
          for (let i = 0; i < 5 && c?.parentElement && (c.textContent || '').length < 80; i++) c = c.parentElement;
          return { id, tag: c?.tagName, cls: (c?.className || '').toString().slice(0, 100), text: (c?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200), html: (c?.outerHTML || '').slice(0, 700) };
        });
        // New search-results layout: cards without ids. Find repeated elements that look like job cards.
        const col = document.querySelector('[componentkey="SearchResultsMainContent"]') || document.body;
        const cards = Array.from(col.querySelectorAll('[role="button"], [data-view-name], [componentkey], li')).filter((el) => /ago|Easy Apply|applicant/i.test(el.textContent || '') && (el.textContent || '').length < 600 && (el.textContent || '').length > 40);
        const outer = cards.filter((el) => !cards.some((o) => o !== el && o.contains(el) && (o.textContent || '').length < 600));
        const cardInfo = outer.slice(0, 6).map((el) => ({
          tag: el.tagName,
          attrs: Array.from(el.attributes).map((a) => `${a.name}=${a.value.slice(0, 50)}`).filter((a) => !a.startsWith('class=') && !a.startsWith('style=')),
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 150),
          childLinks: Array.from(el.querySelectorAll('a[href]')).map((a) => (a as HTMLAnchorElement).href.slice(0, 80)),
        }));
        return { url: location.href, idCount: ids.size, ids: [...ids.entries()].slice(0, 30).map(([k, v]) => `${k}: ${[...new Set(v)].slice(0, 3).join(' | ')}`), cards: outer.length, cardInfo, title: document.title, sampleHtml: sample[0]?.html };
      });
    } finally {
      this.browserService.release('debug-search');
    }
  }

  /** Scroll the results list so LinkedIn renders every card on the page. */
  private async loadAllCards(page: Page): Promise<void> {
    const listSelectors = [
      '.scaffold-layout__list > div',
      '.scaffold-layout__list',
      '.jobs-search-results-list',
      'ul.jobs-search__results-list',
    ];
    for (const sel of listSelectors) {
      const el = page.locator(sel).first();
      if ((await el.count()) === 0) continue;
      for (let i = 0; i < 12; i++) {
        const done = await el
          .evaluate((node: HTMLElement) => {
            const before = node.scrollTop;
            node.scrollTop = node.scrollTop + Math.max(400, node.clientHeight * 0.8);
            return node.scrollTop === before;
          })
          .catch(() => true);
        await jitter(250, 600);
        if (done) break;
      }
      await el.evaluate((node: HTMLElement) => (node.scrollTop = 0)).catch(() => undefined);
      return;
    }
    // Fallback: scroll the window.
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1200);
      await jitter(200, 400);
    }
  }

  /**
   * One locator per job. The selectors are tried in order and NOT unioned,
   * because the list item and the card div inside it would both match and
   * every job would be counted twice.
   */
  private async cardLocator(page: Page): Promise<Locator> {
    for (const sel of [
      'div[role="button"][componentkey^="job-card-component-ref-"]',
      'li[data-occludable-job-id]',
      'div[data-job-id].job-card-container',
      'li.jobs-search-results__list-item',
      'ul.jobs-search__results-list > li',
    ]) {
      const loc = page.locator(sel);
      if ((await loc.count()) > 0) return loc;
    }
    return page.locator('li[data-occludable-job-id]');
  }

  private async readCard(card: Locator): Promise<ScannedCard | null> {
    const data = await card
      .evaluate((el: HTMLElement) => {
        const text = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
        const id =
          el.getAttribute('data-occludable-job-id') ||
          el.getAttribute('data-job-id') ||
          el.querySelector('[data-job-id]')?.getAttribute('data-job-id') ||
          (el.querySelector('a[href*="/jobs/view/"]') as HTMLAnchorElement | null)?.href?.match(/\/jobs\/view\/(\d+)/)?.[1] ||
          // Search-results layout (Nov 2026): <div role="button" componentkey="job-card-component-ref-<id>">, no links.
          (el.getAttribute('componentkey') || '').match(/job-card-component-ref-(\d+)/)?.[1] ||
          '';
        const titleEl =
          el.querySelector('.job-card-list__title--link strong') ||
          el.querySelector('.job-card-list__title--link') ||
          el.querySelector('.job-card-container__link strong') ||
          el.querySelector('.job-card-container__link') ||
          el.querySelector('a[href*="/jobs/view/"]') ||
          el.querySelector('h3');
        const companyEl =
          el.querySelector('.artdeco-entity-lockup__subtitle') ||
          el.querySelector('.job-card-container__primary-description') ||
          el.querySelector('.job-card-container__company-name') ||
          el.querySelector('h4');
        const locEl =
          el.querySelector('.job-card-container__metadata-wrapper li') ||
          el.querySelector('.artdeco-entity-lockup__caption') ||
          el.querySelector('.job-card-container__metadata-item') ||
          el.querySelector('.job-search-card__location');
        const full = text(el.innerText);
        const footer = Array.from(el.querySelectorAll('.job-card-container__footer-item, .job-card-container__footer-job-state, .job-card-list__footer-wrapper li'))
          .map((n) => text(n.textContent))
          .join(' | ');
        const easy = /easy apply/i.test(footer) || /easy apply/i.test(full) || !!el.querySelector('li-icon[type="linkedin-bug"]');
        // The search-results layout has no footer element: its status line reads "Applied · ..." in the card text.
        const applied = /\bapplied\b/i.test(footer) || /\bApplied\s+\d|\bApplied\b/.test(footer) || (!footer && /(^|\n)\s*Applied\b/.test(el.innerText || ''));
        const promoted = /promoted/i.test(footer);
        let title = text(titleEl?.textContent);
        // That layout also has no title/company classes: lines are "<title> (Verified job)", "<title>", "<company>", "<location>".
        const lines = (el.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
        let companyFallback = '';
        let locationFallback = '';
        if (!title && lines.length) {
          title = lines[0].replace(/^Selected,\s*/i, '').replace(/\s*\(Verified job\)\s*$/i, '');
          const rest = lines.slice(1).filter((l) => l !== title && !/^selected,/i.test(l));
          companyFallback = rest[0] || '';
          locationFallback = rest[1] && !/ago|applicant|connection/i.test(rest[1]) ? rest[1] : '';
        }
        // Title links often repeat the title for screen readers ("X X with verification").
        if (title) {
          const half = Math.floor(title.length / 2);
          const a = title.slice(0, half).trim();
          const b = title.slice(half).trim();
          if (a && (b === a || b.startsWith(a))) title = a;
          title = title.replace(/\s*with verification\s*$/i, '');
        }
        return {
          id,
          title,
          company: text(companyEl?.textContent) || companyFallback,
          location: text(locEl?.textContent) || locationFallback,
          easy,
          applied,
          promoted,
        };
      })
      .catch(() => null);
    if (!data || !data.id) return null;
    return {
      linkedinJobId: data.id,
      title: data.title || 'Unknown Position',
      company: data.company || 'Unknown Company',
      location: data.location,
      isEasyApply: data.easy,
      alreadyApplied: data.applied,
      promoted: data.promoted,
    };
  }

  /** Reads the right-hand job details pane of the current page. */
  async extractDetailsPane(page: Page): Promise<Omit<ExtractedJob, 'linkedinJobId' | 'url'>> {
    // Expand "Show more" in the description if present.
    for (const sel of [
      '.jobs-description__footer button',
      'button[aria-label*="see more"]',
      'button.jobs-description__footer-button',
      '.show-more-less-html__button--more',
    ]) {
      const btn = page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click({ timeout: 2000 }).catch(() => undefined);
        await jitter(300, 600);
        break;
      }
    }

    return page.evaluate(() => {
      const text = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
      const q = (sels: string[]) => {
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el && text(el.textContent)) return el;
        }
        return null;
      };
      const titleEl = q([
        '.job-details-jobs-unified-top-card__job-title h1',
        '.job-details-jobs-unified-top-card__job-title',
        'h1.t-24',
        '.jobs-unified-top-card__job-title',
        '.top-card-layout__title',
        'main h1',
      ]);
      const companyEl = q([
        '.job-details-jobs-unified-top-card__company-name a',
        '.job-details-jobs-unified-top-card__company-name',
        '.jobs-unified-top-card__company-name a',
        '.jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
      ]);
      const descEl = q([
        '.job-details-jobs-unified-top-card__primary-description-container',
        '.job-details-jobs-unified-top-card__tertiary-description-container',
        '.jobs-unified-top-card__primary-description',
        '.jobs-unified-top-card__subtitle-primary-grouping',
      ]);
      const jdEl = q([
        '#job-details',
        '.jobs-description__content',
        '.jobs-description-content__text',
        '.jobs-box__html-content',
        '.description__text',
      ]);
      let descText = text(descEl?.textContent);

      // ---- Fallbacks for the LinkedIn Windows app's standalone job page, which has
      // obfuscated class names, no <h1> and no #job-details. Anchor on the
      // "About the job" heading and on the window title "Title | Company | LinkedIn".
      let jdFallback = '';
      if (!jdEl) {
        const heading = Array.from(document.querySelectorAll('h1, h2, h3, h4')).find((h) => /^about the job$/i.test(text(h.textContent)));
        if (heading) {
          let container: HTMLElement | null = heading.parentElement;
          let hops = 0;
          while (container && (container.innerText || '').length < 600 && hops < 6) {
            container = container.parentElement;
            hops++;
          }
          if (container) {
            jdFallback = (container.innerText || '')
              .replace(/^\s*About the job\s*/i, '')
              // Drop trailing sections the container may also hold.
              .split(/\n\s*(Set alert for similar jobs|About the company|More jobs|Application status)\s*\n/i)[0]
              .trim();
          }
        }
      }
      const titleParts = (document.title || '').split(/\s\|\s/).map(text);
      const titleFallback = titleParts.length >= 3 ? titleParts[0] : '';
      const companyFallback = titleParts.length >= 3 ? titleParts[1] : '';
      if (!descText) {
        // Look for the "Location · time ago · N applicants" line near the top of the page.
        const lines = (document.body.innerText || '').split('\n').map(text).filter(Boolean).slice(0, 80);
        descText = lines.find((l) => /[·•]/.test(l) && /(ago|applicants|people clicked apply|Promoted|Remote|Hybrid|On-site)/i.test(l)) || '';
      }

      // "Ahmedabad, Gujarat, India · 2 days ago · 45 applicants"
      const parts = descText.split(/\s[·•]\s|\s\|\s/).map(text).filter(Boolean);
      let location = parts.find((p) => !/ago|applicants|clicked apply|promoted|easy apply/i.test(p)) || parts[0] || '';
      let postedText = parts.find((p) => /ago|today|yesterday|reposted/i.test(p)) || '';
      let applicantsText =
        parts.find((p) => /applicant|people clicked apply/i.test(p)) ||
        text(document.querySelector('.jobs-unified-top-card__applicant-count, .jobs-details-top-card__bullet')?.textContent);
      if (!applicantsText) {
        const m = document.body.innerText.match(/(Over\s+)?\d[\d,]*\s+(applicants?|people clicked apply)/i);
        if (m) applicantsText = m[0];
      }
      // "Over 100 applicantsPromoted by hirer" -> keep only the count phrase.
      const am = applicantsText.match(/(Over\s+)?\d[\d,]*\s+(applicants?|people clicked apply)/i);
      if (am) applicantsText = am[0];
      const promoted = /promoted/i.test(descText);
      if (promoted && !postedText) postedText = 'Promoted';
      const insights = Array.from(
        document.querySelectorAll('.job-details-jobs-unified-top-card__job-insight, .job-details-preferences-and-skills__pill, .jobs-unified-top-card__job-insight'),
      )
        .map((n) => text(n.textContent))
        .join(' | ');
      const salaryMatch = insights.match(/(₹|\$|€|£|INR|USD)\s?[\d,.]+\s?(k|K|L|LPA|lakh|Lakh)?(\s?(-|to)\s?(₹|\$|€|£)?\s?[\d,.]+\s?(k|K|L|LPA|lakh|Lakh)?)?(\s?\/\s?(yr|year|month|mo))?/);
      const salaryRaw = salaryMatch ? salaryMatch[0] : '';
      const bodyText = document.body.innerText;
      const applyBtns = Array.from(document.querySelectorAll('button')).map((b) => text(b.textContent) + ' ' + (b.getAttribute('aria-label') || ''));
      // A saved draft turns the button into "Continue" / "Continue applying": still an Easy Apply job.
      const draftBtns = Array.from(document.querySelectorAll('.jobs-apply-button--top-card button, button.jobs-apply-button, .jobs-s-apply button, .jobs-unified-top-card button, .job-details-jobs-unified-top-card button')).map(
        (b) => text(b.textContent) + ' ' + (b.getAttribute('aria-label') || ''),
      );
      const hasDraftContinue = draftBtns.some((t) => /^\s*continue(\s+applying| application)?\b/i.test(t) || /continue applying/i.test(t));
      const isEasyApply = applyBtns.some((t) => /easy apply/i.test(t)) || /Easy Apply/.test(insights) || hasDraftContinue;
      const isClosed = /No longer accepting applications|This job is no longer available|job has been closed|position has been filled|This job is unavailable/i.test(bodyText);
      const alreadyApplied =
        /Applied\s+\d+\s+\w+\s+ago|Application submitted|You applied|See application|^Application status$/im.test(bodyText) &&
        !/Easy Apply/.test(applyBtns.join(' ')) &&
        !hasDraftContinue;
      const jdText = (jdEl as HTMLElement | null)?.innerText?.trim() || text(jdEl?.textContent) || jdFallback;
      const isRemote = /remote/i.test(`${location} ${insights} ${descText}`) || /\bremote\b/i.test(jdText.slice(0, 1200));
      // Employer-site jobs: an Apply link that leaves LinkedIn (sometimes wrapped in linkedin.com/redir?url=...).
      let employerUrl = '';
      for (const a of Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[]) {
        if (!/^\s*apply\b/i.test(text(a.textContent) || a.getAttribute('aria-label') || '')) continue;
        let href = a.href;
        try {
          const u = new URL(href);
          if (/linkedin\.com$/.test(u.hostname) && u.searchParams.get('url')) href = u.searchParams.get('url') || href;
        } catch {
          /* keep href */
        }
        if (!/linkedin\.com/i.test(href)) {
          employerUrl = href;
          break;
        }
      }
      return {
        employerUrl,
        title: text(titleEl?.textContent) || titleFallback || 'Unknown Position',
        company: text(companyEl?.textContent) || companyFallback || 'Unknown Company',
        location,
        postedText,
        applicantsText: applicantsText || '',
        jdText,
        isEasyApply,
        alreadyApplied,
        isClosed,
        isRemote,
        salaryRaw,
      };
    });
  }

  /** Extracts whatever job is currently open in the details pane / view page. */
  async extractActiveJob(page?: Page): Promise<ExtractedJob> {
    const p = page || (await this.browserService.findLinkedInPage());
    if (!p) throw new Error('No LinkedIn tab found in Chrome. Open LinkedIn Jobs first.');
    const jobId = LinkedInJobsService.jobIdFromUrl(p.url());
    if (!jobId) {
      throw new Error(`The active LinkedIn tab (${p.url()}) does not have a job selected.`);
    }
    // The job view (especially the standalone /jobs/view page in the Windows app) renders its
    // description well after domcontentloaded; poll instead of failing on the first read.
    let details = await this.extractDetailsPane(p);
    const deadline = Date.now() + 25000;
    while (!details.jdText && !details.isClosed && Date.now() < deadline) {
      await sleep(1500);
      details = await this.extractDetailsPane(p);
    }
    if (!details.jdText && details.isClosed) {
      // Closed postings often show no description at all; record them as closed rather than as stubs.
      details = { ...details, jdText: 'This posting is closed: LinkedIn shows "No longer accepting applications".' };
    }
    if (!details.jdText) {
      throw new Error('Could not read the job description from the details pane.');
    }
    return { ...details, linkedinJobId: jobId, url: LinkedInJobsService.canonicalUrl(jobId) };
  }

  private async upsertJob(extracted: ExtractedJob, card?: ScannedCard): Promise<Job> {
    const filters = this.settingsService.getRaw().filters;
    const ps = preScore(
      {
        title: extracted.title,
        company: extracted.company,
        location: extracted.location,
        jdText: extracted.jdText,
        isEasyApply: extracted.isEasyApply || !!card?.isEasyApply,
        alreadyApplied: extracted.alreadyApplied || !!card?.alreadyApplied,
        applicantsText: extracted.applicantsText,
        isRemote: extracted.isRemote,
      },
      filters,
    );
    let job = await this.jobRepo.findOne({ where: [{ url: extracted.url }, { linkedinJobId: extracted.linkedinJobId }] });
    if (!job) {
      job = this.jobRepo.create({ url: extracted.url, platform: JobPlatform.LINKEDIN, source: 'scan' });
    }
    job.linkedinJobId = extracted.linkedinJobId;
    job.title = extracted.title;
    job.company = extracted.company;
    job.location = extracted.location;
    job.applicantsText = extracted.applicantsText;
    job.postedText = extracted.postedText;
    if (extracted.jdText) {
      // Posting guard: strip invisible characters, record instruction-shaped text aimed at the screening model.
      const g = guardPosting(extracted.jdText);
      job.jdText = g.cleaned;
      job.guardRisk = g.risk;
      job.guardFindings = guardSummary(g);
    }
    job.isEasyApply = extracted.isEasyApply || !!card?.isEasyApply;
    job.alreadyApplied = extracted.alreadyApplied || !!card?.alreadyApplied;
    job.isClosed = !!extracted.isClosed;
    job.isRemote = extracted.isRemote;
    job.salaryRaw = extracted.salaryRaw || job.salaryRaw;
    // Employer-site jobs keep the employer's link when the page shows one; otherwise the LinkedIn page (its Apply leads there).
    job.applyUrl = (!job.isEasyApply && extracted.employerUrl) || extracted.url;
    job.preScore = ps.score;
    job.preScoreReasons = ps.reasons;
    if (job.isClosed) {
      job.preScore = 0;
      job.preScoreReasons = ['Posting closed (no longer accepting applications)'];
      job.filterReason = 'Closed';
    } else if (!ps.eligible && job.assessmentStatus === AssessmentStatus.NONE) {
      job.filterReason = ps.reasons.join('; ');
    }
    return this.jobRepo.save(job);
  }

  /** Saves the job currently open in the pane and returns it. */
  async captureActiveJob(): Promise<Job> {
    const extracted = await this.extractActiveJob();
    const job = await this.upsertJob(extracted);
    this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
    return job;
  }

  /**
   * Scans the job list on the open LinkedIn Jobs page: clicks each card, reads
   * the details pane, saves the job and pre-scores it.
   */
  async scanJobList(opts: { maxJobs?: number; skipApplied?: boolean; onlyEasyApply?: boolean } = {}): Promise<ScanResult> {
    if (this.scanning) throw new Error('A scan is already running');
    const owner = this.browserService.busy === 'email-alerts' ? 'email-alerts' : 'scan';
    this.browserService.acquire(owner);
    this.scanning = true;
    const maxJobs = opts.maxJobs ?? 25;
    const warnings: string[] = [];
    const saved: Job[] = [];
    try {
      const page = await this.browserService.findLinkedInPage();
      if (!page) throw new Error('No LinkedIn tab found in Chrome. Open LinkedIn Jobs first.');
      if (!(await this.browserService.isLoggedIn(page))) {
        throw new Error('LinkedIn tab is not logged in. Log in inside Chrome and retry.');
      }
      await page.bringToFront().catch(() => undefined);
      this.emit('scan_started', `Scanning job list on ${page.url()}`);

      await this.loadAllCards(page);
      const cards = await this.cardLocator(page);
      const total = await cards.count();
      if (total === 0) {
        // Single job view page: just capture the active job.
        if (LinkedInJobsService.jobIdFromUrl(page.url())) {
          const job = await this.captureActiveJob();
          return { scanned: 1, saved: 1, jobs: [job], warnings };
        }
        throw new Error('No job cards found. Open a LinkedIn Jobs search or collection page.');
      }
      this.emit('scan_progress', `Found ${total} job cards`);

      let scanned = 0;
      for (let i = 0; i < total && scanned < maxJobs; i++) {
        if (this.browserService.yieldRequested) {
          warnings.push('Scan stopped early: an Easy Apply run needs the LinkedIn view');
          break;
        }
        const card = cards.nth(i);
        const meta = await this.readCard(card);
        if (!meta) continue;
        scanned++;
        if (opts.skipApplied !== false && meta.alreadyApplied) {
          this.emit('scan_progress', `Skipping already applied: ${meta.title}`);
          continue;
        }
        if (opts.onlyEasyApply !== false && !meta.isEasyApply) {
          this.emit('scan_progress', `Skipping (no Easy Apply): ${meta.title} @ ${meta.company}`);
          continue;
        }
        try {
          await card.scrollIntoViewIfNeeded().catch(() => undefined);
          const link = card.locator('a[href*="/jobs/view/"], .job-card-list__title--link, .job-card-container__link').first();
          if ((await link.count()) > 0) {
            await link.click({ timeout: 4000 });
          } else {
            await card.click({ timeout: 4000 });
          }
          // Wait until the URL carries this job id: that is the only reliable
          // signal that the details pane has switched to the clicked card.
          const synced = await page
            .waitForFunction((id) => location.href.includes(id), meta.linkedinJobId, { timeout: 10000 })
            .then(() => true)
            .catch(() => false);
          if (!synced) {
            warnings.push(`${meta.title} @ ${meta.company}: details pane did not open (skipped)`);
            this.emit('scan_progress', `Skipping ${meta.title}: pane did not switch`);
            continue;
          }
          // Let the pane finish rendering the description for the new job.
          await page
            .waitForFunction(() => {
              const el = document.querySelector('#job-details, .jobs-description__content');
              return !!el && (el.textContent || '').trim().length > 50;
            }, undefined, { timeout: 8000 })
            .catch(() => undefined);
          await jitter(900, 1600);
          if (LinkedInJobsService.jobIdFromUrl(page.url()) !== meta.linkedinJobId) {
            warnings.push(`${meta.title} @ ${meta.company}: pane changed under us (skipped)`);
            continue;
          }
          const details = await this.extractDetailsPane(page);
          const extracted: ExtractedJob = {
            ...details,
            title: details.title !== 'Unknown Position' ? details.title : meta.title,
            company: details.company !== 'Unknown Company' ? details.company : meta.company,
            location: details.location || meta.location,
            linkedinJobId: meta.linkedinJobId,
            url: LinkedInJobsService.canonicalUrl(meta.linkedinJobId),
          };
          if (!extracted.jdText) {
            warnings.push(`No description read for ${meta.title} @ ${meta.company}`);
          }
          const job = await this.upsertJob(extracted, meta);
          saved.push(job);
          this.emit('scan_progress', `${scanned}/${Math.min(total, maxJobs)} ${job.title} @ ${job.company} (pre-score ${job.preScore})`);
          this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
        } catch (err: any) {
          warnings.push(`${meta.title} @ ${meta.company}: ${err.message}`);
          this.logger.warn(`Card ${i} failed: ${err.message}`);
        }
      }
      saved.sort((a, b) => (b.preScore ?? 0) - (a.preScore ?? 0));
      this.emit('scan_done', `Scan complete: ${saved.length} jobs saved`);
      return { scanned, saved: saved.length, jobs: saved, warnings };
    } finally {
      this.scanning = false;
      if (owner === 'scan') this.browserService.release('scan');
    }
  }

  /**
   * Read the result cards of a LinkedIn job search (title, company, location, id) without opening any of them.
   * The caller holds the view lock. Used by the screenshot-apply flow to find a job the owner shared.
   */
  async searchCards(url: string, max = 40): Promise<ScannedCard[]> {
    const page = await this.browserService.getOrOpenLinkedInPage(url);
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await sleep(5000);
    if (!(await this.browserService.isLoggedIn(page))) throw new Error('LinkedIn is not logged in in the AutoApply Chrome');
    await this.loadAllCards(page);
    const cards = await this.cardLocator(page);
    const total = Math.min(await cards.count(), max);
    const out: ScannedCard[] = [];
    for (let i = 0; i < total; i++) {
      const meta = await this.readCard(cards.nth(i)).catch(() => null);
      if (meta?.linkedinJobId) out.push(meta);
    }
    return out;
  }

  /** Open a job's own page and save it (title, description, Easy Apply, closed, already applied). Caller holds the lock. */
  async captureById(id: string): Promise<Job> {
    const page = await this.browserService.getOrOpenLinkedInPage();
    let lastErr: any = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      await LinkedInJobsService.gotoJob(page, LinkedInJobsService.canonicalUrl(id), id);
      await jitter(1500, 2500);
      try {
        return await this.captureActiveJob();
      } catch (err: any) {
        lastErr = err;
        await sleep(2500);
      }
    }
    throw lastErr || new Error('capture failed');
  }

  /** Navigate the LinkedIn tab to a job so the apply engine can work on it. */
  async openJob(job: Job): Promise<Page> {
    const page = await this.browserService.getOrOpenLinkedInPage();
    const target = job.linkedinJobId ? LinkedInJobsService.canonicalUrl(job.linkedinJobId) : job.url;
    // Only a /jobs/view/<id> page counts as "already there": a search page with currentJobId=<id> may show another
    // job in its detail pane (dFarm 11 Dec 2026 showed Meritto's and failed with "no Easy Apply button").
    const onView = (page.url().match(/\/jobs\/view\/(\d+)/) || [])[1] || null;
    if (!job.linkedinJobId || onView !== job.linkedinJobId) {
      await LinkedInJobsService.gotoJob(page, target, job.linkedinJobId);
      await jitter(1500, 2500);
    }
    await page.bringToFront().catch(() => undefined);
    return page;
  }

  /**
   * Navigate to a job URL. The LinkedIn Windows app immediately redirects
   * /jobs/view/<id>/ to a canonical URL with tracking params, which makes
   * page.goto throw "interrupted by another navigation" / ERR_ABORTED even
   * though the page is loading fine. Tolerate that and wait for the id to
   * appear in the URL instead.
   */
  static async gotoJob(page: Page, url: string, jobId?: string | null): Promise<void> {
    const expectId = jobId || LinkedInJobsService.jobIdFromUrl(url);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      } catch (err: any) {
        const msg = String(err?.message || '');
        // Redirect races and slow loads are both fine: we verify the URL / load state below.
        if (!/interrupted by another navigation|ERR_ABORTED|frame was detached|Timeout \d+ms exceeded/i.test(msg)) throw err;
      }
      // Poll Playwright's own view of the URL (no JS execution in the page needed: the app's
      // main thread can be too busy for waitForFunction to answer while the page is in fact loaded).
      const deadline = Date.now() + 60000;
      let arrived = false;
      while (Date.now() < deadline) {
        const current = page.url();
        if (expectId ? current.includes(expectId) : current.startsWith(url.split('?')[0])) {
          arrived = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (arrived) {
        await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => undefined);
        await page.waitForLoadState('load', { timeout: 10000 }).catch(() => undefined);
        return;
      }
      if (attempt === 1) throw new Error(`Job page did not load: ${url} (view is at ${page.url().slice(0, 80)})`);
    }
  }

  /** The board's job table. `platform` keeps the LinkedIn and Hirist boards apart (default LinkedIn; 'all' for tools). */
  async listScanned(opts: { limit?: number; includeApplied?: boolean; platform?: 'linkedin' | 'hirist' | 'all' } = {}): Promise<Job[]> {
    const qb = this.jobRepo
      .createQueryBuilder('job')
      .where(
        opts.platform === 'hirist' ? 'job.platform = :h' : opts.platform === 'all' ? '((job.platform = :p AND job.linkedinJobId IS NOT NULL) OR job.platform = :h)' : '(job.platform = :p AND job.linkedinJobId IS NOT NULL)',
        { p: JobPlatform.LINKEDIN, h: JobPlatform.HIRIST },
      )
      .orderBy('job.updatedAt', 'DESC')
      .take(opts.limit ?? 100);
    if (!opts.includeApplied) qb.andWhere('job.alreadyApplied = false').andWhere('job.isClosed = false').andWhere("job.assessmentStatus <> 'skipped'")
        // Hide jobs we know are not Easy Apply (details captured, no Easy Apply button). Stubs without details stay.
        .andWhere("(job.isEasyApply = true OR length(coalesce(job.jdText, '')) <= 50)");
    return qb.getMany();
  }
}
