import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { Job } from '../../database/entities/job.entity';
import { BrowserService } from '../browser/browser.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { LinkedInJobsService } from './linkedin-jobs.service';

export interface HiringScanResult {
  profilesSeen: number;
  /** Contacts skipped because they were checked within the re-check window. */
  profilesSkipped: number;
  profilesVisited: number;
  jobLinksFound: number;
  saved: number;
  jobs: Job[];
  warnings: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

const MYNETWORK_URL = 'https://www.linkedin.com/mynetwork/';
const JOB_ID_RE = /\/jobs\/view\/(\d+)/;

/**
 * "People who are hiring for your role" on My Network: every card is a person whose
 * profile carries a "Hiring: <title>" banner. Each banner leads to one or more
 * /jobs/view/<id> postings. This service walks that path and imports the jobs
 * (source 'network'); pre-scoring and assessment then decide if they are worth applying to.
 */
@Injectable()
export class LinkedInHiringService {
  private readonly logger = new Logger(LinkedInHiringService.name);
  private running = false;
  lastRunAt: Date | null = null;
  lastSummary = '';
  progress: { profilesSeen: number; profilesSkipped: number; profilesVisited: number; jobLinksFound: number; saved: number } | null = null;

  /** Contacts already checked: backend/data/hiring-contacts.json (data/ is outside the TS watcher). */
  private readonly historyPath = path.resolve(process.cwd(), 'data', 'hiring-contacts.json');
  private history: Record<string, { visitedAt: string; jobIds: string[]; visits: number; name?: string; headline?: string }> = {};
  private lastProfileInfo: { name: string; headline: string } | null = null;

  private loadHistory(): void {
    try {
      if (fs.existsSync(this.historyPath)) this.history = JSON.parse(fs.readFileSync(this.historyPath, 'utf8')) || {};
    } catch (err: any) {
      this.logger.warn(`Could not read ${this.historyPath}: ${err.message}`);
      this.history = {};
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

  private recentlyChecked(profileUrl: string, recheckDays: number): boolean {
    const h = this.history[profileUrl];
    return !!h && Date.now() - new Date(h.visitedAt).getTime() < recheckDays * 86400_000;
  }

  historySummary(): { contacts: number; lastVisitedAt?: string } {
    this.loadHistory();
    const times = Object.values(this.history).map((h) => h.visitedAt).sort();
    return { contacts: times.length, lastVisitedAt: times[times.length - 1] };
  }

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browserService: BrowserService,
    private readonly eventsGateway: EventsGateway,
    private readonly linkedInJobs: LinkedInJobsService,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  private emit(stage: string, status: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString(), ...extra });
  }

  async scan(opts: { maxProfiles?: number; maxJobs?: number; recheckDays?: number; force?: boolean } = {}): Promise<HiringScanResult> {
    if (this.running) throw new Error('A hiring-contacts scan is already running');
    const maxProfiles = Math.max(1, opts.maxProfiles ?? 500);
    const maxJobs = Math.max(1, opts.maxJobs ?? 500);
    const recheckDays = opts.force ? 0 : Math.max(0, opts.recheckDays ?? 14);
    const result: HiringScanResult = { profilesSeen: 0, profilesSkipped: 0, profilesVisited: 0, jobLinksFound: 0, saved: 0, jobs: [], warnings: [] };
    this.loadHistory();

    this.browserService.acquire('network-hiring');
    this.running = true;
    this.progress = result;
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(MYNETWORK_URL);
      if (!/linkedin\.com\/mynetwork/.test(page.url())) {
        await page.goto(MYNETWORK_URL, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      }
      await this.settle(page, /mynetwork/);
      this.emit('network_open', 'Opened My Network; looking for "People who are hiring for your role"');

      let profiles = await this.collectHiringProfiles(page);
      // The section shows a handful of cards; "Show all" opens the full list.
      if (profiles.length < maxProfiles) {
        const more = await this.openShowAll(page);
        if (more) {
          await sleep(2500);
          const all = await this.collectHiringProfiles(page, true);
          if (all.length > profiles.length) profiles = all;
        }
      }
      result.profilesSeen = profiles.length;
      const fresh = profiles.filter((p) => !this.recentlyChecked(p, recheckDays));
      result.profilesSkipped = profiles.length - fresh.length;
      if (result.profilesSkipped) this.emit('network_skip', `${result.profilesSkipped} contact(s) already checked in the last ${recheckDays} days; skipping`);
      profiles = fresh;
      if (!profiles.length && !result.profilesSkipped) {
        result.warnings.push('No "People who are hiring for your role" section found on My Network (LinkedIn Premium shows it; scroll the page once and retry).');
        return result;
      }
      this.emit('network_profiles', `${profiles.length} hiring contact(s) found; visiting ${Math.min(profiles.length, maxProfiles)}`);

      const knownIds = new Set((await this.jobRepo.find({ select: ['linkedinJobId'] })).map((j) => j.linkedinJobId).filter(Boolean));
      const jobIds: string[] = [];

      for (const profileUrl of profiles.slice(0, maxProfiles)) {
        if (this.browserService.yieldRequested) {
          result.warnings.push('Stopped early: the LinkedIn view was needed for an application.');
          break;
        }
        if (jobIds.length >= maxJobs) break;
        result.profilesVisited++;
        try {
          const ids = await this.jobsFromProfile(page, profileUrl);
          const prev = this.history[profileUrl];
          this.history[profileUrl] = { visitedAt: new Date().toISOString(), jobIds: ids, visits: (prev?.visits ?? 0) + 1, name: this.lastProfileInfo?.name || prev?.name, headline: this.lastProfileInfo?.headline || prev?.headline };
          this.saveHistory();
          result.jobLinksFound += ids.length;
          for (const id of ids) {
            if (!knownIds.has(id) && !jobIds.includes(id)) jobIds.push(id);
          }
          this.emit('network_profile', `${this.slug(profileUrl)}: ${ids.length} job link(s)${ids.length ? ` (${ids.join(', ')})` : ''}`);
        } catch (err: any) {
          result.warnings.push(`${this.slug(profileUrl)}: ${String(err.message).slice(0, 120)}`);
        }
        await jitter(1200, 2500);
      }

      for (const id of jobIds.slice(0, maxJobs)) {
        if (this.browserService.yieldRequested) break;
        try {
          let job: Job | null = null;
          for (let attempt = 0; attempt < 2 && !job; attempt++) {
            await page.goto(`https://www.linkedin.com/jobs/view/${id}/`, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
            await this.settle(page, new RegExp(`/jobs/view/${id}`));
            await this.waitForJobBody(page);
            await jitter(800, 1500);
            try {
              job = await this.linkedInJobs.captureActiveJob();
            } catch (err: any) {
              if (attempt === 1) throw err;
              await sleep(3000);
            }
          }
          if (!job) continue;
          if (job.source === 'scan') {
            job.source = 'network';
            await this.jobRepo.save(job);
          }
          result.saved++;
          result.jobs.push(job);
          this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
          this.emit('network_job', `Saved ${job.title} @ ${job.company} (pre-score ${job.preScore ?? '-'}${job.isEasyApply ? ', Easy Apply' : ''})`);
        } catch (err: any) {
          result.warnings.push(`Job ${id}: ${String(err.message).slice(0, 120)}`);
        }
      }

      this.lastSummary = `${result.profilesVisited} profiles visited (${result.profilesSkipped} already checked), ${result.jobLinksFound} job links, ${result.saved} new jobs`;
      this.emit('network_done', `Hiring contacts scan done: ${this.lastSummary}`);
      this.eventsGateway.server?.emit('jobs:scanned', { jobs: result.jobs });
      return result;
    } finally {
      this.lastRunAt = new Date();
      this.running = false;
      this.browserService.release('network-hiring');
    }
  }

  /** Diagnostics: visible text and links of any LinkedIn page (company pages, posts, search results). */
  async pageText(url: string, opts: { scrolls?: number; maxChars?: number } = {}): Promise<{ url: string; title: string; text: string; links: string[]; images: { src: string; alt: string }[] }> {
    const free = !this.browserService.busy || this.browserService.busy === 'network-hiring';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('network-hiring');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(url);
      if (page.url().split('?')[0] !== url.split('?')[0]) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3500);
      for (let i = 0; i < (opts.scrolls ?? 3); i++) {
        await page.mouse.wheel(0, 1800).catch(() => undefined);
        await sleep(900);
      }
      // Expand "...more" buttons so post bodies are complete.
      await page
        .evaluate(() => {
          Array.from(document.querySelectorAll('button'))
            .filter((b) => /^(…more|\.\.\.more|see more|more)$/i.test((b.textContent || '').trim()))
            .slice(0, 30)
            .forEach((b) => (b as HTMLElement).click());
        })
        .catch(() => undefined);
      await sleep(1200);
      const max = opts.maxChars ?? 12000;
      return await page.evaluate(
        (limit: number) => ({
          url: location.href,
          title: document.title,
          text: (document.body.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, limit),
          links: Array.from(new Set(Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map((a) => a.href).filter((h) => /linkedin\.com\/(company|in|posts|feed\/update)\//.test(h)))).slice(0, 60),
          images: Array.from(document.querySelectorAll<HTMLImageElement>('img'))
            .filter((i) => i.naturalWidth >= 300 && /media\.licdn\.com/.test(i.src) && !/profile-displaybackgroundimage|profile-displayphoto/.test(i.src))
            .map((i) => ({ src: i.src, alt: (i.alt || '').slice(0, 120) }))
            .slice(0, 30),
        }),
        max,
      );
    } finally {
      this.browserService.release('network-hiring');
    }
  }

  /** Diagnostics: what the Hiring banner path looks like on one profile. */
  async debugProfile(profileUrl: string): Promise<any> {
    this.browserService.acquire('network-hiring');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage(profileUrl);
      await page.goto(profileUrl, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await this.settle(page, /\/in\//);
      await sleep(2500);
      const before = await page.evaluate(() => {
        const txt = (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim();
        const hiring = Array.from(document.querySelectorAll<HTMLElement>('a, button, div, span, p')).filter((e) => /^Hiring:/i.test(txt(e)) && txt(e).length < 200).slice(0, 5);
        const show = Array.from(document.querySelectorAll<HTMLElement>('a, button, span, div')).filter((e) => /^(show|view|see) jobs?$/i.test(txt(e))).slice(0, 5);
        return {
          url: location.href,
          hiring: hiring.map((e) => ({ tag: e.tagName, text: txt(e).slice(0, 120), href: (e as HTMLAnchorElement).href || null })),
          show: show.map((e) => ({ tag: e.tagName, text: txt(e), href: (e as HTMLAnchorElement).href || null, parentHref: (e.closest('a') as HTMLAnchorElement | null)?.href || null })),
          jobAnchors: Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/"]')).map((a) => a.href).slice(0, 10),
        };
      });
      const clicked = await page.evaluate(() => {
        const txt = (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim();
        const el = Array.from(document.querySelectorAll<HTMLElement>('a, button, span, div')).find((e) => /^(show|view|see) jobs?$/i.test(txt(e)));
        if (!el) return false;
        (el.closest('a, button') as HTMLElement | null || el).click();
        return true;
      }).catch(() => false);
      await sleep(3000);
      const after = await page.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('dialog, [role="dialog"], .artdeco-modal'));
        return {
          url: location.href,
          dialogs: dialogs.length,
          dialogText: dialogs.map((d) => (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300)),
          dialogAnchors: dialogs.flatMap((d) => Array.from(d.querySelectorAll<HTMLAnchorElement>('a')).map((a) => a.href)).slice(0, 20),
          allJobAnchors: Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/"]')).map((a) => a.href).slice(0, 10),
        };
      });
      await page.keyboard.press('Escape').catch(() => undefined);
      return { before, clicked, after };
    } finally {
      this.browserService.release('network-hiring');
    }
  }

  // ------------------------------------------------------------------ DOM helpers

  /** Profile links inside the "People who are hiring for your role" section (or the whole page on the Show-all view). */
  private async collectHiringProfiles(page: Page, wholePage = false): Promise<string[]> {
    if (wholePage) {
      // Infinite list: keep scrolling until two consecutive passes add nothing.
      let last = -1;
      let stable = 0;
      for (let i = 0; i < 60 && stable < 2; i++) {
        await page.mouse.wheel(0, 2500).catch(() => undefined);
        await sleep(900);
        const n = await page.evaluate(() => document.querySelectorAll('a[href*="/in/"]').length).catch(() => 0);
        if (n === last) stable++;
        else stable = 0;
        last = n;
      }
    } else {
      for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, 900).catch(() => undefined);
        await sleep(600);
      }
    }
    return page
      .evaluate((whole: boolean) => {
        const norm = (href: string) => {
          const m = href.match(/https?:\/\/www\.linkedin\.com\/in\/[^/?#]+/);
          return m ? m[0] + '/' : null;
        };
        const fromRoot = (root: ParentNode) => {
          const out: string[] = [];
          root.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]').forEach((a) => {
            const u = norm(a.href);
            if (u && !out.includes(u)) out.push(u);
          });
          return out;
        };
        if (!whole) {
          const heads = Array.from(document.querySelectorAll('h2, h3, p, span, div')).filter((e) => /hiring for your role/i.test(e.textContent || '') && (e.textContent || '').length < 80);
          for (const h of heads) {
            // Walk up until the container holds profile links.
            let node: HTMLElement | null = h as HTMLElement;
            for (let d = 0; d < 8 && node; d++) {
              const links = fromRoot(node);
              if (links.length >= 1 && node.querySelector('button, a')) {
                if (links.length >= 2 || d >= 3) return links;
              }
              node = node.parentElement;
            }
          }
          return [];
        }
        // Show-all view: every card with a "#HIRING" frame / Message button is a hiring contact.
        return fromRoot(document);
      }, wholePage)
      .catch(() => []);
  }

  private async openShowAll(page: Page): Promise<boolean> {
    const clicked = await page
      .evaluate(() => {
        const heads = Array.from(document.querySelectorAll('h2, h3, p, span, div')).filter((e) => /hiring for your role/i.test(e.textContent || '') && (e.textContent || '').length < 80);
        for (const h of heads) {
          let node: HTMLElement | null = h as HTMLElement;
          for (let d = 0; d < 8 && node; d++) {
            const btn = Array.from(node.querySelectorAll<HTMLElement>('a, button')).find((b) => /^\s*show all\s*$/i.test(b.textContent || ''));
            if (btn) {
              btn.click();
              return true;
            }
            node = node.parentElement;
          }
        }
        return false;
      })
      .catch(() => false);
    return clicked;
  }

  /** Opens a profile and returns the job ids its "Hiring" banner points to. */
  private async jobsFromProfile(page: Page, profileUrl: string): Promise<string[]> {
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await this.settle(page, /\/in\//);
    await jitter(1500, 2500);

    // Remember who this is (name + headline) so outreach can address them properly.
    try {
      const who = await page.evaluate(() => {
        const name = (document.querySelector('main h1')?.textContent || document.title.replace(/\s*\|\s*LinkedIn\s*$/i, '')).replace(/\s+/g, ' ').trim();
        const h1 = document.querySelector('main h1');
        let headline = '';
        let el: Element | null = h1 ? h1.parentElement : null;
        for (let hop = 0; el && hop < 4 && !headline; hop++, el = el.parentElement) {
          const texts = Array.from(el.querySelectorAll('div, span, p')).map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => t && t !== name && t.length > 8 && t.length < 160 && !/connections|followers|Contact info|He\/Him|She\/Her/i.test(t));
          if (texts.length) headline = texts[0];
        }
        return { name, headline };
      });
      this.lastProfileInfo = who;
    } catch {
      this.lastProfileInfo = null;
    }

    // 1. Direct links on the profile (single-job banner may link straight to /jobs/view/<id>).
    const direct = await this.jobLinksOnPage(page);
    if (direct.length) return direct;

    // 2. The "Hiring: ..." banner is a link to /in/<slug>/opportunities/hiring-opportunities/view/...
    //    which renders the "Open roles" list. Navigate there and read the job links.
    const hiringUrls: string[] = await page
      .evaluate(() => {
        const out: string[] = [];
        document.querySelectorAll<HTMLAnchorElement>('a[href*="/opportunities/hiring-opportunities/"]').forEach((a) => {
          if (a.href && !out.includes(a.href)) out.push(a.href);
        });
        return out;
      })
      .catch(() => []);
    if (!hiringUrls.length) return [];

    await page.goto(hiringUrls[0], { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await this.settle(page, /hiring-opportunities/);
    await sleep(2500);
    let ids = await this.jobLinksOnPage(page);
    if (!ids.length) {
      // Some builds render the roles as cards whose click (not href) opens the job; try the first title.
      const clicked = await page
        .evaluate(() => {
          const el = Array.from(document.querySelectorAll<HTMLElement>('a, button, h3, span')).find((e) => /is hiring/i.test(document.body.innerText) && e.closest('li, article, [class*="card"]') && (e.textContent || '').trim().length > 3 && e.tagName === 'A');
          if (!el) return false;
          el.click();
          return true;
        })
        .catch(() => false);
      if (clicked) {
        await sleep(2500);
        if (JOB_ID_RE.test(page.url())) ids = [page.url().match(JOB_ID_RE)![1]];
      }
    }
    return ids;
  }

  private async jobLinksOnPage(page: Page, dialogOnly = false): Promise<string[]> {
    return page
      .evaluate((dialogOnly: boolean) => {
        const roots: ParentNode[] = dialogOnly
          ? Array.from(document.querySelectorAll('dialog, [role="dialog"], .artdeco-modal'))
          : [document];
        const out: string[] = [];
        for (const r of roots) {
          r.querySelectorAll<HTMLAnchorElement>('a[href*="/jobs/view/"], a[href*="currentJobId="]').forEach((a) => {
            const m = a.href.match(/\/jobs\/view\/(\d+)/) || a.href.match(/currentJobId=(\d+)/);
            if (m && !out.includes(m[1])) out.push(m[1]);
          });
        }
        return out;
      }, dialogOnly)
      .catch(() => []);
  }

  /** The job view renders its description late; wait until "About the job" (or a closed notice) is on the page. */
  private async waitForJobBody(page: Page, timeoutMs = 25000): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ready = await page
        .evaluate(() => /About the job|No longer accepting applications|This job is no longer available/i.test(document.body.innerText || ''))
        .catch(() => false);
      if (ready) return true;
      await sleep(700);
    }
    return false;
  }

  private async settle(page: Page, urlRe: RegExp, timeoutMs = 20000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (urlRe.test(page.url())) {
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
        return;
      }
      await sleep(500);
    }
  }

  private slug(url: string): string {
    return (url.match(/\/in\/([^/]+)/) || [])[1] || url;
  }
}
