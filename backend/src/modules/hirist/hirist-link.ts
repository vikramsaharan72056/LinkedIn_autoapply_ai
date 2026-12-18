import { DynamicModule, Injectable, Logger, Module } from '@nestjs/common';
import type { ApplyResult } from '../easy-apply/easy-apply.service';
import { APP_ROLE, HIRIST_URL } from '../../common/role';
import { HiristModule } from './hirist.module';
import { HiristApplyService, HiristApplyState } from './hirist-apply.service';
import { HiristJobsService, HiristScanResult } from './hirist-jobs.service';
import { HiristBrowserService, HiristStatus } from './hirist-browser.service';

/**
 * What the core needs from Hirist: the apply engine's state and triggers, the feed scan, the browser status.
 * In a single process (role "all") it is the local services; in the split setup (role "linkedin") it is the
 * Hirist worker over HTTP, so a rebuild of either process never kills the other's work.
 */
export abstract class HiristLink {
  abstract readonly remote: boolean;
  abstract getState(): HiristApplyState;
  abstract abort(reason?: string): boolean;
  abstract confirm(applicationId: string, action: 'submit' | 'cancel'): { ok: boolean; error?: string };
  abstract apply(applicationId: string, opts?: { autoSubmit?: boolean; allowLowConfidence?: boolean }): Promise<ApplyResult>;
  abstract scan(opts?: { pages?: number; maxDetails?: number; urls?: string[] }): Promise<HiristScanResult>;
  abstract status(): Promise<HiristStatus>;
}

@Injectable()
export class LocalHiristLink extends HiristLink {
  readonly remote = false;
  constructor(
    private readonly applyEngine: HiristApplyService,
    private readonly jobs: HiristJobsService,
    private readonly browser: HiristBrowserService,
  ) {
    super();
  }
  getState() {
    return this.applyEngine.getState();
  }
  abort(reason?: string) {
    return this.applyEngine.abort(reason);
  }
  confirm(applicationId: string, action: 'submit' | 'cancel') {
    return this.applyEngine.confirm(applicationId, action);
  }
  apply(applicationId: string, opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } = {}) {
    return this.applyEngine.apply(applicationId, opts);
  }
  scan(opts: { pages?: number; maxDetails?: number; urls?: string[] } = {}) {
    return this.jobs.scan(opts);
  }
  status() {
    return this.browser.status();
  }
}

/** The Hirist worker over HTTP. The apply state is polled every 3 s so getState() stays synchronous for the UI. */
@Injectable()
export class RemoteHiristLink extends HiristLink {
  readonly remote = true;
  private readonly logger = new Logger('HiristLink');
  private cached: HiristApplyState = { running: false };
  private polling = false;

  constructor() {
    super();
    const timer = setInterval(() => void this.refresh(), 3000);
    (timer as any).unref?.();
  }

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${HIRIST_URL}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e: any) {
      throw new Error(`Hirist worker not reachable at ${HIRIST_URL} (${e?.cause?.code || e?.name || e?.message}). Start it with "npm run start:hirist" in backend/.`);
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new Error((data && typeof data === 'object' && data.message) || `Hirist worker returned ${res.status}`);
    return data as T;
  }

  private async refresh(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      this.cached = await this.call<HiristApplyState>('GET', '/hirist/state', undefined, 5000);
    } catch {
      this.cached = { running: false };
    } finally {
      this.polling = false;
    }
  }

  getState() {
    return this.cached;
  }
  abort(reason = 'Stopped by user') {
    const wasRunning = !!this.cached.running;
    this.call('POST', '/hirist/abort', { reason })
      .then(() => this.refresh())
      .catch((e) => this.logger.warn(`abort: ${e.message}`));
    return wasRunning;
  }
  confirm(applicationId: string, action: 'submit' | 'cancel') {
    this.call('POST', `/hirist/confirm/${applicationId}`, { action })
      .then(() => this.refresh())
      .catch((e) => this.logger.warn(`confirm: ${e.message}`));
    return { ok: true };
  }
  apply(applicationId: string, opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } = {}) {
    // The worker keeps the application alive even if this request dies with a core restart; the row in the
    // shared database carries the outcome either way.
    return this.call<ApplyResult>('POST', `/hirist/apply/${applicationId}`, opts, 20 * 60_000);
  }
  scan(opts: { pages?: number; maxDetails?: number; urls?: string[] } = {}) {
    return this.call<HiristScanResult>('POST', '/hirist/scan', { ...opts, wait: true }, 15 * 60_000);
  }
  async status() {
    try {
      return await this.call<HiristStatus>('GET', '/hirist/status', undefined, 20_000);
    } catch (e: any) {
      return { connected: false, cdpUrl: '', error: String(e.message) } as HiristStatus;
    }
  }
}

/** Provides HiristLink for the current role: the local services in one process, the HTTP client in the split setup. */
@Module({})
export class HiristLinkModule {
  static forRole(): DynamicModule {
    const local = APP_ROLE === 'all';
    return {
      module: HiristLinkModule,
      imports: local ? [HiristModule] : [],
      providers: [{ provide: HiristLink, useClass: local ? LocalHiristLink : RemoteHiristLink }],
      exports: [HiristLink],
    };
  }
}
