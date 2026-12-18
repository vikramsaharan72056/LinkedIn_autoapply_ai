import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HiristBrowserService } from './hirist-browser.service';
import { HiristJobsService } from './hirist-jobs.service';
import { HiristApplyService } from './hirist-apply.service';

@ApiTags('hirist')
@Controller('hirist')
export class HiristController {
  constructor(
    private readonly browser: HiristBrowserService,
    private readonly jobs: HiristJobsService,
    private readonly applyEngine: HiristApplyService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Hirist browser connection (AutoApply Chrome on port 9222), login state, scan/apply state' })
  async status() {
    const b = await this.browser.status();
    return { ...b, scanning: this.jobs.isRunning, lastScanAt: this.jobs.lastRunAt, lastSummary: this.jobs.lastSummary, apply: this.applyEngine.getState() };
  }

  @Post('scan')
  @ApiOperation({ summary: 'Scan the logged-in Hirist feed (and configured list pages), save new jobs and read their details' })
  scan(@Body() body: { pages?: number; maxDetails?: number; urls?: string[]; wait?: boolean }) {
    if (body?.wait) return this.jobs.scan(body || {});
    if (this.jobs.isRunning) return { started: false, running: true };
    this.jobs.scan(body || {}).catch(() => undefined);
    return { started: true, running: true };
  }

  // The apply engine's triggers, used by the core process over HTTP when Hirist runs as its own worker
  // (backend/src/modules/hirist/hirist-link.ts). The board keeps calling /easy-apply/* on the core.
  @Post('sync-applied')
  @ApiOperation({ summary: 'Read hirist.tech/applied-jobs and record recruiter actions (viewed, downloaded, shortlisted, not suitable) on the applications' })
  async syncApplied() {
    if (this.jobs.isRunning) throw new BadRequestException('A Hirist scan is running; it syncs Applied Jobs at its end');
    return this.jobs.syncApplied();
  }

  @Get('state')
  @ApiOperation({ summary: 'The Hirist apply engine state (running, stage, awaiting confirmation); polled by the core process every 3 s' })
  state() {
    return this.applyEngine.getState();
  }

  @Post('apply/:applicationId')
  @ApiOperation({ summary: 'Apply to an assessed Hirist job (the core checks the guard rails first)' })
  apply(@Param('applicationId') applicationId: string, @Body() body: { autoSubmit?: boolean; allowLowConfidence?: boolean }) {
    return this.applyEngine.apply(applicationId, body || {});
  }

  @Post('confirm/:applicationId')
  @ApiOperation({ summary: 'Resolve the Review-step gate of the running Hirist application' })
  confirm(@Param('applicationId') applicationId: string, @Body() body: { action: 'submit' | 'cancel' }) {
    return this.applyEngine.confirm(applicationId, body?.action === 'submit' ? 'submit' : 'cancel');
  }

  @Post('abort')
  @ApiOperation({ summary: 'Stop the in-flight Hirist application' })
  abort(@Body() body: { reason?: string }) {
    return { stopped: this.applyEngine.abort(body?.reason) };
  }

  @Post('capture-active')
  @ApiOperation({ summary: 'Save the job open in the Hirist tab of the AutoApply Chrome' })
  captureActive() {
    return this.jobs.captureActive();
  }

  @Post('related-from-open')
  @ApiOperation({ summary: 'Import the recent, little-applied "Similar Jobs" from the application-submitted page open in the Hirist tab' })
  relatedFromOpen() {
    return this.jobs.importRelatedFromOpen();
  }

  @Post('jobs/:id/open')
  @ApiOperation({ summary: 'Open this Hirist job in the AutoApply Chrome' })
  async open(@Param('id') id: string) {
    const job = await this.jobs.getJob(id);
    const page = await this.jobs.openJob(job);
    return { url: page.url() };
  }

  @Post('goto')
  @ApiOperation({ summary: 'Diagnostics: navigate the Hirist tab to a hirist.tech page (applied jobs, a job, ...) without clicking anything; returns the visible text head' })
  async goto(@Body() body: { url: string }) {
    const url = String(body?.url || '').trim();
    if (!/^https:\/\/(www\.)?hirist\.tech\//i.test(url)) throw new BadRequestException('Only https://www.hirist.tech/... URLs');
    const page = await this.browser.findPage();
    if (!page) return { error: 'No Hirist tab in the AutoApply Chrome' };
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 3500));
    const text = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1500)).catch(() => '');
    return { url: page.url(), text };
  }

  @Get('debug-dom')
  @ApiOperation({ summary: 'Diagnostics: a structural snapshot of the Hirist tab (text, every form control with its label, buttons, dialog containers, question-like blocks, links); clicks nothing' })
  async debugDom(@Query('maxText') maxText?: string) {
    const page = await this.browser.findPage();
    if (!page) return { error: 'No Hirist tab in the AutoApply Chrome' };
    const cap = Math.min(12000, parseInt(maxText || '3500', 10) || 3500);
    const snap = await page
      .evaluate((textCap: number) => {
        const vis = (e: Element) => (e as HTMLElement).getClientRects().length > 0;
        const txt = (e: Element | null) => ((e as HTMLElement)?.innerText || e?.textContent || '').replace(/\s+/g, ' ').trim();
        const desc = (e: Element) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${e.getAttribute('role') ? `[role=${e.getAttribute('role')}]` : ''}${typeof (e as HTMLElement).className === 'string' && (e as HTMLElement).className ? `.${(e as HTMLElement).className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
        const chain = (e: Element, n = 5) => { const out: string[] = []; let p: Element | null = e.parentElement; for (let i = 0; i < n && p; i++, p = p.parentElement) out.push(desc(p)); return out; };
        const inDialog = (e: Element) => !!e.closest('[role="dialog"], .MuiDialog-paper, .MuiModal-root, .MuiDrawer-paper, [aria-modal="true"], .MuiPopover-paper');
        const labelFor = (el: Element) => {
          const id = el.getAttribute('id');
          const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
          const wrap = el.closest('label');
          const aria = el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') ? txt(document.getElementById(el.getAttribute('aria-labelledby')!)) : '');
          let near = '';
          let p: Element | null = el.parentElement;
          for (let i = 0; i < 4 && p && !near; i++, p = p.parentElement) {
            const cand = p.querySelector('label, legend, .MuiFormLabel-root, .MuiInputLabel-root, h6, h5, p, span');
            if (cand && cand !== el && txt(cand).length > 2 && txt(cand).length < 200) near = txt(cand);
          }
          return (byFor ? txt(byFor) : '') || (wrap ? txt(wrap) : '') || aria || near;
        };
        const controls = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="radio"], [role="checkbox"], [role="combobox"], [role="textbox"], [role="switch"], [role="slider"]'))
          .filter((e) => (e as HTMLInputElement).type !== 'hidden')
          .slice(0, 80)
          .map((e) => ({
            desc: desc(e),
            type: (e as HTMLInputElement).type || e.getAttribute('role') || e.tagName.toLowerCase(),
            name: e.getAttribute('name') || '',
            placeholder: e.getAttribute('placeholder') || '',
            required: (e as HTMLInputElement).required || e.getAttribute('aria-required') === 'true',
            value: ((e as HTMLInputElement).value || '').slice(0, 60),
            label: labelFor(e).slice(0, 160),
            visible: vis(e),
            inDialog: inDialog(e),
            chain: chain(e, 4),
          }));
        const buttons = Array.from(document.querySelectorAll('button, a[role="button"], [role="button"]'))
          .filter(vis)
          .slice(0, 60)
          .map((b) => ({ desc: desc(b), text: txt(b).slice(0, 60), aria: b.getAttribute('aria-label') || '', inDialog: inDialog(b), disabled: (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true' }));
        const containers = Array.from(document.querySelectorAll('[role="dialog"], .MuiDialog-paper, .MuiModal-root, .MuiDrawer-paper, [aria-modal="true"], .MuiPopover-paper, form'))
          .filter(vis)
          .slice(0, 12)
          .map((d) => ({ desc: desc(d), text: txt(d).slice(0, 500), controls: d.querySelectorAll('input, textarea, select, [role="radio"], [role="combobox"]').length }));
        const questionBlocks = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, p, span, div, label, legend'))
          .filter((e) => vis(e) && e.children.length <= 3)
          .map((e) => ({ e, t: txt(e) }))
          .filter(({ t }) => t.length > 3 && t.length < 220 && /question|recruiter|answer|screening|assessment|withdraw|revoke|cancel application/i.test(t))
          .slice(0, 25)
          .map(({ e, t }) => ({ desc: desc(e), text: t, chain: chain(e, 4) }));
        const links = Array.from(document.querySelectorAll('a[href]'))
          .map((a) => ({ text: txt(a).slice(0, 50), href: (a as HTMLAnchorElement).href }))
          .filter((l) => /applied|question|withdraw|application|my-?jobs|profile/i.test(l.href + ' ' + l.text))
          .slice(0, 25);
        return { title: document.title, text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, textCap), controls, buttons, containers, questionBlocks, links };
      }, cap)
      .catch((e: any) => ({ error: String(e?.message || e) }));
    return { url: page.url(), loggedIn: await this.browser.isLoggedIn(page), ...snap };
  }

  @Get('debug-page')
  @ApiOperation({ summary: 'Diagnostics: what the Hirist tab shows right now (job info, dialog, buttons); clicks nothing' })
  async debugPage() {
    const page = await this.browser.findPage();
    if (!page) return { error: 'No Hirist tab in the AutoApply Chrome' };
    const info = /\/j\//.test(page.url()) ? await this.jobs.readJob(page).catch((e: any) => ({ error: e.message })) : null;
    const buttons = await page
      .evaluate(() =>
        Array.from(document.querySelectorAll('button, a[role="button"]'))
          .filter((b) => b.getClientRects().length > 0)
          .map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 50))
          .filter((t) => t.length > 1)
          .slice(0, 30),
      )
      .catch(() => []);
    const dialog = await page
      .evaluate(() => {
        const d = Array.from(document.querySelectorAll('[role="dialog"], .MuiDialog-paper')).find((e) => e.getClientRects().length > 0);
        return d ? (d as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 600) : null;
      })
      .catch(() => null);
    return { url: page.url(), loggedIn: await this.browser.isLoggedIn(page), info, dialog, buttons };
  }
}
