import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Page, Locator } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { Application, ApplicationStatus, ScreeningAnswer } from '../../database/entities/application.entity';
import { Job, AssessmentStatus, JobPlatform } from '../../database/entities/job.entity';
import { HiristLink } from '../hirist/hirist-link';
import { BrowserService } from '../browser/browser.service';
import { LinkedInJobsService } from '../linkedin/linkedin-jobs.service';
import { rejectAnswer, SKIP_OPTIONAL } from '../answers/answer-guard';
import { AnswerService, FieldSpec, FieldType } from '../answers/answer.service';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { AlertService } from '../alerts/alert.service';
import { OutreachService } from '../outreach/outreach.service';

export interface ApplyResult {
  success: boolean;
  applicationId: string;
  status: ApplicationStatus;
  confirmed: boolean;
  steps: number;
  answers: ScreeningAnswer[];
  error?: string;
  screenshotUrl?: string;
}

export interface PendingQuestion {
  id: string;
  applicationId: string;
  company: string;
  title: string;
  question: string;
  type: string;
  options?: string[];
  suggested?: string;
  required?: boolean;
  /** Section / card the question belongs to (e.g. "Work experience | From | Company: ASVINFOMEDIA"). */
  context?: string;
  askedAt: string;
}

export interface ApplyState {
  running: boolean;
  /** Applications waiting to run as soon as the engine is free (e.g. just-verified resumes). */
  queued?: string[];
  applicationId?: string;
  stage?: string;
  awaitingConfirmation?: boolean;
  pendingQuestion?: PendingQuestion | null;
  screenshotUrl?: string;
  answers?: ScreeningAnswer[];
  stepTitle?: string;
  startedAt?: string;
}

/** A form control found inside the Easy Apply dialog, tagged with data-aa-idx. */
interface Control {
  idx: number;
  kind: FieldType;
  label: string;
  options: string[];
  optionIdx: number[]; // for radio/checkbox groups: idx of each input
  value: string;
  checked: boolean;
  required: boolean;
  placeholder: string;
  maxLength: number;
  errorText: string;
  prefilled: boolean;
  /** Section heading | group label | other filled values of the same card. */
  context: string;
}

/**
 * How much of a tailored PDF's name a shortened resume card must show to count as ours: every name starts with
 * "VIKRAM_SINGH_Resume_", so at least 4 characters past "Resume_" (the company part).
 */
export function resumeMinPrefix(fileName: string): number {
  const stem = fileName.toLowerCase().replace(/\.(pdf|docx?)$/i, '');
  const i = stem.indexOf('resume_');
  return i >= 0 ? Math.min(stem.length, i + 'resume_'.length + 4) : stem.length;
}

/** ApplyResult.error when LinkedIn shows a sign-in page or security check: callers stop applying instead of moving on. */
export const LINKEDIN_BLOCKED = 'LinkedIn needs you: sign in or complete the security check in the AutoApply Chrome.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min));

/**
 * Click that survives WebView2. Inside the LinkedIn Windows app a synthetic
 * mouse click can hang when the window is not in the foreground, so after a
 * short attempt we fall back to a DOM-level click, which LinkedIn handles the
 * same way.
 */
async function clickSafe(target: Locator, timeout = 6000): Promise<void> {
  // If the element is gone after an attempt, the click most likely worked (slowly) and the
  // step moved on; treat that as success instead of failing the whole run.
  const gone = async () => (await target.count().catch(() => 0)) === 0;
  try {
    await target.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
    await target.click({ timeout });
    return;
  } catch {
    if (await gone()) return;
  }
  try {
    // DOM-level click; bounded so a detached element cannot stall the run for 30s.
    await target.evaluate((el: HTMLElement) => el.click(), undefined, { timeout: 6000 });
    return;
  } catch {
    if (await gone()) return;
  }
  await sleep(1500);
  if (await gone()) return;
  try {
    await target.dispatchEvent('click', undefined, { timeout: 4000 });
  } catch (err) {
    if (await gone()) return;
    throw err;
  }
}

const DIALOG_SELECTOR = [
  // LinkedIn Windows app (WebView2): a native <dialog> with a "dialog-header" heading.
  'dialog[aria-labelledby="dialog-header"]',
  'dialog[open]',
  '[aria-modal="true"]:has(button)',
  // linkedin.com in a browser
  'div.jobs-easy-apply-modal',
  'div[role="dialog"][aria-labelledby*="jobs-apply-header"]',
  'div[role="dialog"]:has(.jobs-easy-apply-content)',
  'div[role="dialog"]:has(button[aria-label="Continue to next step"])',
  'div[role="dialog"]:has(button[aria-label="Submit application"])',
  'div[role="dialog"]:has(button[aria-label="Review your application"])',
].join(', ');

@Injectable()
export class EasyApplyService implements OnModuleInit {
  private readonly logger = new Logger(EasyApplyService.name);
  private state: ApplyState = { running: false };
  private pendingConfirm: { applicationId: string; resolve: (a: 'submit' | 'cancel') => void } | null = null;
  private abortRequested = false;
  /** Applications to run as soon as the engine is free (the owner verified the resume: that is the go-ahead). */
  private autoQueue: { applicationId: string; opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } }[] = [];
  private queueRunning = false;

  /**
   * Apply as soon as possible: now when the engine is idle, otherwise right after the current run.
   * Returns whether it started at once or was queued (and where in the queue).
   */
  applySoon(applicationId: string, opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } = {}): { started: boolean; queued: boolean; position: number } {
    if (this.state.running && this.state.applicationId === applicationId) return { started: false, queued: false, position: 0 };
    if (!this.autoQueue.some((q) => q.applicationId === applicationId)) this.autoQueue.push({ applicationId, opts });
    const idle = !this.state.running && !this.queueRunning;
    const position = this.autoQueue.findIndex((q) => q.applicationId === applicationId) + 1;
    void this.runQueue();
    return { started: idle && position === 1, queued: !(idle && position === 1), position };
  }

  /**
   * Owner's "Drop job": out of the list and out of applying in one go. Removes it from the apply queue,
   * stops the run if it is the one in flight, marks the application skipped and hides the job.
   */
  async dropJob(jobId: string, reason?: string): Promise<{ job: Job; application: Application | null; stopped: boolean; dequeued: boolean }> {
    const job = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);
    const app = await this.appRepo.findOne({ where: { jobId: job.id }, relations: ['job'] });
    const before = this.autoQueue.length;
    if (app) this.autoQueue = this.autoQueue.filter((q) => q.applicationId !== app.id);
    const dequeued = this.autoQueue.length !== before;
    let stopped = false;
    if (app && this.state.running && this.state.applicationId === app.id) {
      stopped = this.abort('Dropped by user');
      for (let i = 0; i < 60 && this.state.running; i++) await sleep(500);
    }
    const note = `Dropped by user${reason ? `: ${reason}` : ''} (${new Date().toLocaleString()})`;
    job.assessmentStatus = AssessmentStatus.SKIPPED;
    job.filterReason = note;
    await this.jobRepo.save(job);
    if (app && app.status !== ApplicationStatus.APPLIED) {
      app.status = ApplicationStatus.SKIPPED;
      app.notes = note;
      await this.appRepo.save(app);
    }
    this.emit('dropped', `Dropped ${job.title} @ ${job.company}${stopped ? ' (run stopped)' : dequeued ? ' (removed from the queue)' : ''}`, app?.id);
    this.eventsGateway.emitApplyStatus({ applicationId: app?.id, jobId: job.id, status: app?.status ?? 'skipped', company: job.company, jobDropped: true });
    return { job, application: app, stopped, dequeued };
  }

  /** Single consumer of autoQueue: runs one application at a time, waiting out runs started elsewhere. */
  private async runQueue(): Promise<void> {
    if (this.queueRunning) return;
    this.queueRunning = true;
    try {
      while (this.autoQueue.length) {
        if (this.state.running) {
          await sleep(2000); // a run started from the board or by Autopilot; wait for it to finish
          continue;
        }
        const next = this.autoQueue.shift()!;
        try {
          const r = await this.apply(next.applicationId, next.opts);
          this.logger.log(`Auto-applied after verification (${next.applicationId}): ${r.success ? 'submitted' : r.error || 'not submitted'}`);
        } catch (err: any) {
          if (/in progress/i.test(String(err.message))) {
            this.autoQueue.unshift(next); // lost the race with another starter; retry after it
            await sleep(2000);
          } else {
            this.logger.warn(`Auto-apply after verification failed (${next.applicationId}): ${err.message}`);
          }
        }
      }
    } finally {
      this.queueRunning = false;
    }
  }
  /** Questions already put to the owner in the current run (asked once per run, even across retries). */
  private askedThisRun = new Set<string>();
  private pendingQuestionResolve: ((answer: string | null) => void) | null = null;
  /** Questions asked to the owner since start (session summaries use the delta). */
  questionsAsked = 0;

  /** Answer (or skip with null/empty) the question the engine is currently asking the user. */
  answerQuestion(applicationId: string, questionId: string, answer: string | null): { ok: boolean; error?: string } {
    const q = this.state.pendingQuestion;
    if (!q || q.applicationId !== applicationId || q.id !== questionId || !this.pendingQuestionResolve) {
      return { ok: false, error: 'No question is waiting for an answer' };
    }
    this.pendingQuestionResolve(answer && answer.trim() ? answer.trim() : null);
    return { ok: true };
  }

  /** Ask the user (via the board) for an answer the engine could not work out. Resolves null on skip/timeout. */
  private askUser(application: Application, spec: { label: string; type: string; options?: string[]; required?: boolean; context?: string }, suggested: string, timeoutSec: number): Promise<string | null> {
    const q: PendingQuestion = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      applicationId: application.id,
      company: application.job?.company ?? '',
      title: application.job?.title ?? '',
      question: spec.label,
      type: spec.type,
      options: spec.options && spec.options.length ? spec.options : undefined,
      suggested,
      required: spec.required,
      context: spec.context || undefined,
      askedAt: new Date().toISOString(),
    };
    this.state.pendingQuestion = q;
    this.questionsAsked++;
    this.emit('question', `Need your answer: "${spec.label}"${(spec as any).context ? ` (${String((spec as any).context).slice(0, 80)})` : ''}`, application.id, { question: q });
    this.eventsGateway.server?.emit('apply:question_required', q);
    this.alerts.raise('question', `LinkedIn is asking a question for ${application.job?.company ?? 'a job'}: ${spec.label.slice(0, 160)}. Please answer on the board.`, { repeat: 3, intervalSec: 45 });
    return new Promise<string | null>((resolve) => {
      const done = (a: string | null) => {
        clearTimeout(timer);
        this.pendingQuestionResolve = null;
        this.state.pendingQuestion = null;
        this.alerts.clear('question');
        this.eventsGateway.server?.emit('apply:question_answered', { id: q.id, applicationId: application.id, answer: a });
        resolve(a);
      };
      const timer = setTimeout(() => {
        this.logger.warn(`No answer from user for "${spec.label}" within ${timeoutSec}s; using default`);
        this.answerService.rememberUnanswered(spec.label, spec.options);
        done(null);
      }, timeoutSec * 1000);
      this.pendingQuestionResolve = done;
    });
  }

  /** Stop the in-flight run (if any): the wizard is discarded and the application goes back to 'assessed'. */
  abort(reason = 'Stopped by user'): boolean {
    if (!this.state.running) return this.hirist.abort(reason);
    this.abortRequested = true;
    this.state.stage = 'stopping';
    this.emit('stopping', `${reason}. Discarding the LinkedIn draft...`, this.state.applicationId);
    if (this.pendingConfirm) this.pendingConfirm.resolve('cancel');
    if (this.pendingQuestionResolve) this.pendingQuestionResolve(null);
    return true;
  }

  /**
   * Put an application back to 'assessed' so it can be applied again. Aborts the run first if this
   * application is the one in flight. Used for rows stuck in 'applying' and for manual retries.
   */
  async reset(applicationId: string): Promise<Application> {
    const app = await this.appRepo.findOne({ where: { id: applicationId }, relations: ['job'] });
    if (!app) throw new NotFoundException(`Application ${applicationId} not found`);
    if (this.state.running && this.state.applicationId === applicationId) {
      this.abort('Reset requested');
      for (let i = 0; i < 60 && this.state.running; i++) await sleep(500);
    }
    if (app.status === ApplicationStatus.APPLIED) return app;
    app.status = ApplicationStatus.ASSESSED;
    app.notes = 'Reset by user; ready to apply again.';
    await this.appRepo.save(app);
    this.emit('reset', `Application for ${app.job?.company ?? ''} reset to 'assessed'.`, app.id);
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company });
    return app;
  }

  constructor(
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browserService: BrowserService,
    private readonly linkedInJobs: LinkedInJobsService,
    private readonly answerService: AnswerService,
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
    private readonly alerts: AlertService,
    private readonly outreach: OutreachService,
    private readonly hirist: HiristLink,
  ) {}

  /**
   * A backend restart (code rebuild, crash) kills any in-flight run and leaves its application
   * row stuck in 'applying' / 'awaiting_confirmation', which disables Apply in the UI and hides the
   * job from Autopilot. Put those rows back to 'assessed' so they are retried.
   */
  async onModuleInit(): Promise<void> {
    const stuck = await this.appRepo.find({
      where: { status: In([ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION]) },
      relations: ['job'],
    });
    for (const app of stuck) {
      // In the split setup the Hirist worker owns its own in-flight rows (it may still be applying while this
      // process restarts); it resets them itself when it restarts.
      if (this.hirist.remote && app.job?.platform === JobPlatform.HIRIST) continue;
      app.status = ApplicationStatus.ASSESSED;
      app.notes = `Previous attempt interrupted by a backend restart at ${new Date().toLocaleString()}; will be retried.`;
      await this.appRepo.save(app);
      this.logger.warn(`Reset interrupted application for ${app.job?.company ?? app.id} back to 'assessed'`);
      this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company });
    }
  }

  getState(): ApplyState {
    const h = this.hirist.getState();
    const base = h.running ? { ...this.state, running: true, applicationId: h.applicationId, stage: h.stage, awaitingConfirmation: h.awaitingConfirmation, screenshotUrl: h.screenshotUrl, startedAt: h.startedAt } : this.state;
    return { ...base, queued: this.autoQueue.map((q) => q.applicationId) };
  }

  /**
   * Diagnostic snapshot of the LinkedIn view and any open Easy Apply dialog,
   * taken over the backend's own CDP connection (the app tolerates one client).
   */
  /** Every visible control (button, link, role=button) whose text or label looks like an apply action: "tag[role] text". */
  private async applyControlsSeen(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('button, a, [role="button"]'))
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ el, label: `${el.getAttribute('aria-label') || ''} ${(el.textContent || '').replace(/\s+/g, ' ')}`.trim() }))
          .filter(({ label }) => /apply|continue|applied|save/i.test(label))
          .map(({ el, label }) => `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''}${el.closest('dialog, [role="dialog"], [aria-modal="true"]') ? '(in dialog)' : ''} ${label.slice(0, 50)}`),
      )
      .catch(() => []);
  }

  async debugDialog(): Promise<Record<string, any>> {
    const page = await this.browserService.findLinkedInPage();
    if (!page) return { error: 'No LinkedIn page' };
    const dialog = page.locator(DIALOG_SELECTOR).first();
    const open = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false));
    const base: Record<string, any> = { url: page.url(), title: await page.title().catch(() => ''), dialogOpen: open };
    if (!open) {
      base.pageButtons = await this.applyControlsSeen(page);
      base.appliedMarker = await page.evaluate(() => /Application status|You applied|Application submitted/.test(document.body.innerText || '')).catch(() => null);
      base.bodyText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1500)).catch(() => '');
      return base;
    }
    const controls = await this.discoverControls(dialog);
    base.stepTitle = await this.stepTitle(dialog);
    base.errors = await this.collectErrors(dialog);
    base.controls = controls.map((c) => ({ kind: c.kind, label: c.label.slice(0, 80), context: (c.context || '').slice(0, 160), value: c.value.slice(0, 60), options: c.options.slice(0, 8), required: c.required, prefilled: c.prefilled, error: c.errorText }));
    base.buttons = await dialog
      .evaluate((el: HTMLElement) =>
        Array.from(el.querySelectorAll('button')).map((b) => `${b.getAttribute('aria-label') || ''} / ${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 60)),
      )
      .catch(() => []);
    base.text = await dialog.evaluate((el: HTMLElement) => (el.innerText || '').replace(/\s+/g, ' ').slice(0, 1200)).catch(() => '');
    // Raw markup of radio/checkbox groups (for fixing option parsing on new form variants).
    base.radioGroupsHtml = await dialog
      .evaluate((el: HTMLElement) => {
        const out: string[] = [];
        const seen = new Set<Element>();
        for (const i of Array.from(el.querySelectorAll('input[type="radio"], input[type="checkbox"]'))) {
          let g: Element | null = i.closest('fieldset, [role="radiogroup"], [role="group"]');
          if (!g) {
            g = i;
            for (let k = 0; k < 3 && g.parentElement && g.parentElement !== el; k++) g = g.parentElement;
          }
          if (seen.has(g)) continue;
          seen.add(g);
          out.push(g.outerHTML.replace(/\s+/g, ' ').slice(0, 3000));
          if (out.length >= 4) break;
        }
        return out;
      })
      .catch(() => []);
    return base;
  }

  private emit(stage: string, status: string, applicationId?: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.state.stage = stage;
    this.eventsGateway.server?.emit('hunt:status', {
      stage,
      status,
      timestamp: new Date().toLocaleTimeString(),
      applicationId,
      ...extra,
    });
    this.eventsGateway.server?.emit('apply:progress', { stage, status, applicationId, ...extra });
  }

  private get screenshotsDir(): string {
    return path.resolve(process.cwd(), '..', 'screenshots');
  }

  // -------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------

  /** Called by the UI (or auto-submit) to resolve the Review-step gate. */
  confirm(applicationId: string, action: 'submit' | 'cancel'): { ok: boolean; error?: string } {
    if (!this.pendingConfirm || this.pendingConfirm.applicationId !== applicationId) {
      return this.hirist.confirm(applicationId, action);
    }
    this.pendingConfirm.resolve(action);
    this.pendingConfirm = null;
    return { ok: true };
  }

  /**
   * @param opts.autoSubmit  Submit without the confirmation gate (used by Autopilot,
   *                         which applies its own guard rails before asking for this).
   */
  async apply(applicationId: string, opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } = {}): Promise<ApplyResult> {
    if (this.state.running || this.hirist.getState().running) {
      throw new Error(`Another application (${this.state.applicationId}) is in progress`);
    }
    const application = await this.appRepo.findOne({ where: { id: applicationId }, relations: ['job'] });
    if (!application) throw new NotFoundException(`Application ${applicationId} not found`);
    const job = application.job;
    const settings = this.settingsService.getRaw();

    if (application.status === ApplicationStatus.APPLIED) {
      return this.result(application, false, 0, 'Already applied');
    }
    if (!application.resumePath || !fs.existsSync(application.resumePath)) {
      return this.fail(application, 'Tailored resume PDF is missing. Run the assessment first.');
    }
    // The automatic PDF check (pages, text layer, contact details) must pass: an unreadable PDF is invisible to the eye.
    if (application.resumeCheck && application.resumeCheck.ok === false) {
      const why = (application.resumeCheck.problems || []).join('; ');
      this.emit('resume_check_failed', `Resume PDF check failed for ${job.company}: ${why}`, applicationId);
      return this.result(application, false, 0, `The tailored resume failed its PDF check (${why}). Re-assess the job to regenerate it before applying.`);
    }
    // Owner rule: nothing is submitted with a resume the owner has not looked at. Checked before the
    // LinkedIn view is touched, and the application keeps its status so it stays listed as ready.
    if (settings.apply.requireResumeVerification !== false && !application.resumeVerifiedAt) {
      this.emit('resume_unverified', `Resume not verified for ${job.company}: open the tailored PDF and press "Resume verified" first`, applicationId);
      return this.result(application, false, 0, 'Resume not verified. Open the tailored PDF on the board or the phone and press "Resume verified", then apply.');
    }
    // Hirist jobs: same checks above, their own engine from here (the AutoApply Chrome, not the LinkedIn app).
    if (job.platform === JobPlatform.HIRIST) return this.hirist.apply(applicationId, opts);
    if (!job.isEasyApply) {
      return this.fail(application, 'This job is not Easy Apply. Apply on the company site manually.');
    }

    // Own the LinkedIn view for the whole run; background work (email watcher, scans) yields to us.
    this.emit('waiting_for_view', 'Waiting for the LinkedIn view to be free...', applicationId);
    await this.browserService.acquireWithPriority('easy-apply');
    this.abortRequested = false;
    this.askedThisRun.clear();
    this.state = { running: true, applicationId, startedAt: new Date().toISOString(), answers: [] };
    application.status = ApplicationStatus.APPLYING;
    application.notes = null as any;
    await this.appRepo.save(application);
    this.eventsGateway.emitApplyStatus({ applicationId, jobId: job.id, status: application.status, company: job.company });

    let steps = 0;
    try {
      this.emit('started', `Opening ${job.title} @ ${job.company} in your Chrome`, applicationId);
      const page = await this.linkedInJobs.openJob(job);
      // 2026-12-09: a security check (/checkpoint) sat in the tab for a day and every attempt failed a job. LinkedIn
      // can show the job page first and switch to the check a moment later, so look again after a short wait.
      // The job is not at fault: put it back in the queue and tell the owner.
      const blocked = async (): Promise<boolean> => {
        if (await this.browserService.isLoggedIn(page)) return false;
        application.status = ApplicationStatus.ASSESSED;
        application.notes = 'Not applied yet: LinkedIn shows a sign-in or security check in the AutoApply Chrome. Ready to apply once you clear it.';
        await this.appRepo.save(application);
        this.eventsGateway.emitApplyStatus({ applicationId, jobId: job.id, status: application.status, company: job.company });
        this.reportLinkedInBlocked(page.url());
        return true;
      };
      if (await blocked()) return this.result(application, false, steps, LINKEDIN_BLOCKED);
      await sleep(2500);
      if (await blocked()) return this.result(application, false, steps, LINKEDIN_BLOCKED);

      const alreadyApplied = await this.pageShowsApplied(page);
      if (alreadyApplied) {
        job.alreadyApplied = true;
        await this.jobRepo.save(job);
        return await this.fail(application, 'LinkedIn shows this job as already applied.', ApplicationStatus.SKIPPED);
      }

      const closed = await page
        .evaluate(() => /No longer accepting applications|This job is no longer available|job has been closed|position has been filled/i.test(document.body.innerText || ''))
        .catch(() => false);
      if (closed) {
        job.isClosed = true;
        await this.jobRepo.save(job);
        return await this.fail(application, 'Posting is closed on LinkedIn ("No longer accepting applications").', ApplicationStatus.SKIPPED);
      }

      this.emit('opening_wizard', 'Clicking Easy Apply', applicationId);
      if (!(await this.openWizard(page))) {
        if (await blocked()) return this.result(application, false, steps, LINKEDIN_BLOCKED);
        const external = await page
          .evaluate(() => Array.from(document.querySelectorAll('button, a')).some((b) => /apply on company (web)?site|apply externally/i.test((b.textContent || '') + (b.getAttribute('aria-label') || ''))))
          .catch(() => false);
        if (this.wizardBlank) {
          return await this.fail(application, 'LinkedIn opened the Easy Apply dialog but its form did not load (blank dialog, twice). It will be retried once automatically.');
        }
        const seen = await this.applyControlsSeen(page);
        if (!external && !seen.length) {
          // 14 Dec 2026: InstaSupply / Codeyoung / E-Solutions showed no apply control at all twice, while VUI Live,
          // which failed this way on 11 Dec, went through on retry. Treat it as a page that did not load: keep a
          // screenshot of what LinkedIn showed and let the autopilot retry once.
          const shot = await this.screenshot(page.locator('main, body').first(), page, applicationId).catch(() => '');
          if (shot) application.screenshotPath = shot;
          return await this.fail(application, `The job page showed no Easy Apply button at all (the page did not load, or the posting changed).${shot ? ' See the screenshot.' : ''} It will be retried once automatically.`);
        }
        return await this.fail(
          application,
          external
            ? 'This job now uses "Apply on company website" (not Easy Apply).'
            : `Neither an "Easy Apply" nor a draft "Continue" button was found on the job page.${seen.length ? ` Controls seen: ${seen.slice(0, 6).join(' | ')}.` : ' No apply-like control was visible at all (page still loading, or the posting is closed).'}`,
          external ? ApplicationStatus.SKIPPED : ApplicationStatus.FAILED,
        );
      }

      const answers: ScreeningAnswer[] = [...(application.screeningQA || [])];
      let lastSignature = '';
      let repeats = 0;
      let acknowledged = 0;

      for (steps = 1; steps <= settings.apply.maxWizardSteps; steps++) {
        const dialog = page.locator(DIALOG_SELECTOR).first();
        if (this.abortRequested) {
          await this.discardWizard(page, dialog).catch(() => undefined);
          return await this.stopped(application);
        }
        if ((await dialog.count()) === 0 || !(await dialog.isVisible().catch(() => false))) {
          // Dialog vanished: either submitted (handled below) or closed by the user.
          if (await this.pageShowsApplied(page)) {
            return await this.succeed(application, answers, steps, true);
          }
          // LinkedIn re-renders the modal now and then (11 Dec 2026: five jobs lost this way): look again before giving up.
          await sleep(4000);
          const back = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false));
          if (!back) {
            if (await this.pageShowsApplied(page)) return await this.succeed(application, answers, steps, true);
            return await this.fail(application, 'The Easy Apply dialog closed before submission (LinkedIn dropped it; the form did not load again). It will be retried once automatically.');
          }
        }

        await this.waitForDialogContent(dialog, 20000);
        const stepTitle = await this.stepTitle(dialog);
        this.state.stepTitle = stepTitle;
        this.emit('form_filling', `Step ${steps}: ${stepTitle}`, applicationId, { stepTitle });

        // Fill everything on this step (resume upload included).
        const filled = await this.fillStep(page, dialog, application, answers, {});
        if (filled.uploaded) this.emit('resume_uploaded', `Uploaded ${path.basename(application.resumePath)}`, applicationId);

        application.screeningQA = answers;
        await this.appRepo.save(application);
        this.state.answers = answers;

        // Review step?
        const submitBtn = await this.findButton(dialog, ['Submit application'], /submit application/i);
        if (submitBtn) {
          if (settings.apply.uncheckFollowCompany) await this.uncheckFollowCompany(dialog);
          const shot = await this.screenshot(dialog, page, application.id);
          application.screenshotPath = shot || (null as any);
          const screenshotUrl = shot ? `/screenshots/${encodeURIComponent(path.basename(shot))}` : '';
          this.state.screenshotUrl = screenshotUrl;

          let decision: 'submit' | 'cancel' | 'timeout' = 'submit';
          // Autopilot and the drain ask for autoSubmit: nobody is necessarily watching.
          const unattended = opts.autoSubmit === true;
          const holdSec = unattended ? Math.min(settings.apply.confirmationTimeoutSec, (settings.apply as any).unattendedHoldSec ?? 120) : settings.apply.confirmationTimeoutSec;
          // Unattended submit only when every answer is trustworthy.
          // Guardrail 2026-11-10: a confident answer can still be wrong ("on" for an essay at 0.9); every answer is
          // checked once more against its question right before Submit, and any failure holds the application.
          const guardFails = answers.filter((a) => a.source !== 'user' && !!rejectAnswer({ label: a.question, options: a.options }, a.answer, a.source));
          for (const g of guardFails) this.logger.warn(`Submit guard: "${g.question.slice(0, 60)}" -> "${String(g.answer).slice(0, 40)}": ${rejectAnswer({ label: g.question, options: g.options }, g.answer, g.source)}`);
          const lowConfidence = [...answers.filter((a) => a.source === 'default' || (a.confidence !== undefined && a.confidence < 0.5)), ...guardFails];
          let autoSubmit = opts.autoSubmit ?? settings.apply.autoSubmit;
          if (autoSubmit && lowConfidence.length && !(opts.allowLowConfidence ?? false)) {
            autoSubmit = false;
            this.emit('needs_review', `Auto-submit held back: ${lowConfidence.length} low-confidence answer(s) (${lowConfidence.map((a) => a.question.slice(0, 40)).join('; ')})`, applicationId);
          }
          if (!autoSubmit) {
            application.status = ApplicationStatus.AWAITING_CONFIRMATION;
            await this.appRepo.save(application);
            this.state.awaitingConfirmation = true;
            this.emit('awaiting_confirmation', 'Form is complete. Confirm submission in the app.', applicationId, { screenshotUrl });
            this.eventsGateway.server?.emit('apply:confirm_required', {
              applicationId,
              jobId: job.id,
              company: job.company,
              title: job.title,
              screenshotUrl,
              answers,
              resumePdf: `/generated/resumes/${encodeURIComponent(path.basename(application.resumePath))}`,
            });
            // Unattended runs (autopilot / drain ask for autoSubmit) hold the LinkedIn view only briefly: a 15-minute
            // wait blocked every scan, and the timed-out application was picked again at once (Bakuun Holdings looped
            // for hours on 2026-11-23 and LinkedIn applied nothing).
            decision = await this.waitForConfirmation(applicationId, holdSec);
            this.state.awaitingConfirmation = false;
          }

          if (decision === 'timeout' && unattended) {
            const need = lowConfidence.map((a) => `"${a.question.slice(0, 60)}"`).join(', ');
            this.emit('cancelled', `Nobody confirmed within ${Math.round(holdSec / 60)} min; the draft is discarded and the application waits for you on the board.`, applicationId);
            await this.discardWizard(page, dialog);
            application.status = ApplicationStatus.FAILED;
            // Worded so the autopilot's transient-failure retry does not pick it up again.
            application.notes = `Held for your review: ${lowConfidence.length} answer(s) need you (${need || 'see the review screenshot'}). Answer them on the board, then press Apply again.`;
            await this.appRepo.save(application);
            this.eventsGateway.emitApplyStatus({ applicationId: application.id, jobId: job.id, status: application.status, company: job.company });
            return this.result(application, false, steps, 'Held for your review');
          }
          if (decision === 'timeout') {
            this.emit('cancelled', 'No confirmation within the time limit. Discarding the LinkedIn draft; the application stays ready to apply.', applicationId);
            await this.discardWizard(page, dialog);
            application.status = ApplicationStatus.ASSESSED;
            application.notes = 'Review-step confirmation timed out; ready to apply again.';
            await this.appRepo.save(application);
            this.eventsGateway.emitApplyStatus({ applicationId: application.id, jobId: job.id, status: application.status, company: job.company });
            return this.result(application, false, steps, 'Confirmation timed out');
          }
          if (decision === 'cancel') {
            this.emit('cancelled', 'Submission cancelled by user. Discarding the LinkedIn draft.', applicationId);
            await this.discardWizard(page, dialog);
            if (this.abortRequested) return await this.stopped(application);
            return await this.fail(application, 'Cancelled by user at the Review step.', ApplicationStatus.SKIPPED);
          }

          this.emit('submitting', 'Clicking Submit application', applicationId);
          await clickSafe(submitBtn, 5000);
          const confirmed = await this.waitForSubmissionConfirmation(page);
          if (confirmed) {
            await this.closePostApplyDialog(page);
            return await this.succeed(application, answers, steps, true);
          }
          // Submit clicked but no confirmation: check for inline errors.
          const errs = await this.collectErrors(dialog);
          if (errs.length) {
            return await this.fail(application, `Submit rejected: ${errs.join(' | ')}`);
          }
          return await this.fail(application, 'Submit was clicked but LinkedIn did not confirm the application. Check the tab.');
        }

        // Next / Review
        const nextBtn =
          (await this.findButton(dialog, ['Continue to next step'], /^next$/i)) ||
          (await this.findButton(dialog, ['Review your application'], /^review$/i));
        if (!nextBtn) {
          // Notice steps such as LinkedIn's "Job search safety reminder" have only an acknowledgement button
          // ("Continue applying"); press it and carry on (2026-11-13: Salesblox and Math of Marketing failed here).
          if (acknowledged < 3) {
            const ack = await this.acknowledgeNotice(page);
            if (ack) {
              acknowledged++;
              this.emit('form_filling', `Step "${stepTitle}" is a notice; pressed "${ack}"`, applicationId);
              await jitter(1500, 2500);
              continue;
            }
          }
          // Record what the step offers so the next fix is based on the real page.
          // Every button-like control in any open dialog (offsetParent is null for fixed elements, so no visibility filter).
          const seen = await page
            .evaluate(() =>
              Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] *, [aria-modal="true"] *, .artdeco-modal *, dialog *'))
                .filter((el) => /^(BUTTON|A|INPUT)$/.test(el.tagName) || el.getAttribute('role') === 'button')
                .map((el) => `${el.tagName.toLowerCase()}${(el as HTMLInputElement).type ? `[${(el as HTMLInputElement).type}]` : ''}${el.getClientRects().length ? '' : '(hidden)'} ${`${el.getAttribute('aria-label') || ''} / ${el.textContent || ''}`.replace(/\s+/g, ' ').trim().slice(0, 50)}`)
                .filter((s, i, a) => s.trim().length > 3 && a.indexOf(s) === i)
                .slice(0, 20),
            )
            .catch(() => [] as string[]);
          const text = await dialog.innerText().then((t) => t.replace(/\s+/g, ' ').slice(-400)).catch(() => '');
          this.logger.warn(`No Next on "${stepTitle}". Text: ${text} | Controls: ${seen.join(' | ')}`);
          if (!seen.length && !text.trim()) {
            // A title and nothing else: LinkedIn stopped rendering the form (E-Solutions, The Snag, VeriSmart 11 Dec).
            await this.discardWizard(page, dialog).catch(() => undefined);
            return await this.fail(application, `The Easy Apply form went blank on step "${stepTitle}" (the form did not load). It will be retried once automatically.`);
          }
          return await this.fail(application, `No Next/Review/Submit button on step "${stepTitle}". Finish it manually in Chrome. Controls seen: ${seen.join(' | ')}. Text: ${text.slice(0, 160)}`);
        }

        const signatureBefore = await this.stepSignature(dialog);
        try {
          await clickSafe(nextBtn, 8000);
        } catch (err: any) {
          // Not fatal: the stuck detector below decides whether the wizard moved on.
          this.logger.warn(`Next/Review click did not complete: ${String(err.message).split('\n')[0]}`);
        }
        await jitter(900, 1600);

        // Validation errors? Re-answer the offending fields and retry (up to 2 times).
        let errors = await this.collectErrors(dialog);
        let retry = 0;
        while (errors.length && retry < 2) {
          retry++;
          this.emit('fixing_errors', `Validation errors (${errors.length}), retry ${retry}: ${errors.join(' | ')}`, applicationId);
          await this.fillStep(page, dialog, application, answers, { retryErrors: true });
          application.screeningQA = answers;
          await this.appRepo.save(application);
          const btn =
            (await this.findButton(dialog, ['Continue to next step'], /^next$/i)) ||
            (await this.findButton(dialog, ['Review your application'], /^review$/i));
          if (!btn) break;
          await clickSafe(btn, 5000);
          await jitter(900, 1600);
          errors = await this.collectErrors(dialog);
        }
        if (errors.length) {
          return await this.fail(application, `Could not satisfy LinkedIn validation on "${stepTitle}": ${errors.join(' | ')}. The dialog is left open for you.`);
        }

        // Stuck detection
        const signatureAfter = await this.stepSignature(dialog);
        if (signatureAfter === signatureBefore && signatureAfter === lastSignature) {
          repeats++;
          if (repeats >= 2) {
            return await this.fail(application, `Wizard did not advance past "${stepTitle}". The dialog is left open for you.`);
          }
        } else {
          repeats = 0;
        }
        lastSignature = signatureAfter;
      }
      return await this.fail(application, `Exceeded ${settings.apply.maxWizardSteps} wizard steps.`);
    } catch (err: any) {
      this.logger.error(`Apply failed: ${err.message}`, err.stack);
      return await this.fail(application, err.message);
    } finally {
      this.pendingConfirm = null;
      this.browserService.release('easy-apply');
      this.state = { running: false, applicationId, stage: this.state.stage, answers: this.state.answers, screenshotUrl: this.state.screenshotUrl };
    }
  }

  private lastBlockedAlertAt = 0;

  /** Alert the owner that LinkedIn is on a sign-in page or security check; at most once every 30 minutes. */
  reportLinkedInBlocked(url = ''): void {
    if (Date.now() - this.lastBlockedAlertAt < 30 * 60_000) return;
    this.lastBlockedAlertAt = Date.now();
    const what = /checkpoint/.test(url) ? 'a security check ("I\'m not a robot")' : 'a sign-in page';
    this.logger.warn(`LinkedIn shows ${what}: ${url.slice(0, 120)}. LinkedIn applying is paused until the owner clears it.`);
    this.alerts.raise('linkedin_login', `LinkedIn is showing ${what} in the AutoApply Chrome window. Please complete it there; LinkedIn applying waits until then.`, { repeat: 3, intervalSec: 120 });
  }

  // -------------------------------------------------------------------
  // Outcome helpers
  // -------------------------------------------------------------------

  private result(app: Application, success: boolean, steps: number, error?: string): ApplyResult {
    return {
      success,
      applicationId: app.id,
      status: app.status,
      confirmed: app.submissionConfirmed,
      steps,
      answers: app.screeningQA || [],
      error,
      screenshotUrl: app.screenshotPath ? `/screenshots/${encodeURIComponent(path.basename(app.screenshotPath))}` : undefined,
    };
  }

  private async succeed(app: Application, answers: ScreeningAnswer[], steps: number, confirmed: boolean): Promise<ApplyResult> {
    app.status = ApplicationStatus.APPLIED;
    app.appliedAt = new Date();
    app.submissionConfirmed = confirmed;
    app.screeningQA = answers;
    await this.appRepo.save(app);
    if (app.job) {
      app.job.alreadyApplied = true;
      await this.jobRepo.save(app.job);
    }
    for (const a of answers) {
      if (a.source && a.source !== 'default') this.answerService.remember(a.question, a.answer, a.source, { options: a.options });
    }
    this.emit('completed', `Application submitted to ${app.job?.company} and confirmed by LinkedIn.`, app.id);
    // Draft the HR message now (contact lookup + text); it waits on the board for the owner's Send.
    if (app.job) {
      this.outreach
        .prepare(app.job.id)
        .then((r) => {
          if (r.contact) this.emit('outreach_ready', `HR message drafted for ${r.contact.name} (${app.job?.company}); press Send on the board when you want it delivered.`, app.id);
        })
        .catch(() => undefined);
    }
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company, jobApplied: true });
    this.eventsGateway.emitApplicationUpdate({ applicationId: app.id, status: app.status });
    return this.result(app, true, steps);
  }

  /** Run stopped by the user: back to 'assessed' so it can be retried. */
  private async stopped(app: Application): Promise<ApplyResult> {
    app.status = ApplicationStatus.ASSESSED;
    app.notes = 'Stopped by user before submission; ready to apply again.';
    await this.appRepo.save(app);
    this.emit('stopped', 'Run stopped; application reset to assessed.', app.id);
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company, stopped: true });
    return this.result(app, false, 0, 'Stopped by user');
  }

  private async fail(app: Application, reason: string, status: ApplicationStatus = ApplicationStatus.FAILED): Promise<ApplyResult> {
    app.status = status;
    app.notes = reason;
    await this.appRepo.save(app);
    this.emit(status === ApplicationStatus.SKIPPED ? 'skipped' : 'error', reason, app.id);
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status, error: reason, company: app.job?.company, jobClosed: !!app.job?.isClosed, jobApplied: !!app.job?.alreadyApplied });
    this.eventsGateway.emitApplicationUpdate({ applicationId: app.id, status });
    return this.result(app, false, 0, reason);
  }

  private waitForConfirmation(applicationId: string, timeoutSec: number): Promise<'submit' | 'cancel' | 'timeout'> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingConfirm?.applicationId === applicationId) {
          this.pendingConfirm = null;
          this.logger.warn('Confirmation timed out; discarding the draft and keeping the application ready');
          resolve('timeout');
        }
      }, timeoutSec * 1000);
      this.pendingConfirm = {
        applicationId,
        resolve: (a) => {
          clearTimeout(timer);
          resolve(a);
        },
      };
    });
  }

  // -------------------------------------------------------------------
  // Page helpers
  // -------------------------------------------------------------------

  private async pageShowsApplied(page: Page): Promise<boolean> {
    return page
      .evaluate(() => {
        const top = document.querySelector('.jobs-unified-top-card, .job-details-jobs-unified-top-card, .jobs-details__main-content, main') || document.body;
        const t = (top as HTMLElement).innerText || '';
        // An Easy Apply button, or a draft's "Continue" button, means the application is not submitted yet.
        const hasApplyButton = Array.from(top.querySelectorAll('button')).some((b) => {
          const s = (b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '');
          return /easy apply/i.test(s) || /^\s*continue(\s+applying|\s+application)?\s*$|continue applying/i.test(s);
        });
        return !hasApplyButton && /Applied\s+(\d+|a|an)\s+\w+\s+ago|Application submitted|You applied|See application|Applied on/i.test(t);
      })
      .catch(() => false);
  }

  /** Set by openWizard when the dialog opened but its form never rendered. */
  private wizardBlank = false;

  private async openWizard(page: Page): Promise<boolean> {
    this.wizardBlank = false;
    // A dialog left open by an earlier (failed) run carries stale state: discard it and start fresh.
    if (await page.locator(DIALOG_SELECTOR).first().isVisible().catch(() => false)) {
      this.logger.warn('An Easy Apply dialog was already open; discarding it to start from step 1');
      await this.discardWizard(page, page.locator(DIALOG_SELECTOR).first()).catch(() => undefined);
      await sleep(2000);
    }
    // Let the job page settle: the app renders the top card (and its apply button) after load.
    await page
      .waitForFunction(
        () =>
          Array.from(document.querySelectorAll('button, a, [role="button"]')).some((b) => /easy apply|^apply\b|^\s*continue\b|continue applying/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''))) ||
          /Application status|Applied/.test(document.body.innerText || ''),
        undefined,
        { timeout: 20000 },
      )
      .catch(() => undefined);
    // "Easy Apply" on a fresh job; "Continue" / "Continue applying" when LinkedIn kept a draft of an earlier attempt.
    const continueText = /^\s*continue(\s+applying|\s+application)?\s*$|continue applying/i;
    const candidates: { sel: string; text: RegExp; draft: boolean }[] = [
      { sel: '.jobs-apply-button--top-card button', text: /easy apply/i, draft: false },
      { sel: 'button.jobs-apply-button', text: /easy apply/i, draft: false },
      { sel: 'button[aria-label^="Easy Apply"]', text: /easy apply/i, draft: false },
      { sel: 'button:has-text("Easy Apply")', text: /easy apply/i, draft: false },
      { sel: '.jobs-apply-button--top-card button', text: continueText, draft: true },
      { sel: 'button.jobs-apply-button', text: continueText, draft: true },
      { sel: '.jobs-s-apply button', text: continueText, draft: true },
      { sel: 'button[aria-label*="Continue applying"], button[aria-label^="Continue"]', text: /continue/i, draft: true },
      { sel: '.jobs-unified-top-card button, .job-details-jobs-unified-top-card button, .jobs-details__main-content button', text: continueText, draft: true },
      // The app's newer layout has no stable class names and may render the control as a link or a role=button:
      // match any visible control by its exact text (the dialog is not open at this point, so this is the top card).
      { sel: 'a[href], [role="button"]', text: /easy apply/i, draft: false },
      { sel: 'button, a[href], [role="button"]', text: continueText, draft: true },
    ];
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const c of candidates) {
        const btn = page.locator(c.sel).filter({ hasText: c.text }).first();
        if ((await btn.count()) === 0) continue;
        if (!(await btn.isVisible().catch(() => false))) continue;
        await jitter(400, 900);
        try {
          await clickSafe(btn, 4000);
        } catch (err: any) {
          this.logger.warn(`${c.draft ? 'Continue' : 'Easy Apply'} click failed (${c.sel}): ${String(err.message).split('\n')[0]}`);
          continue;
        }
        try {
          await page.locator(DIALOG_SELECTOR).first().waitFor({ state: 'visible', timeout: 8000 });
          if (c.draft) {
            this.emit('draft_resumed', 'LinkedIn kept a draft of an earlier attempt; continuing it from the first step', this.state.applicationId);
            await this.acceptDraftPrompt(page);
          }
          if (!(await this.waitForDialogContent(page.locator(DIALOG_SELECTOR).first()))) {
            // 11 Dec 2026: a blank dialog was used anyway, failed, and was left open for the next job. Close it,
            // reload the job page and try once more; a second blank one fails as "did not load" (retried later).
            this.logger.warn('Easy Apply dialog opened but its form did not render within 30s; closing it and reloading the job page');
            this.wizardBlank = true;
            await this.discardWizard(page, page.locator(DIALOG_SELECTOR).first()).catch(() => undefined);
            if (attempt >= 1) return false;
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined);
            await sleep(4000);
            break; // next attempt, from the first candidate
          }
          this.wizardBlank = false;
          // A draft reopens at the step where it was left; go back to step 1 so the resume step (tailored PDF) runs again.
          if (c.draft) await this.rewindWizard(page);
          await jitter(500, 900);
          return true;
        } catch {
          /* try the next candidate */
        }
      }
      if (attempt === 0) await sleep(3000); // the app can be slow right after a dialog was discarded
    }
    return (await page.locator(DIALOG_SELECTOR).first().isVisible().catch(() => false)) as boolean;
  }

  /** LinkedIn sometimes asks "Continue your application?" / "Resume application" before showing the draft: confirm it. */
  private async acceptDraftPrompt(page: Page): Promise<void> {
    const dialog = page.locator(DIALOG_SELECTOR).first();
    for (let i = 0; i < 3; i++) {
      const text = (await dialog.innerText().catch(() => '')) || '';
      if (!/where you left off|continue your application|resume (your )?application|saved (your )?(progress|application)|unfinished application/i.test(text)) return;
      const btn = dialog.getByRole('button', { name: /^(continue|resume|continue applying|yes, continue)$/i }).first();
      if ((await btn.count()) === 0) return;
      await clickSafe(btn, 4000).catch(() => undefined);
      await sleep(1200);
    }
  }

  /** Press "Back" until the wizard's first step is showing (bounded by the configured step limit). */
  private async rewindWizard(page: Page): Promise<void> {
    const max = this.settingsService.getRaw().apply.maxWizardSteps || 20;
    for (let i = 0; i < max; i++) {
      const dialog = page.locator(DIALOG_SELECTOR).first();
      const back = dialog.getByRole('button', { name: /^back$|back to previous step|go back/i }).first();
      if ((await back.count()) === 0 || !(await back.isVisible().catch(() => false))) return;
      await clickSafe(back, 3000).catch(() => undefined);
      await sleep(900);
    }
  }

  /**
   * The Windows app renders the Easy Apply dialog frame first and fills in the form a few seconds
   * later (longer on a cold start). Wait until there is something to act on: a form control, a
   * Next/Review/Submit button, or real text beyond the header.
   */
  private async waitForDialogContent(dialog: Locator, timeoutMs = 30000): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ready = await dialog
        .evaluate((el) => {
          const controls = el.querySelectorAll('input, select, textarea, [role="radio"], [role="combobox"]').length;
          const nav = Array.from(el.querySelectorAll('button')).some((b) => /next|review|submit|continue/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')));
          const text = (el as HTMLElement).innerText || '';
          return controls > 0 || nav || text.replace(/\s+/g, ' ').trim().length > 120;
        })
        .catch(() => false);
      if (ready) return true;
      await sleep(700);
    }
    return false;
  }

  private async stepTitle(dialog: Locator): Promise<string> {
    const t = await dialog
      .locator('h3, h2, .jobs-easy-apply-content h3, [data-test-form-title]')
      .first()
      .textContent()
      .catch(() => '');
    return (t || 'Step').replace(/\s+/g, ' ').trim();
  }

  private async stepSignature(dialog: Locator): Promise<string> {
    return dialog
      .evaluate((el: HTMLElement) => {
        // The Windows app has no <progress> and review-only pages have no labels,
        // so include the page counter ("3/5 pages") and the visible text itself.
        const headings = Array.from(el.querySelectorAll('h1, h2, h3')).map((h) => h.textContent?.trim() || '').join('|');
        const labels = Array.from(el.querySelectorAll('label, legend')).map((l) => l.textContent?.trim() || '').join('|');
        const text = (el.innerText || '').replace(/\s+/g, ' ');
        const pages = text.match(/\d+\s*\/\s*\d+\s*pages?/i)?.[0] || el.querySelector('progress')?.getAttribute('value') || '';
        return `${headings}::${pages}::${labels}::${text.slice(0, 1500)}`.slice(0, 4000);
      })
      .catch(() => String(Date.now()));
  }

  /**
   * Press the one acknowledgement button of a notice step or notice modal ("Continue applying", "I understand",
   * "Got it"), looking in every visible dialog. Never a button that discards, saves, dismisses or submits.
   * Returns the label pressed, or null.
   */
  private async acknowledgeNotice(page: Page): Promise<string | null> {
    const ACK = /\b(continue|i understand|understood|acknowledge|got it|proceed|okay)\b|^ok$/i;
    const NEVER = /discard|save|dismiss|cancel|close|submit|exit|back|report/i;
    // DIALOG_SELECTOR is a comma-joined list: add the control part to each entry, not just the last one.
    const containers = [...DIALOG_SELECTOR.split(/,\s*(?![^()]*\))/), '[role="dialog"]', '[aria-modal="true"]', '.artdeco-modal', 'dialog'];
    const buttons = page.locator(containers.map((d) => `${d} button, ${d} a, ${d} [role="button"]`).join(', '));
    const n = Math.min(await buttons.count().catch(() => 0), 60);
    for (let i = 0; i < n; i++) {
      const b = buttons.nth(i);
      if (!(await b.isVisible().catch(() => false))) continue;
      const label = ((await b.innerText().catch(() => '')) || (await b.getAttribute('aria-label').catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      const aria = (await b.getAttribute('aria-label').catch(() => '')) || '';
      // A control label, not a block of text that happens to contain "continue".
      if (!label || label.length > 40 || !ACK.test(label) || NEVER.test(`${label} ${aria}`)) continue;
      await clickSafe(b, 5000).catch(() => undefined);
      return label;
    }
    return null;
  }

  private async findButton(dialog: Locator, ariaLabels: string[], textRe: RegExp): Promise<Locator | null> {
    for (const label of ariaLabels) {
      const b = dialog.locator(`button[aria-label="${label}"]`).first();
      if ((await b.count()) > 0 && (await b.isVisible().catch(() => false))) return b;
    }
    const byText = dialog.locator('footer button, button').filter({ hasText: textRe }).first();
    if ((await byText.count()) > 0 && (await byText.isVisible().catch(() => false))) return byText;
    return null;
  }

  private async collectErrors(dialog: Locator): Promise<string[]> {
    return dialog
      .evaluate((el: HTMLElement) => {
        const nodes = Array.from(
          el.querySelectorAll('.artdeco-inline-feedback--error, .fb-dash-form-element__error-text, [role="alert"], .artdeco-inline-feedback__message'),
        );
        const texts = nodes
          .map((n) => (n as HTMLElement).innerText?.replace(/\s+/g, ' ').trim())
          .filter((t) => t && t.length > 2);
        // The Windows app marks invalid fields with aria-invalid and describes the error via aria-describedby.
        for (const inp of Array.from(el.querySelectorAll('[aria-invalid="true"]'))) {
          const ids = (inp.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          const msg = ids.map((i) => document.getElementById(i)?.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
          const label = inp.id ? document.querySelector(`label[for="${(window as any).CSS.escape(inp.id)}"]`)?.textContent?.trim() : '';
          texts.push(msg || `${label || 'A field'} is invalid`);
        }
        // The Windows app shows plain-text messages like "Invalid input" under the field.
        // Field labels also start with "Please select ..." / "Please enter ...": only treat text
        // outside <label>/<legend> and not ending in ":" or "*" as an error message.
        const inlineMsg = /^(invalid input|invalid|this field is required|required|please enter a valid .*|enter a valid .*|must be a (whole )?number|enter a (whole )?number|value must .*|please select an option|please make a selection)$/i;
        for (const n of Array.from(el.querySelectorAll('span, p, div'))) {
          if (n.children.length > 0) continue;
          if (n.closest('label, legend')) continue;
          const t = (n.textContent || '').replace(/\s+/g, ' ').trim();
          if (/[:*]$/.test(t)) continue;
          if (t && t.length < 80 && inlineMsg.test(t)) {
            const c = n.closest('div');
            const label = c?.querySelector('label')?.textContent?.replace(/\s+/g, ' ').trim() || c?.parentElement?.querySelector('label')?.textContent?.replace(/\s+/g, ' ').trim() || '';
            texts.push(label ? `${label}: ${t}` : t);
          }
        }
        // role="alert" is also used for positive toasts ("Resume uploaded successfully").
        const positive = /success|successfully|uploaded|saved|added|thank you|application sent/i;
        return Array.from(new Set(texts.filter((t) => !positive.test(t))));
      })
      .catch(() => []);
  }

  /**
   * Best-effort screenshot of the Review step. WebView2 cannot paint while the
   * LinkedIn window is minimised or hidden, so this is bounded and never fatal:
   * the confirmation box falls back to the answers list.
   */
  private async screenshot(dialog: Locator, page: Page, applicationId: string): Promise<string> {
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
    const file = path.join(this.screenshotsDir, `review_${applicationId}_${Date.now()}.png`);
    await page.bringToFront().catch(() => undefined);
    try {
      await dialog.screenshot({ path: file, timeout: 8000 });
      return file;
    } catch {
      try {
        await page.screenshot({ path: file, timeout: 8000 });
        return file;
      } catch (err: any) {
        this.logger.warn(`Screenshot skipped (window probably hidden): ${String(err.message).split('\n')[0]}`);
        return '';
      }
    }
  }

  private async uncheckFollowCompany(dialog: Locator): Promise<void> {
    // Find the checkbox by id or by its label text ("Follow <company>").
    const id = await dialog
      .evaluate((root: HTMLElement) => {
        for (const cb of Array.from(root.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[]) {
          const label = cb.id ? root.querySelector(`label[for="${(window as any).CSS.escape(cb.id)}"]`) : null;
          const text = `${cb.id} ${label?.textContent || ''} ${cb.getAttribute('aria-label') || ''}`;
          if (/follow/i.test(text)) return cb.checked ? cb.id : '';
        }
        return '';
      })
      .catch(() => '');
    if (!id) return;
    const label = dialog.locator(`label[for="${id}"]`).first();
    if ((await label.count()) > 0) await clickSafe(label);
    else await dialog.locator(`#${id}`).first().uncheck({ force: true }).catch(() => undefined);
  }

  private async waitForSubmissionConfirmation(page: Page): Promise<boolean> {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const ok = await page
        .evaluate(() => {
          const t = document.body.innerText || '';
          return /your application was sent|application was sent to|application submitted|you applied|applied\s+(just now|\d+\s*(s|m|min|minutes?|seconds?)\s*ago)/i.test(t);
        })
        .catch(() => false);
      if (ok) return true;
      await sleep(600);
    }
    return this.pageShowsApplied(page);
  }

  private async closePostApplyDialog(page: Page): Promise<void> {
    for (const sel of ['button[aria-label="Dismiss"]', 'button:has-text("Done")', 'button:has-text("Not now")', 'dialog button:has-text("Dismiss")', 'dialog button:has-text("Close")']) {
      const b = page.locator(sel).first();
      if ((await b.count()) > 0 && (await b.isVisible().catch(() => false))) {
        await clickSafe(b).catch(() => undefined);
        await jitter(400, 800);
        return;
      }
    }
  }

  private async discardWizard(page: Page, dialog: Locator): Promise<void> {
    const dismiss = dialog.locator('button[aria-label="Dismiss"], button[aria-label="Close"], button:has-text("Dismiss")').first();
    if ((await dismiss.count()) > 0) await clickSafe(dismiss).catch(() => undefined);
    else await page.keyboard.press('Escape').catch(() => undefined);
    await jitter(500, 900);
    const discard = page.locator('button[data-control-name="discard_application_confirm_btn"], button:has-text("Discard")').first();
    if ((await discard.count()) > 0 && (await discard.isVisible().catch(() => false))) {
      await clickSafe(discard).catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------
  // Field discovery and filling
  // -------------------------------------------------------------------

  /** Tags every control in the dialog with data-aa-idx and describes it. */
  private async discoverControls(dialog: Locator): Promise<Control[]> {
    return dialog.evaluate((root: HTMLElement) => {
      // Some posters type HTML entities into their questions ("Monday to Saturday &amp; 3-11pm"); decode the common ones.
      const clean = (s: string | null | undefined) =>
        (s || '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ')
          .replace(/\s*\*\s*$/, '')
          .trim();
      let counter = 0;
      const tag = (el: Element) => {
        const existing = el.getAttribute('data-aa-idx');
        if (existing) return parseInt(existing, 10);
        const idx = ++counter + Math.floor(Math.random() * 1000) * 1000;
        el.setAttribute('data-aa-idx', String(idx));
        return idx;
      };
      const containerOf = (el: Element): Element =>
        el.closest('.fb-dash-form-element, [data-test-form-element], .jobs-easy-apply-form-element, .jobs-easy-apply-form-section__grouping, fieldset, .artdeco-text-input--container, div') || el;
      const labelFor = (el: Element): string => {
        const id = el.getAttribute('id');
        if (id) {
          const esc = (window as any).CSS?.escape ? (window as any).CSS.escape(id) : id.replace(/([^\w-])/g, '\\$1');
          const l = root.querySelector(`label[for="${esc}"]`);
          if (l && clean(l.textContent)) return clean(l.textContent);
        }
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          const txt = labelledBy
            .split(/\s+/)
            .map((i) => document.getElementById(i)?.textContent || '')
            .join(' ');
          if (clean(txt)) return clean(txt);
        }
        const aria = el.getAttribute('aria-label');
        if (aria && clean(aria)) return clean(aria);
        const c = containerOf(el);
        const inner = c.querySelector('label, legend, .fb-dash-form-element__label, .artdeco-text-input--label, span.t-bold, .jobs-easy-apply-form-element__label-title');
        if (inner && clean(inner.textContent)) return clean(inner.textContent);
        const ph = el.getAttribute('placeholder');
        if (ph) return clean(ph);
        // Fallback: the container's text without the control itself (a <select>'s options would otherwise be glued on).
        const cl = c.cloneNode(true) as HTMLElement;
        cl.querySelectorAll('select, option, textarea, input, button').forEach((n) => n.remove());
        return clean(cl.textContent).slice(0, 120);
      };
      const errorFor = (el: Element): string => {
        const c = el.closest('.fb-dash-form-element, [data-test-form-element], .jobs-easy-apply-form-element, fieldset, .artdeco-text-input--container') || el.parentElement;
        const e = c?.querySelector('.artdeco-inline-feedback--error, .fb-dash-form-element__error-text, [role="alert"]');
        if (e && clean(e.textContent)) return clean(e.textContent);
        // aria-invalid + aria-describedby (Windows app).
        if (el.getAttribute('aria-invalid') === 'true') {
          const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          const msg = clean(ids.map((i) => document.getElementById(i)?.textContent || '').join(' '));
          if (msg) return msg;
        }
        // Plain-text "Invalid input" within the field's wrapper (walk up to 3 levels).
        const inlineMsg = /^(invalid input|invalid|this field is required|required|please enter a valid .*|enter a valid .*|must be a (whole )?number|enter a (whole )?number|value must .*|please select an option|please make a selection)$/i;
        let wrap: Element | null = el.parentElement;
        for (let hop = 0; wrap && hop < 3; hop++, wrap = wrap.parentElement) {
          for (const n of Array.from(wrap.querySelectorAll('span, p, div'))) {
            if (n.children.length > 0) continue;
            if (n.closest('label, legend')) continue;
            const t = clean(n.textContent);
            if (/[:*]$/.test(t)) continue;
            if (t && t.length < 80 && inlineMsg.test(t)) return t;
          }
        }
        return '';
      };
      const visible = (el: Element) => {
        const s = window.getComputedStyle(el as HTMLElement);
        if (s.display === 'none' || s.visibility === 'hidden') return false;
        const r = (el as HTMLElement).getBoundingClientRect();
        return r.width > 0 || r.height > 0 || (el as HTMLInputElement).type === 'file' || (el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio';
      };

      const out: any[] = [];
      const seenGroups = new Set<Element>();

      // Radio / checkbox groups by fieldset or shared name.
      const radios = Array.from(root.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
      const byGroup = new Map<string, HTMLInputElement[]>();
      for (const r of radios) {
        const fs = r.closest('fieldset');
        const key = fs ? `fs:${tag(fs)}` : `name:${r.name}`;
        if (!byGroup.has(key)) byGroup.set(key, []);
        byGroup.get(key)!.push(r);
      }
      for (const [, inputs] of byGroup) {
        const fs = inputs[0].closest('fieldset');
        if (fs) seenGroups.add(fs);
        const legend = fs?.querySelector('legend, .fb-dash-form-element__label, span.t-bold');
        const label = clean(legend?.textContent) || labelFor(inputs[0]);
        // The text to exclude from option candidates: the group's question (legend, or an aria-label every
        // radio shares). A resume picker has no legend and each card's label is its file name, so the first
        // card's label also serves as the group label; it must stay a valid option.
        const ariaAll = inputs.map((i) => clean(i.getAttribute('aria-label')));
        const sharedAria = ariaAll.every((a) => a && a === ariaAll[0]) ? ariaAll[0] : '';
        const groupQuestion = clean(legend?.textContent) || sharedAria;
        // Option text: label[for], wrapping label, aria-label, the input's own row, then the value.
        // Some LinkedIn-app forms give every radio the group's question as its label text (or reuse
        // ids), which would make all options identical; skip any candidate equal to the group label.
        const optionText = (i: HTMLInputElement): string => {
          const cands: string[] = [];
          const forLabel = i.id ? root.querySelector(`label[for="${(window as any).CSS.escape(i.id)}"]`) : null;
          if (forLabel) cands.push(clean(forLabel.textContent));
          const wrap = i.closest('label');
          if (wrap) cands.push(clean(wrap.textContent));
          cands.push(clean(i.getAttribute('aria-label')));
          // The Windows app puts the option text in a sibling block one or two levels up
          // (<div><div><input><label/></div><div><p>Yes</p></div></div>): walk up while the
          // ancestor holds only this radio, and take the first one with text of its own.
          let anc: HTMLElement | null = i.parentElement;
          for (let hop = 0; anc && hop < 4 && anc !== fs; hop++, anc = anc.parentElement) {
            if (anc.querySelectorAll('input[type="radio"], input[type="checkbox"]').length > 1) break;
            cands.push(clean(anc.textContent));
          }
          cands.push(clean(i.value));
          for (let c of cands) {
            if (!c) continue;
            if (groupQuestion && c.startsWith(groupQuestion)) c = clean(c.slice(groupQuestion.length));
            if (c && c !== groupQuestion && c.toLowerCase() !== 'on') return c;
          }
          return clean(i.value);
        };
        let options = inputs.map(optionText);
        if (new Set(options).size < options.length || options.some((o) => !o)) {
          const byValue = inputs.map((i) => clean(i.value));
          options = new Set(byValue).size === inputs.length && byValue.every(Boolean) ? byValue : options.map((o, k) => o || `Option ${k + 1}`);
        }
        out.push({
          idx: tag(inputs[0]),
          kind: 'radio',
          label,
          options,
          optionIdx: inputs.map((i) => tag(i)),
          value: inputs.find((i) => i.checked) ? options[inputs.findIndex((i) => i.checked)] : '',
          checked: inputs.some((i) => i.checked),
          // Required: native flag, an asterisk in the legend, or an asterisk in the question element that
          // precedes the group (the app renders "Question*" outside the fieldset).
          required:
            inputs.some((i) => i.required || i.getAttribute('aria-required') === 'true') ||
            /\*/.test(legend?.textContent || '') ||
            (fs?.previousElementSibling ? /\*\s*$/.test((fs.previousElementSibling.textContent || '').trim()) : false) ||
            (() => {
              const q = Array.from(root.querySelectorAll('label, p, span, div')).find((e) => e.children.length === 0 && clean(e.textContent) === label && /\*\s*$/.test((e.textContent || '').trim()));
              return !!q;
            })(),
          placeholder: '',
          maxLength: 0,
          errorText: errorFor(inputs[0]),
          prefilled: inputs.some((i) => i.checked),
        });
      }

      const checkboxes = Array.from(root.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
      const cbGroups = new Map<Element | string, HTMLInputElement[]>();
      for (const c of checkboxes) {
        if (/follow-company/.test(c.id)) continue;
        const fs = c.closest('fieldset');
        const key: Element | string = fs || `single:${tag(c)}`;
        if (!cbGroups.has(key)) cbGroups.set(key, []);
        cbGroups.get(key)!.push(c);
      }
      for (const [key, inputs] of cbGroups) {
        if (inputs.length > 1 && typeof key !== 'string') {
          const legend = key.querySelector('legend, .fb-dash-form-element__label, span.t-bold');
          // Option text like the radio groups: label[for], wrapping label, aria-label, the input's own row; never
          // the bare value "on" (2026-11-23: an 11-box question read as "on" x 11 and held Bakuun for hours).
          const cbText = (i: HTMLInputElement): string => {
            const cands: string[] = [];
            const forLabel = i.id ? root.querySelector(`label[for="${(window as any).CSS.escape(i.id)}"]`) : null;
            if (forLabel) cands.push(clean(forLabel.textContent));
            const wrap = i.closest('label');
            if (wrap) cands.push(clean(wrap.textContent));
            cands.push(clean(i.getAttribute('aria-label')));
            let anc: HTMLElement | null = i.parentElement;
            for (let hop = 0; anc && hop < 4 && anc !== key; hop++, anc = anc.parentElement) {
              if (anc.querySelectorAll('input[type="checkbox"], input[type="radio"]').length > 1) break;
              cands.push(clean(anc.textContent));
            }
            cands.push(clean(i.value));
            return cands.find((c) => c && c.toLowerCase() !== 'on') || '';
          };
          const options = inputs.map((i, n) => cbText(i) || `Option ${n + 1}`);
          // The question: legend, the group's aria-label, else the group's text before its first option.
          const groupText = clean((key as HTMLElement).innerText || key.textContent || '');
          const firstOpt = options.find((o) => !/^Option \d+$/.test(o)) || '';
          const lead = firstOpt && groupText.includes(firstOpt) ? clean(groupText.slice(0, groupText.indexOf(firstOpt))) : '';
          const cbLabel = [clean(legend?.textContent), clean(key.getAttribute('aria-label')), lead, labelFor(inputs[0])].find((t) => t && t.toLowerCase() !== 'on') || 'Select all that apply';
          out.push({
            idx: tag(inputs[0]),
            kind: 'select',
            label: cbLabel,
            options,
            optionIdx: inputs.map((i) => tag(i)),
            value: options.filter((_, n) => inputs[n].checked).join(', '),
            checked: inputs.some((i) => i.checked),
            required: inputs.some((i) => i.required),
            placeholder: '',
            errorText: errorFor(inputs[0]),
            prefilled: inputs.some((i) => i.checked),
          });
        } else {
          const c = inputs[0];
          // 2026-12-31 JDE Peet's: "I consent" sat in a <p> beside an empty <label for>, and the error hung off the
          // fieldset's aria-describedby. The box read as unlabelled and optional, stayed unticked, and step 8 failed
          // "This field is required" however the owner answered. Fall back to the box's own row text and that error.
          let cbLabel = labelFor(c);
          if (!cbLabel || cbLabel.toLowerCase() === 'on') {
            let anc: HTMLElement | null = c.parentElement;
            for (let hop = 0; anc && hop < 5; hop++, anc = anc.parentElement) {
              if (anc.querySelectorAll('input, select, textarea').length > 1) break;
              const t = clean(anc.textContent);
              if (t) { cbLabel = t; break; }
              if (anc.tagName === 'FIELDSET') break;
            }
          }
          let cbError = errorFor(c);
          const cbFs = c.closest('fieldset');
          if (!cbError && cbFs) {
            const ids = (cbFs.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
            cbError = clean(ids.map((i) => document.getElementById(i)?.textContent || '').join(' '));
          }
          out.push({
            idx: tag(c),
            kind: 'checkbox',
            // label: labelFor(c),
            label: cbLabel,
            options: [],
            optionIdx: [],
            value: c.checked ? 'Yes' : 'No',
            checked: c.checked,
            // required: c.required,
            required: c.required || /required/i.test(cbError),
            placeholder: '',
            // errorText: errorFor(c),
            errorText: cbError,
            prefilled: c.checked,
          });
        }
      }

      const selects = Array.from(root.querySelectorAll('select')) as HTMLSelectElement[];
      for (const s of selects) {
        if (!visible(s)) continue;
        const options = Array.from(s.options).map((o) => clean(o.text));
        const selected = s.selectedIndex >= 0 ? clean(s.options[s.selectedIndex]?.text) : '';
        const isPlaceholder = /^(select an option|select|choose|please select|--|-)?$/i.test(selected);
        out.push({
          idx: tag(s),
          kind: 'select',
          label: labelFor(s),
          options,
          optionIdx: [],
          value: isPlaceholder ? '' : selected,
          checked: !isPlaceholder,
          required: s.required,
          placeholder: '',
          maxLength: 0,
          errorText: errorFor(s),
          prefilled: !isPlaceholder,
        });
      }

      const inputs = Array.from(root.querySelectorAll('input, textarea')) as (HTMLInputElement | HTMLTextAreaElement)[];
      for (const i of inputs) {
        const type = (i.getAttribute('type') || (i.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase();
        if (['radio', 'checkbox', 'hidden', 'submit', 'button', 'search'].includes(type)) continue;
        if (type === 'file') {
          out.push({ idx: tag(i), kind: 'file', label: labelFor(i), options: [], optionIdx: [], value: '', checked: false, required: false, placeholder: '', maxLength: 0, errorText: errorFor(i), prefilled: false });
          continue;
        }
        if (!visible(i) || i.readOnly || i.disabled) continue;
        const isTypeahead = i.getAttribute('role') === 'combobox' || i.getAttribute('aria-autocomplete') === 'list' || /typeahead|search-basic-typeahead/i.test(i.className) || !!i.closest('.search-basic-typeahead, .jobs-easy-apply-typeahead, .search-typeahead-v2');
        let kind: string = 'text';
        if (isTypeahead) kind = 'typeahead';
        else if (type === 'number' || i.getAttribute('inputmode') === 'numeric' || /numeric/i.test(i.id)) kind = 'number';
        else if (type === 'textarea') kind = 'textarea';
        else if (type === 'date' || /date/i.test(i.id)) kind = 'date';
        out.push({
          idx: tag(i),
          kind,
          label: labelFor(i),
          options: [],
          optionIdx: [],
          value: clean(i.value),
          checked: false,
          required: i.required || /\*/.test(labelFor(i)),
          placeholder: clean(i.getAttribute('placeholder')),
          maxLength: (i as HTMLInputElement).maxLength > 0 ? (i as HTMLInputElement).maxLength : 0,
          errorText: errorFor(i),
          prefilled: !!clean(i.value),
        });
      }
      // Context for every control: nearest preceding heading, enclosing group label, and the other
      // filled values of the same card (so "Month" becomes "Work experience | From | Company: X").
      const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, [role="heading"], legend'));
      const textLines = ((root as HTMLElement).innerText || '').split('\n').map((x) => clean(x)).filter(Boolean);
      const pagesAt = textLines.findIndex((x) => /^\d+\s*\/\s*\d+ pages?$/i.test(x));
      const sectionHint = pagesAt >= 0 && textLines[pagesAt + 1] && textLines[pagesAt + 1].length < 40 ? textLines[pagesAt + 1] : '';
      const controlEls = Array.from(root.querySelectorAll('input, select, textarea'));
      const valueOf = (el: Element): string => {
        const i = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
        if (i.tagName === 'SELECT') {
          const sel = (i as HTMLSelectElement).selectedOptions[0];
          return sel && sel.value && !/^(select|choose|--)/i.test(sel.textContent || '') ? clean(sel.textContent) : '';
        }
        if ((i as HTMLInputElement).type === 'checkbox' || (i as HTMLInputElement).type === 'radio') return (i as HTMLInputElement).checked ? 'Yes' : '';
        if ((i as HTMLInputElement).type === 'file') return '';
        return clean(i.value);
      };
      for (const c of out) {
        if (c.kind === 'select' && c.options.length && c.label.length > 12) {
          // "Month January February ..." -> "Month": drop the option texts from the label.
          let lab = c.label;
          for (const o of [...c.options].sort((a, b) => b.length - a.length)) if (o.length > 1) lab = lab.split(o).join(' ');
          lab = clean(lab);
          // The placeholder option ("Month", "Year") is the best label when nothing else is left.
          c.label = lab || c.options[0] || c.label;
        }
        if (c.kind === 'select' && !c.label && c.options.length) c.label = c.options[0]; // unlabelled dropdown: its placeholder ("Month", "Year") names it
        if (c.kind === 'select' && /^(select|choose|month|year|day|--|-)\b/i.test((c.value || '').trim())) c.prefilled = false;
        const el = root.querySelector(`[data-aa-idx="${c.idx}"]`);
        if (!el) {
          c.context = '';
          continue;
        }
        let heading = sectionHint;
        for (const h of headings) {
          if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
            const t = clean(h.textContent);
            if (t && !/^(apply to|contact info)/i.test(t)) heading = t;
          }
        }
        const group = el.closest('fieldset, [role="group"], [role="radiogroup"]');
        let groupLabel = '';
        if (group && group !== el) {
          const lg = group.querySelector('legend');
          groupLabel = clean(lg?.textContent) || clean(group.getAttribute('aria-label'));
          const lb = group.getAttribute('aria-labelledby');
          if (!groupLabel && lb) groupLabel = clean(lb.split(/\s+/).map((i) => document.getElementById(i)?.textContent || '').join(' '));
        }
        // The card: the smallest ancestor holding at least 3 controls but not most of the dialog.
        let card: Element | null = el.parentElement;
        while (card && card !== root) {
          if (card.querySelectorAll('input, select, textarea').length >= 3) break;
          card = card.parentElement;
        }
        const pairs: string[] = [];
        if (card && card !== root) {
          for (const other of Array.from(card.querySelectorAll('input, select, textarea'))) {
            if (other === el) continue;
            const v = valueOf(other);
            if (!v) continue;
            const lab = labelFor(other).slice(0, 40);
            if (lab) pairs.push(`${lab}: ${v.slice(0, 60)}`);
            if (pairs.length >= 6) break;
          }
        }
        c.context = [heading, groupLabel, pairs.join('; ')].filter(Boolean).join(' | ').slice(0, 400);
      }
      return out as any;
    });
  }

  private async fillStep(
    page: Page,
    dialog: Locator,
    application: Application,
    answers: ScreeningAnswer[],
    opts: { retryErrors?: boolean },
  ): Promise<{ uploaded: boolean }> {
    const controls = await this.discoverControls(dialog);
    let uploaded = false;
    const resumeName = path.basename(application.resumePath);

    // Resume step without a file input (Windows app): the cards are radios whose
    // labels are file names. Handle it before the generic loop would try to
    // "answer" that radio group.
    const isResumeGroup = (c: Control) => c.kind === 'radio' && c.options.length > 0 && c.options.every((o) => /\.(pdf|docx?)\b/i.test(o));
    const resumeGroup = controls.find(isResumeGroup);
    if (resumeGroup && !controls.some((c) => c.kind === 'file')) {
      let ok = false;
      try {
        ok = await this.uploadResume(page, dialog, null, application);
      } catch (err: any) {
        this.logger.warn(`Resume upload step failed: ${String(err.message).split('\n')[0]}`);
      }
      const present = ok || (await this.ourResumeSelected(dialog, resumeName));
      if (present) {
        if (ok) uploaded = true;
        if (!answers.some((a) => a.question === 'Resume uploaded')) {
          answers.push({ question: 'Resume uploaded', answer: resumeName, source: 'profile', confidence: 1 });
        }
      } else if (answers.some((a) => a.question === 'Resume uploaded') && !(await this.selectedResume(dialog, resumeName).then((x) => x && !x.ours))) {
        // The tailored PDF went up on an earlier step of this same wizard; a later step (review) lists the
        // cards again with a shortened name we could not match. Not a low-confidence answer, so no hold.
        this.logger.log(`Resume cards shown again after the upload; keeping ${resumeName}`);
      } else {
        // Guardrail 2026-11-10: another resume is (still) selected; held below as a low-confidence answer.
        const i = answers.findIndex((a) => a.question === 'Resume uploaded');
        if (i >= 0) answers.splice(i, 1);
        const selected = resumeGroup.value || '(unknown)';
        answers.push({ question: 'Resume selected', answer: `${selected} (tailored PDF could not be uploaded)`, source: 'default', confidence: 0.2 });
        this.emit('resume_warning', `Could not upload tailored resume; LinkedIn will send "${selected}"`, application.id);
      }
    }

    let stepCompany = (controls.find((c) => /^(company|company name|employer)$/i.test(c.label.trim()) && c.value) || { value: '' }).value;
    let monthsSeen = 0;
    let yearsSeen = 0;
    const bareExperienceField = (label: string) => /^(description|month|year|from|to|start( date)?|end( date)?|title|your title|job title|company|company name|employer|i currently work here|location|city)$/i.test(label.trim());
    for (const c of controls) {
      const byIdx = (idx: number) => dialog.locator(`[data-aa-idx="${idx}"]`).first();
      try {
        if (isResumeGroup(c)) continue;
        if (/^(company|company name|employer)$/i.test(c.label.trim()) && c.value) stepCompany = c.value;
        if (/^month$/i.test(c.label.trim())) monthsSeen++;
        if (/^year$/i.test(c.label.trim())) yearsSeen++;
        if (/^(month|year)$/i.test(c.label.trim()) && !/\b(from|to|start|end)\b/i.test(c.context || '')) {
          const nth = /^month$/i.test(c.label.trim()) ? monthsSeen : yearsSeen;
          c.context = `${c.context ? c.context + ' | ' : ''}${nth <= 1 ? 'From' : 'To'}`;
        }
        if (!/Company:/.test(c.context || '') && stepCompany && bareExperienceField(c.label)) c.context = `${c.context ? c.context + ' | ' : ''}Work experience | Company: ${stepCompany}`;
        if (c.kind === 'file') {
          if (await this.uploadResume(page, dialog, byIdx(c.idx), application)) {
            uploaded = true;
            const i = answers.findIndex((a) => a.question === 'Resume uploaded');
            const rec: ScreeningAnswer = { question: 'Resume uploaded', answer: resumeName, source: 'profile', confidence: 1 };
            if (i >= 0) answers[i] = rec;
            else answers.push(rec);
          }
          continue;
        }
        if (!c.label) continue;

        // LinkedIn pre-selects a wrong phone country code in the Windows app ("Andorra"), so
        // treat that select as unanswered unless it already shows our code or country.
        const profile = this.settingsService.getProfile();
        const badCountryCode =
          c.kind === 'select' &&
          /country code|dial code/i.test(c.label) &&
          !(c.value.includes(profile.phoneCountryCode.replace(/\s/g, '')) || new RegExp(profile.country, 'i').test(c.value));
        // A field already flagged by LinkedIn is re-answered even on the first pass
        // (e.g. a previous run left "15-30 days" in a numeric box).
        // LinkedIn's "Mark job as a top choice" box is limited to 3/month and forces a required
        // message; never leave it ticked.
        const topChoiceTicked = c.kind === 'checkbox' && /top choice/i.test(c.label) && c.checked;
        // Sanity check on values a previous run may have typed: years fields never exceed 60.
        const absurdYears = /years|experience/i.test(c.label) && !/ctc|salary|compensation|inr|lpa/i.test(c.label) && /^\d+$/.test(c.value) && parseInt(c.value, 10) > 60;
        const emptyOrPlaceholder = c.kind !== 'checkbox' && (!c.value || /^(select|choose|month|year|day|--|-)\b/i.test(c.value.trim()));
        const needsAnswer = opts.retryErrors
          ? !!c.errorText || absurdYears || topChoiceTicked || emptyOrPlaceholder
          : !c.prefilled || !!c.errorText || absurdYears || topChoiceTicked || badCountryCode || (c.kind === 'checkbox' && c.required && !c.checked);
        if (!needsAnswer) {
          // Keep a record of prefilled contact fields for the review screen.
          if (c.value && c.value.toLowerCase() !== 'on' && !isResumeGroup(c) && !answers.some((a) => a.question === c.label)) {
            answers.push({ question: c.label, answer: c.value, source: 'profile', confidence: 1 });
          }
          continue;
        }

        const spec: FieldSpec = {
          label: c.label,
          type: c.kind,
          options: c.options,
          required: c.required,
          placeholder: c.placeholder,
          maxLength: c.maxLength || undefined,
          errorHint: c.errorText || undefined,
          previousValue: c.errorText ? c.value : undefined,
          context: c.context || undefined,
        };
        let resolved = await this.answerService.resolve(spec, { job: application.job, application });
        // Unknown answer (nothing better than a guessed default): ask the user on the board and remember the reply.
        const isTopChoice = /top choice/i.test(c.label);
        // LinkedIn's "Mark job as a top choice" is limited to 3/month and forces a required message: never tick it,
        // whatever an assessment or the answer bank says.
        if (isTopChoice) resolved = { answer: 'No', source: 'profile', confidence: 1 };
        // Never ask about photos/pictures (the owner cannot upload those from the board) and ask each question once per run.
        const isPhoto = /\b(photo|picture|headshot|selfie|image)\b/i.test(c.label);
        const deliberateBlank = !resolved.answer && resolved.note === SKIP_OPTIONAL; // e.g. optional current CTC (owner rule 2026-11-25)
        const unknown = !deliberateBlank && (!resolved.answer || (resolved.source === 'default' && resolved.confidence < 0.5)) && c.kind !== 'checkbox' && !isTopChoice && !isPhoto && !this.abortRequested && !this.askedThisRun.has(c.label);
        if (unknown) {
          this.askedThisRun.add(c.label);
          const timeoutSec = this.settingsService.getRaw().apply.questionTimeoutSec ?? 300;
          const fromUser = await this.askUser(application, { label: c.label, type: c.kind, options: c.options, required: c.required, context: c.context }, resolved.answer, timeoutSec);
          if (fromUser) {
            resolved = { answer: fromUser, source: 'user', confidence: 1 };
            this.answerService.remember(c.label, fromUser, 'user', { options: c.options.length ? c.options : undefined, jobSpecific: false });
          }
        }
        if (!resolved.answer && c.kind !== 'checkbox') {
          this.emit('field_skipped', `No answer for "${c.label}"`, application.id);
          continue;
        }

        await this.applyAnswer(page, dialog, c, resolved.answer, byIdx);
        if (/^(company|company name|employer)$/i.test(c.label.trim())) stepCompany = resolved.answer;
        const existing = answers.findIndex((a) => a.question === c.label);
        const record: ScreeningAnswer = { question: c.label, answer: resolved.answer, source: resolved.source, confidence: resolved.confidence, options: c.options.length ? c.options : undefined };
        if (existing >= 0) answers[existing] = record;
        else answers.push(record);
        this.emit('field_filled', `${c.label} -> ${resolved.answer} (${resolved.source})`, application.id, { field: record });
        await jitter(250, 700);
      } catch (err: any) {
        this.logger.warn(`Field "${c.label}" failed: ${err.message}`);
      }
    }
    return { uploaded };
  }

  private async applyAnswer(page: Page, dialog: Locator, c: Control, answer: string, byIdx: (idx: number) => Locator): Promise<void> {
    switch (c.kind) {
      case 'radio': {
        const n = c.options.findIndex((o) => o === answer);
        if (n < 0) return;
        const input = byIdx(c.optionIdx[n]);
        const id = await input.getAttribute('id');
        const label = id ? dialog.locator(`label[for="${id}"]`).first() : null;
        if (label && (await label.count()) > 0) await clickSafe(label);
        else await input.check({ force: true, timeout: 8000 });
        return;
      }
      case 'select': {
        if (c.optionIdx.length) {
          // Checkbox group rendered as multi-select: tick the chosen one.
          const n = c.options.findIndex((o) => o === answer);
          if (n < 0) return;
          const input = byIdx(c.optionIdx[n]);
          if (!(await input.isChecked().catch(() => false))) {
            const id = await input.getAttribute('id');
            const label = id ? dialog.locator(`label[for="${id}"]`).first() : null;
            if (label && (await label.count()) > 0) await clickSafe(label);
            else await input.check({ force: true, timeout: 8000 });
          }
          return;
        }
        await byIdx(c.idx).selectOption({ label: answer }, { timeout: 8000 });
        return;
      }
      case 'checkbox': {
        const input = byIdx(c.idx);
        const want = /^yes$/i.test(answer);
        const is = await input.isChecked().catch(() => false);
        if (want !== is) {
          const id = await input.getAttribute('id');
          const label = id ? dialog.locator(`label[for="${id}"]`).first() : null;
          if (label && (await label.count()) > 0) await clickSafe(label);
          else await input.setChecked(want, { force: true, timeout: 8000 });
        }
        return;
      }
      case 'typeahead': {
        const input = byIdx(c.idx);
        await clickSafe(input);
        await input.fill('');
        // Type the city only; LinkedIn's suggestions complete the rest.
        const query = answer.split(',')[0].trim();
        await input.type(query, { delay: 60 });
        const option = page.locator('[role="listbox"] [role="option"], .basic-typeahead__triggered-content [role="option"], .search-typeahead-v2__hit').first();
        try {
          await option.waitFor({ state: 'visible', timeout: 4000 });
          await jitter(200, 500);
          await clickSafe(option);
        } catch {
          await input.press('ArrowDown');
          await input.press('Enter');
        }
        return;
      }
      case 'date': {
        const input = byIdx(c.idx);
        await input.fill(answer, { timeout: 8000 });
        await input.press('Enter').catch(() => undefined);
        return;
      }
      default: {
        const input = byIdx(c.idx);
        await clickSafe(input).catch(() => undefined);
        await input.fill(answer, { timeout: 8000 });
        // Some LinkedIn inputs validate on blur.
        await input.press('Tab').catch(() => undefined);
      }
    }
  }

  /**
   * Upload the tailored PDF. linkedin.com exposes an <input type="file">; the
   * Windows app only has an "Upload resume" button that opens the native file
   * picker, which we intercept through Playwright's file chooser event.
   */
  private async uploadResume(page: Page, dialog: Locator, fileInput: Locator | null, application: Application): Promise<boolean> {
    const fileName = path.basename(application.resumePath);
    if (await this.resumeCardExists(dialog, fileName)) {
      await this.selectResumeCard(dialog, fileName);
      return this.ourResumeSelected(dialog, fileName);
    }

    if (fileInput && (await fileInput.count()) > 0) {
      await fileInput.setInputFiles(application.resumePath, { timeout: 5000 });
    } else {
      const uploadBtn = dialog.locator('button, label').filter({ hasText: /upload resume|upload/i }).first();
      if ((await uploadBtn.count()) === 0) {
        this.logger.warn('No file input or Upload button on the resume step');
        return false;
      }
      const chooser = page.waitForEvent('filechooser', { timeout: 8000 });
      await clickSafe(uploadBtn);
      try {
        const fc = await chooser;
        await fc.setFiles(application.resumePath);
      } catch (err: any) {
        this.logger.warn(`File chooser was not intercepted: ${err.message.split('\n')[0]}`);
        return false;
      }
    }

    // Wait for the new card to show up, then make sure it is the selected one.
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !(await this.resumeCardExists(dialog, fileName))) await sleep(500);
    await jitter(600, 1200);
    await this.selectResumeCard(dialog, fileName);
    return this.ourResumeSelected(dialog, fileName);
  }

  /** Guardrail: the card LinkedIn will send must be this job's PDF (checked radio), not merely listed. */
  private async ourResumeSelected(dialog: Locator, fileName: string): Promise<boolean> {
    const sel = await this.selectedResume(dialog, fileName);
    if (sel) {
      if (!sel.ours) this.logger.warn(`Resume guard: LinkedIn has "${sel.label}" selected, not ${fileName}`);
      return sel.ours;
    }
    return this.resumeCardExists(dialog, fileName);
  }

  /**
   * Is our tailored PDF listed among the resume cards? LinkedIn may shorten long names ("..._TheReliableJ….pdf").
   * Guardrail 2026-11-10: every tailored PDF starts with "VIKRAM_SINGH_Resume_" (20 characters), and the old
   * "first 20 characters" test matched ANY earlier resume, so InnovKaro's PDF went to Awesome Motive. A shortened
   * name now has to reach at least 4 characters past "Resume_" (resumeMinPrefix).
   */
  private resumeCardExists(dialog: Locator, fileName: string): Promise<boolean> {
    return dialog
      .evaluate(
        (root: HTMLElement, a: { name: string; minLen: number }) => {
          const t = (root.innerText || '').toLowerCase().replace(/\s+/g, '');
          const stem = a.name.toLowerCase().replace(/\.(pdf|docx?)$/i, '');
          if (t.includes(`${stem}.pdf`) || t.includes(`${stem}.doc`)) return true;
          for (let k = stem.length - 1; k >= a.minLen; k--) {
            const pre = stem.slice(0, k);
            if (t.includes(`${pre}…`) || t.includes(`${pre}...`)) return true;
          }
          return false;
        },
        { name: fileName, minLen: resumeMinPrefix(fileName) },
      )
      .catch(() => false);
  }

  /** The resume card LinkedIn will send (the checked radio), and whether it is ours. */
  private async selectedResume(dialog: Locator, fileName: string): Promise<{ label: string; ours: boolean } | null> {
    return dialog
      .evaluate(
        (root: HTMLElement, a: { name: string; minLen: number }) => {
          const checked = (Array.from(root.querySelectorAll('input[type="radio"]')) as HTMLInputElement[]).find((r) => r.checked && /\.(pdf|docx?)/i.test(((r.id && root.querySelector(`label[for="${(window as any).CSS.escape(r.id)}"]`)?.textContent) || '')));
          if (!checked) return null;
          const label = (root.querySelector(`label[for="${(window as any).CSS.escape(checked.id)}"]`)?.textContent || '').replace(/\s+/g, ' ').trim();
          const t = label.toLowerCase().replace(/\s+/g, '');
          const stem = a.name.toLowerCase().replace(/\.(pdf|docx?)$/i, '');
          let ours = t.includes(`${stem}.pdf`) || t.includes(`${stem}.doc`);
          for (let k = stem.length - 1; !ours && k >= a.minLen; k--) {
            const pre = stem.slice(0, k);
            if (t.includes(`${pre}…`) || t.includes(`${pre}...`)) ours = true;
          }
          return { label: label.slice(0, 120), ours };
        },
        { name: fileName, minLen: resumeMinPrefix(fileName) },
      )
      .catch(() => null);
  }

  /** LinkedIn lists previously uploaded resumes as radio cards; make sure ours is selected. */
  private async selectResumeCard(dialog: Locator, fileName: string): Promise<void> {
    // Radio-based picker (Windows app and current linkedin.com).
    const radioId = await dialog
      .evaluate((root: HTMLElement, a: { name: string; minLen: number }) => {
        for (const r of Array.from(root.querySelectorAll('input[type="radio"]')) as HTMLInputElement[]) {
          const label = r.id ? root.querySelector(`label[for="${(window as any).CSS.escape(r.id)}"]`) : null;
          // Only our own file: full name, or a shortened name reaching past the shared "VIKRAM_SINGH_Resume_" prefix.
          const t = (label?.textContent || '').toLowerCase().replace(/\s+/g, '');
          const stem = a.name.toLowerCase().replace(/\.(pdf|docx?)$/i, '');
          let ours = t.includes(`${stem}.pdf`) || t.includes(`${stem}.doc`);
          for (let k = stem.length - 1; !ours && k >= a.minLen; k--) {
            const pre = stem.slice(0, k);
            if (t.includes(`${pre}…`) || t.includes(`${pre}...`)) ours = true;
          }
          if (ours) return r.checked ? '' : r.id;
        }
        return null;
      }, { name: fileName, minLen: resumeMinPrefix(fileName) })
      .catch(() => null);
    if (radioId === '') return; // already selected
    if (radioId) {
      await clickSafe(dialog.locator(`label[for="${radioId}"]`).first());
      return;
    }
    // Older card markup.
    // Older card markup: the full distinctive part of the name has to be on the card (all names share a prefix).
    const card = dialog
      .locator('.jobs-document-upload-redesign-card__container, .jobs-resume-picker__resume, [class*="document-upload"] [class*="card"]')
      .filter({ hasText: fileName.slice(0, Math.max(40, resumeMinPrefix(fileName))) })
      .first();
    if ((await card.count()) === 0) return;
    const selected = await card.evaluate((el: HTMLElement) => /selected|--active/i.test(el.className) || el.getAttribute('aria-selected') === 'true');
    if (!selected) {
      const btn = card.locator('button, [role="radio"], label').first();
      if ((await btn.count()) > 0) await clickSafe(btn).catch(() => undefined);
      else await clickSafe(card).catch(() => undefined);
    }
  }
}
