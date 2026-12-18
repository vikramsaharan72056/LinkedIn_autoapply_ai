import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { Job } from '../../database/entities/job.entity';
import { BrowserService } from '../browser/browser.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { SettingsService } from '../settings/settings.service';
import { LinkedInJobsService } from './linkedin-jobs.service';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

/** One post read from the home feed. */
export interface FeedPost {
  /** Stable id: the activity URN when the DOM exposes one, else a hash of author + text. */
  id: string;
  urn?: string;
  /** A sponsored post ("Promoted"): never a lead unless it links a LinkedIn job. */
  promoted?: boolean;
  author: { name: string; url: string; headline: string; kind: 'person' | 'company' | 'unknown' };
  text: string;
  jobIds: string[];
  externalLinks: string[];
  emails: string[];
  hashtags: string[];
  /** Why it was kept: the hiring phrases and the role/stack words that matched. */
  hiringMatches: string[];
  roleMatches: string[];
}

export type FeedLeadStatus = 'new' | 'imported' | 'contacted' | 'dismissed';

/** A hiring post worth acting on: a LinkedIn job behind it (imported) or a contact / email / external link. */
export interface FeedLead extends FeedPost {
  status: FeedLeadStatus;
  seenAt: string;
  lastSeenAt: string;
  timesSeen: number;
  /** Database ids of the jobs imported from this post. */
  importedJobIds: string[];
  note?: string;
}

export interface FeedScanResult {
  postsSeen: number;
  hiringPosts: number;
  jobLinks: number;
  newJobs: number;
  saved: number;
  jobs: Job[];
  newLeads: number;
  leads: FeedLead[];
  warnings: string[];
}

export const HIRING_RE = /\b(we(?:'| a)re hiring|we are hiring|now hiring|hiring (?:for|a|an|alert|now|immediately|urgently)|#hiring\w*|#jobopening\w*|#jobopportunit\w*|#jobalert|#vacanc\w*|#urgenthiring|#openings?|job opening|job openings|open position|open positions|open role|open roles|openings? for|vacanc(?:y|ies)|urgent(?:ly)? (?:requirement|opening|hiring)|immediate joiners?|looking (?:for|to hire) (?:a |an |)(?:[a-z.+#/-]+ ){0,4}(?:developer|engineer|architect|lead|intern|designer|analyst|manager|specialist|consultant|programmer|freelancer)s?|hiring:|is hiring|are hiring|job alert|walk-?in|send (?:me |us )?your (?:cv|resume|profile)|share (?:me |us )?your (?:cv|resume|profile)|drop your (?:cv|resume)|dm (?:me )?(?:your )?(?:cv|resume)|apply (?:here|at|via|through)|interested candidates|referral for)\b/gi;
const NOT_HIRING_RE = /\b(i got hired|i(?:'m| am) hiring managers|got the job|landed (?:a|my|the) (?:job|offer|role)|open to work|#opentowork|looking for (?:a )?(?:new )?(?:job|opportunit|role)s?\b(?! for)|i am looking for a (?:job|role))/i;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/**
 * The owner's LinkedIn home feed as a job source: scroll the feed in the app, keep the posts that announce hiring,
 * import the LinkedIn jobs they link to (source "feed", pre-scored, into the normal pipeline) and record the rest as
 * leads (author, text, emails, external links) the owner can act on from the board. Nothing is sent or applied.
 */
@Injectable()
export class LinkedInFeedService {
  private readonly logger = new Logger(LinkedInFeedService.name);
  private readonly leadsPath = path.resolve(process.cwd(), 'data', 'feed-leads.json');
  private leads: FeedLead[] | null = null;
  private running = false;
  lastRunAt: Date | null = null;
  lastSummary = '';
  progress: { postsSeen: number; hiringPosts: number; saved: number } = { postsSeen: 0, hiringPosts: 0, saved: 0 };

  static readonly FEED_URL = 'https://www.linkedin.com/feed/';

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browserService: BrowserService,
    private readonly eventsGateway: EventsGateway,
    private readonly settingsService: SettingsService,
    private readonly linkedInJobs: LinkedInJobsService,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  status() {
    const leads = this.load();
    return { running: this.running, lastRunAt: this.lastRunAt, lastSummary: this.lastSummary, progress: this.progress, leads: { total: leads.length, new: leads.filter((l) => l.status === 'new').length } };
  }

  // ------------------------------------------------------------------ leads store

  private load(): FeedLead[] {
    if (this.leads) return this.leads;
    try {
      this.leads = fs.existsSync(this.leadsPath) ? (JSON.parse(fs.readFileSync(this.leadsPath, 'utf8')) as FeedLead[]) : [];
    } catch {
      this.leads = [];
    }
    // Merge reposts of the same text (recorded before ids were keyed on the body): keep the first, union the links.
    const byKey = new Map<string, FeedLead>();
    for (const l of this.leads) {
      const key = this.bodyKey(l);
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, l);
        continue;
      }
      prev.timesSeen += l.timesSeen;
      prev.lastSeenAt = prev.lastSeenAt > l.lastSeenAt ? prev.lastSeenAt : l.lastSeenAt;
      prev.emails = Array.from(new Set([...prev.emails, ...l.emails]));
      prev.externalLinks = Array.from(new Set([...prev.externalLinks, ...l.externalLinks])).slice(0, 8);
      prev.importedJobIds = Array.from(new Set([...prev.importedJobIds, ...l.importedJobIds]));
      if (prev.status === 'new' && l.status !== 'new') prev.status = l.status;
    }
    if (byKey.size !== this.leads.length) this.leads = Array.from(byKey.values());
    return this.leads;
  }

  private save(): void {
    const all = this.load();
    if (all.length > 500) all.splice(500);
    fs.mkdirSync(path.dirname(this.leadsPath), { recursive: true });
    fs.writeFileSync(this.leadsPath, JSON.stringify(all, null, 2));
    this.eventsGateway.server?.emit('feed:update', this.status());
  }

  listLeads(status?: FeedLeadStatus): FeedLead[] {
    const all = this.load().slice().sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
    return status ? all.filter((l) => l.status === status) : all;
  }

  setLeadStatus(id: string, status: FeedLeadStatus, note?: string): FeedLead {
    const lead = this.load().find((l) => l.id === id);
    if (!lead) throw new Error('Lead not found');
    lead.status = status;
    if (note !== undefined) lead.note = note;
    this.save();
    return lead;
  }

  // ------------------------------------------------------------------ reading the feed

  private emit(stage: string, status: string) {
    this.eventsGateway.server?.emit('hunt:status', { stage, status, timestamp: new Date().toLocaleTimeString() });
  }

  private async openFeed(page: Page): Promise<boolean> {
    if (!/linkedin\.com\/feed\/?(\?|$|foryou)/.test(page.url())) {
      await page.goto(LinkedInFeedService.FEED_URL, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    }
    await sleep(3500);
    const ok = await page.evaluate(() => /\bFeed post\b|Start a post/.test(document.body.innerText || '')).catch(() => false);
    return ok;
  }

  /**
   * One scroll step down the feed. The feed is virtualised (posts leave the DOM as they scroll away), so the
   * caller reads the posts after every step instead of once at the end.
   */
  private async scrollStep(page: Page): Promise<void> {
    await page.mouse.move(640, 520).catch(() => undefined);
    await page.mouse.wheel(0, 1800).catch(() => undefined);
    await page.evaluate(() => window.scrollBy(0, 1800)).catch(() => undefined);
    await jitter(1100, 1700);
  }

  /** "…more" / "see more" expanders: click the visible ones so the full text (emails, links) is in the DOM. */
  private async expandMore(page: Page): Promise<void> {
    for (let round = 0; round < 2; round++) {
      const clicked: number = await page
        .evaluate(() => {
          let n = 0;
          Array.from(document.querySelectorAll('button, span[role="button"], a[role="button"]')).forEach((b) => {
            const t = (b.textContent || '').replace(/\s+/g, ' ').trim();
            if (/^(…\s*more|\.\.\.\s*more|see more|…more)$/i.test(t) && b.getClientRects().length > 0) {
              (b as HTMLElement).click();
              n++;
            }
          });
          return n;
        })
        .catch(() => 0);
      if (!clicked) break;
      await sleep(800);
    }
  }

  /** The posts currently in the DOM, found from their "Feed post" screen-reader headers. */
  private async readPosts(page: Page): Promise<Omit<FeedPost, 'id' | 'hiringMatches' | 'roleMatches'>[]> {
    const raw: { urn: string; attrs: string; promoted: boolean; authorText: string; authorName: string; authorUrl: string; authorHeadline: string; authorKind: string; text: string; links: string[] }[] = await page
      .evaluate(() => {
        const out: any[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const headers: Element[] = [];
        let node: Node | null;
        while ((node = walker.nextNode())) {
          const t = (node.textContent || '').replace(/\s+/g, ' ').trim();
          if (t === 'Feed post' && node.parentElement) headers.push(node.parentElement);
        }
        const isAuthorLink = (a: HTMLAnchorElement) => /linkedin\.com\/(in|company)\//.test(a.href) && !/\/company\/\d+\/admin/.test(a.href);
        for (const h of headers) {
          // Climb to the smallest ancestor that holds an author link and real text, but not a second post.
          let el: Element | null = h;
          let container: Element | null = null;
          for (let i = 0; i < 12 && el; i++, el = el.parentElement) {
            const txt = (el as HTMLElement).innerText || '';
            const markers = (txt.match(/\bFeed post\b/g) || []).length;
            if (markers > 1) break;
            if (el.querySelector('a[href*="/in/"], a[href*="/company/"]') && txt.length > 120) container = el;
          }
          if (!container) continue;
          const links = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]'));
          const textOf = (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim();
          const urnEl = container.closest('[data-urn], [data-id^="urn:li"], [data-activity-urn]') || container.querySelector('[data-urn], [data-id^="urn:li"], [data-activity-urn]');
          const urn = urnEl ? urnEl.getAttribute('data-urn') || urnEl.getAttribute('data-id') || urnEl.getAttribute('data-activity-urn') || '' : '';
          const attrs = Array.from(container.attributes)
            .map((a) => `${a.name}=${a.value.slice(0, 40)}`)
            .join(' ')
            .slice(0, 160);
          const text = ((container as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim().replace(/^Feed post\s*/, '');
          // The post header may start with social proof ("X and Y like this", "Followed by X", "X reposted this"):
          // links inside that prefix are not the author. The author link carries "Name • 2nd Headline" or the company name.
          const proof =
            text.match(/^(.{0,200}?\b(?:likes? this|like this|reposted this|commented(?: on this)?|replied|celebrates this|loves this|finds this insightful|supports this|follows? this page|reacted to this|shared this))\b/i) ||
            text.match(/^(Followed by .{1,80}?)(?=\s[A-Z][^\s]*\s)/);
          const prefix = proof ? proof[1] : '';
          const promoted = /\bPromoted\b/.test(text.slice(0, 300));
          const named = links.filter((a) => isAuthorLink(a) && textOf(a).length > 1 && !/likes? this|like this/i.test(textOf(a)));
          const author = named.find((a) => !prefix || !prefix.includes(textOf(a).split(/\s*•\s*/)[0].slice(0, 40))) || named[0] || links.find(isAuthorLink) || null;
          const authorText = author ? textOf(author) : '';
          const authorName = authorText.split(/\s*•\s*/)[0].replace(/\s*(?:\d[\d,.]*\s*followers|Promoted|Following)\s*$/i, '').slice(0, 80);
          let authorHeadline = authorText
            .split(/\s*•\s*/)
            .slice(1)
            .join(' • ')
            .replace(/^(?:1st|2nd|3rd\+?|Following)\s*/i, '')
            .trim();
          if (!authorHeadline && authorName) {
            const after = text.split(authorName)[1] || '';
            authorHeadline = after
              .replace(/^[\s•·]*(?:1st|2nd|3rd\+?|Following)?[\s•·]*/, '')
              .split(/(?:^|\s)(?:\d+(?:h|d|w|mo|m|y)|Follow|Following|Promoted|Contact us|\d[\d,]*\s+followers)\b/)[0]
              .trim();
          }
          out.push({
            urn,
            attrs,
            promoted,
            authorText: authorText.slice(0, 160),
            authorName,
            authorUrl: author ? author.href.split('?')[0] : '',
            authorHeadline: authorHeadline.slice(0, 160),
            authorKind: author ? (/\/company\//.test(author.href) ? 'company' : 'person') : 'unknown',
            text: text.slice(0, 4000),
            links: Array.from(new Set(links.map((a) => a.href))).filter((href) => !/linkedin\.com\/(in|company|feed|notifications|messaging|mynetwork)\/?/.test(href) || /\/jobs\/view\//.test(href)),
          });
        }
        return out;
      })
      .catch(() => []);
    return raw.map((r) => {
      // Links as anchors plus URLs typed into the text ("Apply Link: https://rb.gy/…"), which the app does not always linkify.
      const textUrls = (r.text.match(/https?:\/\/[^\s)\]'"<>]+/gi) || []).map((u) => u.replace(/[.,;:]+$/, ''));
      const allLinks = Array.from(new Set([...r.links, ...textUrls]));
      const jobIds = Array.from(new Set(allLinks.map((l) => l.match(/\/jobs\/view\/(\d{6,})/)?.[1]).filter((x): x is string => !!x)));
      const externalLinks = Array.from(new Set(allLinks.filter((l) => !/linkedin\.com\//.test(l) || /lnkd\.in/.test(l)))).slice(0, 8);
      const emails = Array.from(new Set((r.text.match(EMAIL_RE) || []).map((e) => e.toLowerCase()))).slice(0, 5);
      const hashtags = Array.from(new Set((r.text.match(/#[a-z0-9_]+/gi) || []).map((h) => h.toLowerCase()))).slice(0, 12);
      const text = r.text.slice(0, 3000);
      return { urn: r.urn || undefined, promoted: r.promoted, author: { name: r.authorName, url: r.authorUrl, headline: r.authorHeadline, kind: r.authorKind as FeedPost['author']['kind'] }, text, jobIds, externalLinks, emails, hashtags, attrs: r.attrs, authorText: r.authorText } as any;
    });
  }

  /** Hiring phrases and role/stack words (from Settings > Filters) that make a post relevant. */
  private classify(text: string): { hiringMatches: string[]; roleMatches: string[] } {
    const lower = text.toLowerCase();
    const hiringMatches = Array.from(new Set((text.match(HIRING_RE) || []).map((m) => m.toLowerCase()))).slice(0, 6);
    if (NOT_HIRING_RE.test(text) && hiringMatches.length < 2) return { hiringMatches: [], roleMatches: [] };
    const f = this.settingsService.getRaw().filters;
    const terms = Array.from(new Set([...(f.targetRoles || []), ...(f.targetTechStack || []), 'full stack', 'fullstack', 'mern', 'react', 'node', 'nestjs', 'typescript', 'javascript', 'python', 'ai engineer', 'llm', 'developer', 'software engineer'].map((t) => t.toLowerCase().trim()).filter(Boolean)));
    // Whole-word matches only ("express" must not match "express their pain", "react" must not match "reaction").
    const roleMatches = terms.filter((t) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(lower)).slice(0, 10);
    return { hiringMatches, roleMatches };
  }

  /** The post body without its header (social proof, author line, "5h • Edited", Follow), so reposts of the same text match. */
  private bodyKey(p: { author: { url: string; name: string }; text: string }): string {
    let body = p.text;
    const m = body.match(/\s(?:\d+(?:h|d|w|mo|m|y)|\d+ (?:hours?|days?|weeks?|months?) ago)\s(?:•\s*Edited\s)?(?:Follow(?:ing)?\s)?/);
    if (m && m.index !== undefined) body = body.slice(m.index + m[0].length);
    else if (p.author.name && body.includes(p.author.name)) body = body.slice(body.indexOf(p.author.name) + p.author.name.length);
    return `${p.author.url}|${body.replace(/\s+/g, ' ').trim().slice(0, 200).toLowerCase()}`;
  }

  private postId(p: { urn?: string; author: { url: string; name: string }; text: string }): string {
    if (p.urn) return p.urn.replace(/^urn:li:/, '');
    return createHash('sha1').update(this.bodyKey(p)).digest('hex').slice(0, 16);
  }

  // ------------------------------------------------------------------ scan

  async scan(opts: { maxPosts?: number; scrolls?: number; importJobs?: boolean; requireRoleMatch?: boolean } = {}): Promise<FeedScanResult> {
    if (this.running) throw new Error('A feed scan is already running');
    const free = !this.browserService.busy || this.browserService.busy === 'feed';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy}); try again in a minute`);
    const maxPosts = opts.maxPosts ?? 60;
    const scrolls = opts.scrolls ?? 10;
    const importJobs = opts.importJobs !== false;
    const requireRoleMatch = opts.requireRoleMatch !== false;
    const result: FeedScanResult = { postsSeen: 0, hiringPosts: 0, jobLinks: 0, newJobs: 0, saved: 0, jobs: [], newLeads: 0, leads: [], warnings: [] };
    this.running = true;
    this.progress = { postsSeen: 0, hiringPosts: 0, saved: 0 };
    this.browserService.acquire('feed');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      if (!(await this.openFeed(page))) {
        result.warnings.push(`The home feed did not render (landed on ${page.url()}).`);
        return result;
      }
      // 1. Read the posts after every scroll step (the feed drops posts from the DOM as they scroll away).
      const posts = new Map<string, FeedPost>();
      const collect = async () => {
        await this.expandMore(page);
        for (const p of await this.readPosts(page)) {
          const id = this.postId(p);
          if (posts.has(id)) continue;
          const cls = this.classify(p.text);
          posts.set(id, { id, ...p, ...cls });
        }
        this.progress.postsSeen = posts.size;
      };
      const scrollAndCollect = async () => {
        await collect();
        let idle = 0;
        for (let i = 0; i < scrolls && posts.size < maxPosts; i++) {
          if (this.browserService.yieldRequested) break;
          const before = posts.size;
          await this.scrollStep(page);
          await collect();
          idle = posts.size === before ? idle + 1 : 0;
          if (idle >= 2) {
            // The next batch loads slowly or sits behind a "Show more" control: give it time and press it when present.
            const more = page.locator('button, a[role="button"]').filter({ hasText: /^(show more|load more|see more posts|show more results)/i }).first();
            if ((await more.count().catch(() => 0)) > 0) await more.click({ timeout: 3000 }).catch(() => undefined);
            await sleep(2500);
          }
          if (idle >= 6) break; // the feed stopped giving new posts
        }
      };
      // "For you" first (the default), then the "Network" tab: posts from connections, where recruiters' hiring posts show up.
      await scrollAndCollect();
      if (posts.size < maxPosts && !this.browserService.yieldRequested) {
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
        await sleep(800);
        const tab = page.locator('button, a, [role="tab"], label').filter({ hasText: /^\s*Network\s*$/ });
        const n = await tab.count().catch(() => 0);
        for (let i = 0; i < n; i++) {
          const el = tab.nth(i);
          if (!(await el.isVisible().catch(() => false))) continue;
          const before = posts.size;
          await el.click({ timeout: 4000 }).catch(() => undefined);
          await sleep(3500);
          await scrollAndCollect();
          this.logger.log(`Feed: Network tab added ${posts.size - before} post(s)`);
          break;
        }
      }
      result.postsSeen = posts.size;
      const hiring = Array.from(posts.values()).filter((p) => p.jobIds.length > 0 || (p.hiringMatches.length > 0 && !p.promoted && (!requireRoleMatch || p.roleMatches.length > 0)));
      result.hiringPosts = hiring.length;
      this.progress.hiringPosts = hiring.length;
      this.emit('feed_found', `Feed: ${posts.size} post(s) read, ${hiring.length} about hiring`);
      // 2. Import the LinkedIn jobs those posts link to.
      const ids = Array.from(new Set(hiring.flatMap((p) => p.jobIds)));
      result.jobLinks = ids.length;
      const known = ids.length ? await this.jobRepo.find({ where: { linkedinJobId: In(ids) } }) : [];
      const knownIds = new Set(known.map((k) => k.linkedinJobId));
      const fresh = ids.filter((id) => !knownIds.has(id));
      result.newJobs = fresh.length;
      const importedByLinkedInId = new Map<string, Job>(known.map((k) => [k.linkedinJobId, k]));
      if (importJobs) {
        for (const id of fresh.slice(0, 20)) {
          if (this.browserService.yieldRequested) {
            result.warnings.push('Stopped early: the LinkedIn view was needed for an application.');
            break;
          }
          try {
            const job = await this.captureJob(page, id);
            if (job.source === 'scan' || !job.source) {
              job.source = 'feed';
              await this.jobRepo.save(job);
            }
            importedByLinkedInId.set(id, job);
            result.saved++;
            this.progress.saved = result.saved;
            result.jobs.push(job);
            this.eventsGateway.server?.emit('jobs:scanned', { jobs: [job] });
            this.emit('feed_job', `Feed job imported: ${job.title} @ ${job.company} (pre-score ${job.preScore ?? '-'}${job.isEasyApply ? ', Easy Apply' : ', external apply'})`);
          } catch (err: any) {
            result.warnings.push(`Job ${id}: ${String(err.message).slice(0, 120)}`);
          }
          await jitter(1200, 2500);
        }
      }
      // 3. Record every hiring post as a lead (new ones) or refresh the ones seen before.
      const now = new Date().toISOString();
      const all = this.load();
      for (const p of hiring) {
        const key = this.bodyKey(p);
        const existing = all.find((l) => l.id === p.id || this.bodyKey(l) === key);
        const importedJobIds = p.jobIds.map((id) => importedByLinkedInId.get(id)?.id).filter((x): x is string => !!x);
        if (existing) {
          existing.lastSeenAt = now;
          existing.timesSeen++;
          existing.text = p.text || existing.text;
          existing.emails = Array.from(new Set([...existing.emails, ...p.emails]));
          existing.externalLinks = Array.from(new Set([...existing.externalLinks, ...p.externalLinks])).slice(0, 8);
          existing.importedJobIds = Array.from(new Set([...existing.importedJobIds, ...importedJobIds]));
          continue;
        }
        const lead: FeedLead = { ...p, status: importedJobIds.length ? 'imported' : 'new', seenAt: now, lastSeenAt: now, timesSeen: 1, importedJobIds };
        all.unshift(lead);
        result.newLeads++;
        result.leads.push(lead);
      }
      this.save();
      this.lastSummary = `${result.postsSeen} post(s) read, ${result.hiringPosts} about hiring, ${result.jobLinks} job link(s), ${result.saved} job(s) imported, ${result.newLeads} new lead(s)`;
      this.emit('feed_done', `Feed scan done: ${this.lastSummary}`);
      this.logger.log(`Feed: ${this.lastSummary}${result.warnings.length ? `; ${result.warnings.length} warning(s)` : ''}`);
      return result;
    } finally {
      this.browserService.release('feed');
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

  /** Open a lead's post author (or the post itself when a link is known) in the app, for the owner to act. */
  async openLead(id: string): Promise<{ url: string }> {
    const lead = this.load().find((l) => l.id === id);
    if (!lead) throw new Error('Lead not found');
    const url = lead.urn && /activity:\d+/.test(lead.urn) ? `https://www.linkedin.com/feed/update/${lead.urn}/` : lead.author.url;
    const page = await this.browserService.getOrOpenLinkedInPage(url);
    return { url: page.url() };
  }

  /** Diagnostics (imports nothing): what the feed reader sees for the first posts, with the container attributes. */
  async debug(opts: { scrolls?: number; shot?: string } = {}): Promise<Record<string, any>> {
    const free = !this.browserService.busy || this.browserService.busy === 'feed';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('feed');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage();
      const ok = await this.openFeed(page);
      const seen = new Map<string, any>();
      for (let i = 0; i <= (opts.scrolls ?? 3); i++) {
        if (i > 0) await this.scrollStep(page);
        await this.expandMore(page);
        for (const p of await this.readPosts(page)) if (!seen.has(this.postId(p))) seen.set(this.postId(p), p);
      }
      const posts = Array.from(seen.values());
      if (opts.shot) await page.screenshot({ path: opts.shot }).catch(() => undefined);
      return {
        ok,
        url: page.url(),
        posts: posts.slice(0, 10).map((p: any) => {
          const cls = this.classify(p.text);
          return { id: this.postId(p), urn: p.urn, promoted: p.promoted, attrs: p.attrs, authorText: p.authorText, author: p.author, textLength: p.text.length, text: p.text.slice(0, 220), jobIds: p.jobIds, externalLinks: p.externalLinks.slice(0, 4), emails: p.emails, ...cls };
        }),
      };
    } finally {
      this.browserService.release('feed');
    }
  }
}
