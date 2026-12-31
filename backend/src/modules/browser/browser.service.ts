import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { SettingsService } from '../settings/settings.service';

/** Resolves to `fallback` when `p` takes longer than `ms` (or fails). */
const capped = <T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> =>
  Promise.race([p.catch(() => fallback), new Promise<F>((r) => setTimeout(() => r(fallback), ms))]);

export type BrowserKind = 'linkedin-app' | 'chrome' | 'edge' | 'unknown';

export interface BrowserStatus {
  connected: boolean;
  cdpUrl: string;
  /** Which host we are attached to: the LinkedIn Windows app (WebView2) or a browser. */
  kind?: BrowserKind;
  product?: string;
  linkedinTabUrl?: string;
  linkedinTabTitle?: string;
  loggedIn?: boolean;
  tabs?: { url: string; title: string }[];
  error?: string;
}

/**
 * Attaches over the DevTools protocol to whatever the user browses LinkedIn with:
 *  - the LinkedIn for Windows app (WebView2, port 9333 via scripts/start-linkedin-app.ps1), or
 *  - Chrome/Edge started with remote debugging (port 9222 via scripts/start-chrome.ps1).
 * We never launch our own browser: LinkedIn sees the user's normal session.
 */
@Injectable()
export class BrowserService implements OnModuleDestroy {
  private readonly logger = new Logger(BrowserService.name);
  private browser: Browser | null = null;
  private connectedUrl = '';
  private product = '';

  constructor(private readonly settingsService: SettingsService) {}

  /** Candidate endpoints in priority order (configured first, then the known defaults). */
  get cdpUrls(): string[] {
    const chrome = this.settingsService.getRaw().chrome;
    // Owner rule 2026-11-10: LinkedIn runs in the AutoApply Chrome (its own tab, like Hirist), never the Windows app,
    // unless chrome.useLinkedInApp is set again.
    if (!this.useApp) {
      const list = [chrome.cdpUrl, ...(chrome.cdpUrls || [])].filter((u) => u && !/:9333\b/.test(u));
      return [...new Set([...list, 'http://127.0.0.1:9222'])];
    }
    const list = [chrome.cdpUrl, ...(chrome.cdpUrls || [])].filter(Boolean);
    for (const d of ['http://127.0.0.1:9333', 'http://127.0.0.1:9222']) if (!list.includes(d)) list.push(d);
    return [...new Set(list)];
  }

  /** True only when the owner chose the LinkedIn Windows app over the AutoApply Chrome. */
  get useApp(): boolean {
    return this.settingsService.getRaw().chrome?.useLinkedInApp === true;
  }

  get cdpUrl(): string {
    return this.connectedUrl || this.cdpUrls[0];
  }

  private async probe(url: string): Promise<string | null> {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(`${url.replace(/\/$/, '')}/json/version`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return null;
      const v = (await res.json()) as { Browser?: string };
      return v.Browser || 'unknown';
    } catch {
      return null;
    }
  }

  kindFor(url: string, product: string): BrowserKind {
    if (/9333/.test(url) || /webview2/i.test(product)) return 'linkedin-app';
    if (/edg/i.test(product)) return 'edge';
    if (/chrome/i.test(product)) return 'chrome';
    return 'unknown';
  }

  /** Single in-flight attach: concurrent callers (UI polling, scans) share one attempt. */
  private connecting: Promise<Browser> | null = null;

  /**
   * The LinkedIn app has ONE view. Whoever navigates it (Easy Apply run, job scan,
   * email-alert detail pass) must hold this lock so they do not pull the page out
   * from under each other.
   */
  private busyOwner: string | null = null;
  private busySince = 0;

  get busy(): string | null {
    // Safety valve: a lock older than 20 minutes is considered leaked.
    if (this.busyOwner && Date.now() - this.busySince > 20 * 60000) this.busyOwner = null;
    return this.busyOwner;
  }

  /** Set when a higher-priority task (Easy Apply) wants the view; background work should stop ASAP. */
  yieldRequested = false;

  /** Acquire the view for `owner`. Throws if someone else holds it. */
  acquire(owner: string): void {
    const current = this.busy;
    if (current && current !== owner) {
      throw new Error(`LinkedIn view is busy (${current}). Try again in a minute.`);
    }
    this.busyOwner = owner;
    this.busySince = Date.now();
    if (owner === 'easy-apply') this.yieldRequested = false;
  }

  /**
   * Acquire with priority: ask the current holder to yield and wait up to
   * `waitMs` for it. Background tasks check `yieldRequested` between steps.
   */
  async acquireWithPriority(owner: string, waitMs = 45000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < waitMs) {
      const current = this.busy;
      if (!current || current === owner) {
        this.acquire(owner);
        return;
      }
      this.yieldRequested = true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`LinkedIn view is still busy (${this.busy}) after ${Math.round(waitMs / 1000)}s. Try again shortly.`);
  }

  release(owner: string): void {
    if (this.busyOwner === owner) {
      this.busyOwner = null;
      this.yieldRequested = false;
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
    const candidates = this.cdpUrls;
    const errors: string[] = [];
    for (const url of candidates) {
      const product = await this.probe(url);
      if (!product) {
        errors.push(`${url}: nothing listening`);
        continue;
      }
      this.logger.log(`Connecting over CDP to ${url} (${product})`);
      try {
        // Attaching to WebView2 can take 10s+ on a busy machine.
        // Hard cap: an attach that never settles (seen 2026-11-10 while three restarts raced) would block every caller.
        this.browser = await Promise.race([
          chromium.connectOverCDP(url, { timeout: 30000 }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('connectOverCDP: no answer in 40s')), 40000)),
        ]);
        this.connectedUrl = url;
        this.product = product;
        this.browser.on('disconnected', () => {
          this.logger.warn(`${this.kindFor(url, product)} disconnected`);
          this.browser = null;
          this.connectedUrl = '';
        });
        return this.browser;
      } catch (err: any) {
        // 2026-12-29: a frozen Hirist tab blocked every attach for a whole day (617 failures). Close frozen tabs, retry once.
        const closed = await this.closeFrozenTabs(url);
        if (closed.length) {
          this.logger.warn(`Closed frozen tab(s) in ${url}: ${closed.join(', ')}; attaching again`);
          try {
            this.browser = await chromium.connectOverCDP(url, { timeout: 30000 });
            this.connectedUrl = url;
            this.product = product;
            this.browser.on('disconnected', () => {
              this.logger.warn(`${this.kindFor(url, product)} disconnected`);
              this.browser = null;
              this.connectedUrl = '';
            });
            return this.browser;
          } catch (again: any) {
            err = again;
          }
        }
        // Playwright appends a multi-line, ANSI-coloured call log; keep the first line only.
        errors.push(`${url}: ${String(err.message || err).split('\n')[0].replace(/\x1b\[[0-9;]*m/g, '').trim()}`);
      }
    }
    throw new Error(
      `No LinkedIn host reachable over DevTools (tried ${candidates.join(', ')}). ` +
        `${this.useApp ? 'Run scripts/start-linkedin-app.ps1 (LinkedIn app).' : 'Run scripts/start-chrome.ps1 (AutoApply Chrome) and log in to LinkedIn there once.'} Errors: ${errors.join(' | ')}`,
    );
  }

  /** Ping every tab over its own DevTools socket; close the ones that do not answer in 5 s (same rule as external-apply). */
  private async closeFrozenTabs(cdp: string): Promise<string[]> {
    const base = cdp.replace(/\/$/, '');
    const targets: { id: string; type: string; url: string; webSocketDebuggerUrl?: string }[] = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(5000) })
      .then((r) => r.json())
      .catch(() => []);
    const ping = (ws: string) =>
      new Promise<boolean>((resolve) => {
        const sock = new WebSocket(ws);
        const done = (ok: boolean) => {
          clearTimeout(timer);
          try {
            sock.close();
          } catch {
            /* closing anyway */
          }
          resolve(ok);
        };
        const timer = setTimeout(() => done(false), 5000);
        sock.onopen = () => sock.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: '1+1' } }));
        sock.onmessage = () => done(true);
        sock.onerror = () => done(true); // already attached elsewhere or closing: not proof of a freeze
      });
    const closed: string[] = [];
    for (const t of targets.filter((x) => x.type === 'page' && x.webSocketDebuggerUrl)) {
      if (await ping(t.webSocketDebuggerUrl!)) continue;
      await fetch(`${base}/json/close/${t.id}`).catch(() => undefined);
      closed.push(t.url.slice(0, 80));
    }
    return closed;
  }

  async disconnect(): Promise<void> {
    if (this.browser) {
      // Detaches from Chrome without closing the user's windows.
      await this.browser.close().catch(() => undefined);
      this.browser = null;
    }
  }

  async onModuleDestroy() {
    await this.disconnect();
  }

  private async getContext(): Promise<BrowserContext> {
    let browser = await this.connect();
    // The LinkedIn app (WebView2) replaces its view after sleep or a reload; the old CDP session then shows no pages
    // while the app still has one, and every step failed with "Target page ... has been closed" (6-9 Nov 2026).
    // Re-attach once: still a single client, the old one is detached first.
    if (this.kindFor(this.connectedUrl, this.product) === 'linkedin-app' && !browser.contexts().some((c) => c.pages().length > 0)) {
      this.logger.warn('LinkedIn app view lost (no pages on the CDP session); re-attaching');
      await this.disconnect();
      browser = await this.connect();
    }
    const contexts = browser.contexts();
    if (contexts.length === 0) {
      throw new Error('Chrome has no browser contexts (no windows open?)');
    }
    return contexts.find((c) => c.pages().length > 0) || contexts[0];
  }

  async listTabs(): Promise<{ url: string; title: string }[]> {
    const ctx = await this.getContext();
    const out: { url: string; title: string }[] = [];
    // A tab Chrome froze (Memory Saver) never answers: every read here is capped.
    for (const p of ctx.pages()) {
      out.push({ url: p.url(), title: await capped(p.title(), 3000, '') });
    }
    return out;
  }

  /** The LinkedIn Jobs tab the user has open. Prefers a jobs search/collection page. */
  async findLinkedInPage(): Promise<Page | null> {
    const ctx = await this.getContext();
    const pages = ctx.pages().filter((p) => p.url().includes('linkedin.com'));
    if (pages.length === 0) return null;
    const jobsList =
      pages.find((p) => /linkedin\.com\/jobs\/(search|collections)/.test(p.url())) ||
      pages.find((p) => p.url().includes('linkedin.com/jobs/view')) ||
      pages.find((p) => p.url().includes('linkedin.com/jobs')) ||
      pages[0];
    return jobsList;
  }

  /** Returns the LinkedIn tab, opening one if none exists. */
  async getOrOpenLinkedInPage(url = 'https://www.linkedin.com/jobs/'): Promise<Page> {
    const existing = await this.findLinkedInPage();
    if (existing) return existing;
    const ctx = await this.getContext();
    const pages = ctx.pages();
    // WebView2 (the LinkedIn app) has a single view and cannot open tabs: navigate it instead.
    if (this.kindFor(this.connectedUrl, this.product) === 'linkedin-app') {
      if (!pages.length) throw new Error('The LinkedIn app has no open window: open the LinkedIn app (scripts/start-linkedin-app.ps1)');
      const page = pages[0];
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      return page;
    }
    // AutoApply Chrome: LinkedIn gets its own window, so the Hirist window never hides it (and vice versa).
    const page = await this.openInNewWindow(ctx, url).catch(() => null);
    if (page) return page;
    const tab = await ctx.newPage();
    await tab.goto(url, { waitUntil: 'domcontentloaded' });
    return tab;
  }

  private async openInNewWindow(ctx: BrowserContext, url: string): Promise<Page | null> {
    const browser = await this.connect();
    const session = await browser.newBrowserCDPSession();
    try {
      const waiting = ctx.waitForEvent('page', { timeout: 15000 });
      await session.send('Target.createTarget', { url, newWindow: true });
      const page = await waiting;
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      this.logger.log(`Opened LinkedIn in its own AutoApply Chrome window: ${url}`);
      return page;
    } finally {
      await session.detach().catch(() => undefined);
    }
  }

  async isLoggedIn(page: Page): Promise<boolean> {
    const url = page.url();
    if (/linkedin\.com\/(login|checkpoint|authwall|uas|signup)/.test(url)) return false;
    // Member-only areas are proof of a session. The Windows app renders a
    // different shell without the website's global nav, so do not rely on it.
    // search/ added 2026-12-27: the HR-outreach step leaves the tab on people search, the new LinkedIn shell has
    // none of the global-nav markers below, and the autopilot skipped every LinkedIn step as "signed out".
    if (/linkedin\.com\/(feed|jobs|mynetwork|messaging|notifications|search\/|in\/)/.test(url)) {
      const hasSignIn = await page
        .evaluate(() => !!document.querySelector('.sign-in-form, form.login__form, a[data-tracking-control-name*="guest"], .authwall'))
        .catch(() => false);
      return !hasSignIn;
    }
    return page
      .evaluate(
        () =>
          !!document.querySelector(
            '.global-nav, #global-nav, img.global-nav__me-photo, .scaffold-layout, [data-test-global-nav-link]',
          ),
      )
      .catch(() => false);
  }

  async status(): Promise<BrowserStatus> {
    try {
      await this.connect();
      const cdpUrl = this.cdpUrl;
      const tabs = await this.listTabs();
      const page = await this.findLinkedInPage();
      return {
        connected: true,
        cdpUrl,
        kind: this.kindFor(cdpUrl, this.product),
        product: this.product,
        tabs,
        linkedinTabUrl: page?.url(),
        linkedinTabTitle: page ? await capped(page.title(), 3000, '') : undefined,
        loggedIn: page ? await capped(this.isLoggedIn(page), 8000, undefined) : undefined,
      };
    } catch (err: any) {
      return { connected: false, cdpUrl: this.cdpUrls.join(' | '), error: err.message };
    }
  }
}
