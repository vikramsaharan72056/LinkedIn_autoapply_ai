import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { SettingsService } from '../settings/settings.service';

export interface HiristStatus {
  connected: boolean;
  cdpUrl: string;
  product?: string;
  loggedIn?: boolean;
  tabUrl?: string;
  busy?: string | null;
  error?: string;
}

export const HIRIST_BASE = 'https://www.hirist.tech';

/**
 * Hirist (hirist.tech) is a website, not an app: it runs in the AutoApply Chrome profile
 * (scripts/start-chrome.ps1 -Url https://www.hirist.tech/, DevTools port 9222). Chrome accepts
 * several DevTools clients, so this connection is independent of the LinkedIn app's single-client
 * rule. Its own view lock keeps Hirist scans and applications from stepping on each other.
 */
@Injectable()
export class HiristBrowserService implements OnModuleDestroy {
  private readonly logger = new Logger(HiristBrowserService.name);
  private browser: Browser | null = null;
  private connecting: Promise<Browser> | null = null;
  private busyOwner: string | null = null;
  private busySince = 0;

  constructor(private readonly settingsService: SettingsService) {}

  get cdpUrl(): string {
    return (this.settingsService.getRaw().hirist?.cdpUrl || 'http://127.0.0.1:9222').replace(/\/$/, '');
  }

  /** Who holds the Hirist tab right now (a stale lock older than 20 minutes is dropped). */
  get busy(): string | null {
    if (this.busyOwner && Date.now() - this.busySince > 20 * 60_000) {
      this.logger.warn(`Dropping a stale Hirist lock held by ${this.busyOwner}`);
      this.busyOwner = null;
    }
    return this.busyOwner;
  }

  acquire(owner: string): void {
    const current = this.busy;
    if (current && current !== owner) throw new Error(`Hirist browser is busy (${current}). Try again in a minute.`);
    this.busyOwner = owner;
    this.busySince = Date.now();
  }

  release(owner: string): void {
    if (this.busyOwner === owner) this.busyOwner = null;
  }

  private async probe(): Promise<string | null> {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(`${this.cdpUrl}/json/version`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return null;
      const v = (await res.json()) as { Browser?: string };
      return v.Browser || 'unknown';
    } catch {
      return null;
    }
  }

  async connect(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) return this.browser;
    if (this.connecting) return this.connecting;
    this.connecting = this.connectOnce().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connectOnce(): Promise<Browser> {
    const product = await this.probe();
    if (!product) {
      throw new Error(`AutoApply Chrome is not listening at ${this.cdpUrl}. Run scripts/start-chrome.ps1 -Url https://www.hirist.tech/ and log in to Hirist there once.`);
    }
    this.logger.log(`Connecting over CDP to ${this.cdpUrl} (${product}) for Hirist`);
    this.browser = await chromium.connectOverCDP(this.cdpUrl, { timeout: 20000 });
    this.browser.on('disconnected', () => {
      this.logger.warn('Hirist Chrome disconnected');
      this.browser = null;
    });
    return this.browser;
  }

  async onModuleDestroy() {
    if (this.browser) await this.browser.close().catch(() => undefined); // detaches; Chrome stays open
    this.browser = null;
  }

  private async context(): Promise<BrowserContext> {
    const browser = await this.connect();
    const contexts = browser.contexts();
    if (!contexts.length) throw new Error('AutoApply Chrome has no window open');
    return contexts[0];
  }

  /** The Hirist tab, preferring a job page or the feed. */
  async findPage(): Promise<Page | null> {
    const ctx = await this.context();
    const pages = ctx.pages().filter((p) => /hirist\.(tech|com)/.test(p.url()));
    if (!pages.length) return null;
    return pages.find((p) => /\/j\//.test(p.url())) || pages.find((p) => /jobfeed/.test(p.url())) || pages[0];
  }

  /** The Hirist tab, opened at `url` when there is none. */
  async getOrOpenPage(url = `${HIRIST_BASE}/jobfeed`): Promise<Page> {
    const existing = await this.findPage();
    if (existing) return existing;
    const ctx = await this.context();
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    return page;
  }

  /** Logged in when the header offers the member areas instead of Login / Register. */
  async isLoggedIn(page: Page): Promise<boolean> {
    if (/\/login|\/register|\/signup/i.test(page.url())) return false;
    return page
      .evaluate(() => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const links = Array.from(document.querySelectorAll('a[href], button')).filter(vis);
        const text = (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim();
        // Guests see "Login" / "Register" in the header on every page; members see their menu instead.
        const hasLogin = links.some((l) => /^(login|log in|sign in|register)$/i.test(text(l)));
        const hasMember = links.some((l) => /jobfeed|\/profile|applied|logout|log out/i.test(`${l.getAttribute('href') || ''} ${text(l)}`)) || /My Jobfeed|Applied Jobs|My Profile|Profile Status/.test(document.body.innerText || '');
        if (hasLogin) return false;
        if (hasMember) return true;
        // Header not rendered yet (page still loading): do not call it logged out.
        return !!document.querySelector('header, nav');
      })
      .catch(() => false);
  }

  async status(): Promise<HiristStatus> {
    try {
      const product = await this.probe();
      if (!product) return { connected: false, cdpUrl: this.cdpUrl, busy: this.busy, error: 'AutoApply Chrome is not running (scripts/start-chrome.ps1 -Url https://www.hirist.tech/)' };
      const page = await this.findPage();
      return {
        connected: true,
        cdpUrl: this.cdpUrl,
        product,
        tabUrl: page?.url(),
        loggedIn: page ? await this.isLoggedIn(page) : undefined,
        busy: this.busy,
      };
    } catch (err: any) {
      return { connected: false, cdpUrl: this.cdpUrl, busy: this.busy, error: String(err.message).split('\n')[0] };
    }
  }
}
