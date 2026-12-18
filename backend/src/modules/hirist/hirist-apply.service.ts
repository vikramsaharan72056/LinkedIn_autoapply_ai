import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { APP_ROLE } from '../../common/role';
import { Locator, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import { Application, ApplicationStatus, ScreeningAnswer } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { AnswerService, FieldType } from '../answers/answer.service';
import { SKIP_OPTIONAL } from '../answers/answer-guard';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import type { ApplyResult } from '../easy-apply/easy-apply.service';
import { HiristBrowserService } from './hirist-browser.service';
import { HiristJobsService } from './hirist-jobs.service';
import { ScreeningComposer } from './hirist-screening';
import { ageDays, postedAtFrom } from './hirist-insights';

interface HiristControl {
  kind: FieldType;
  label: string;
  mark: string;
  marks?: string[];
  options?: string[];
  value: string;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  mui?: boolean;
}

export interface HiristApplyState {
  running: boolean;
  applicationId?: string;
  stage?: string;
  awaitingConfirmation?: boolean;
  screenshotUrl?: string;
  startedAt?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DIALOG = '[role="dialog"], .MuiDialog-paper, .MuiModal-root [role="presentation"] form, .MuiDrawer-paper';
/** The recruiter screening page: one container per question (observed: div.screening-question-container > div.short-answer-question-container > textarea). */
const SCREENING_ROOT = '.jobseeker-screening-container, .screening-questions-container, [class*="screening-questions"]';
/** A question that asks the applicant to fill an outside form first; returns its link. */
export function externalFormUrl(text: string): string | null {
  const url = (text || '').match(/https?:\/\/\S+|\bforms\.gle\/\S+|docs\.google\.com\/forms\/\S+/i);
  if (!url) return null;
  return /\bform\b|fill|register|complete|submit/i.test(text) ? url[0].replace(/[).,]+$/, '') : null;
}

const SCREENING_QUESTION = '.screening-question-container, [class*="screening-question-container"], [class*="-question-container"]';

/**
 * Applies on hirist.tech: open the job in the AutoApply Chrome, press Apply, answer whatever
 * questionnaire the recruiter attached (answers from the assessment, the answer bank and the
 * profile, like LinkedIn), attach the tailored resume when asked, submit, and verify the page
 * reports "Applied". Same guard rails as the LinkedIn engine: the owner's resume verification is
 * checked by the caller, low-confidence answers hold the form for the owner's confirmation.
 */
@Injectable()
export class HiristApplyService implements OnModuleInit {
  private readonly logger = new Logger(HiristApplyService.name);
  private state: HiristApplyState = { running: false };
  private pendingConfirm: { applicationId: string; resolve: (a: 'submit' | 'cancel') => void } | null = null;
  private abortRequested = false;

  /**
   * As its own worker process, a restart of this process kills an in-flight Hirist application and leaves its row
   * stuck in 'applying' / 'awaiting_confirmation'. Put Hirist rows back to 'assessed' (in one process the LinkedIn
   * engine does this for every platform).
   */
  async onModuleInit(): Promise<void> {
    if (APP_ROLE !== 'hirist') return;
    try {
      const stuck = await this.appRepo.find({ where: { status: In([ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION]) }, relations: ['job'] });
      for (const app of stuck) {
        if (app.job?.platform !== 'hirist') continue;
        app.status = ApplicationStatus.ASSESSED;
        app.notes = `Previous attempt interrupted by a Hirist worker restart at ${new Date().toLocaleString()}; will be retried.`;
        await this.appRepo.save(app);
        this.logger.warn(`Reset interrupted Hirist application for ${app.job?.company ?? app.id} back to 'assessed'`);
        this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company });
      }
    } catch (err: any) {
      // The core (which syncs the schema) may still be starting: a column it is about to add is not there yet.
      // Nothing to reset is the common case anyway; the next apply call reads fresh rows.
      this.logger.warn(`Could not check for interrupted Hirist applications at start-up: ${String(err.message).slice(0, 160)}`);
    }
  }

  constructor(
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    private readonly browser: HiristBrowserService,
    private readonly jobs: HiristJobsService,
    private readonly answerService: AnswerService,
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  getState(): HiristApplyState {
    return this.state;
  }

  abort(reason = 'Stopped by user'): boolean {
    if (!this.state.running) return false;
    this.abortRequested = true;
    this.emit('stopping', `${reason}. Closing the Hirist form...`, this.state.applicationId);
    if (this.pendingConfirm) this.pendingConfirm.resolve('cancel');
    return true;
  }

  confirm(applicationId: string, action: 'submit' | 'cancel'): { ok: boolean; error?: string } {
    if (!this.pendingConfirm || this.pendingConfirm.applicationId !== applicationId) return { ok: false, error: 'No Hirist application is waiting for confirmation' };
    this.pendingConfirm.resolve(action);
    this.pendingConfirm = null;
    return { ok: true };
  }

  private emit(stage: string, status: string, applicationId?: string, extra: Record<string, any> = {}) {
    this.logger.log(`[${stage}] ${status}`);
    this.state.stage = stage;
    this.eventsGateway.server?.emit('hunt:status', { stage: `hirist_${stage}`, status, timestamp: new Date().toLocaleTimeString(), applicationId, ...extra });
    this.eventsGateway.server?.emit('apply:progress', { stage, status, applicationId, platform: 'hirist', ...extra });
  }

  /** Called by EasyApplyService.apply() for jobs on Hirist; the caller already checked status, resume and verification. */
  async apply(applicationId: string, opts: { autoSubmit?: boolean; allowLowConfidence?: boolean } = {}): Promise<ApplyResult> {
    if (this.state.running) throw new Error(`Another Hirist application (${this.state.applicationId}) is in progress`);
    const application = await this.appRepo.findOne({ where: { id: applicationId }, relations: ['job'] });
    if (!application) throw new NotFoundException(`Application ${applicationId} not found`);
    const job = application.job;
    const settings = this.settingsService.getRaw();
    // Lock first: acquire() throws when a scan holds the browser, and before 2026-12-09 that throw came after
    // state.running was set, outside the try/finally, so every later apply was refused as "in progress" (TAAS, 8 Dec).
    this.browser.acquire('hirist-apply');
    this.abortRequested = false;
    this.state = { running: true, applicationId, startedAt: new Date().toISOString() };
    try {
      application.status = ApplicationStatus.APPLYING;
      application.notes = null as any;
      await this.appRepo.save(application);
      this.eventsGateway.emitApplyStatus({ applicationId, jobId: job.id, status: application.status, company: job.company, platform: 'hirist' });
    } catch (err) {
      this.browser.release('hirist-apply');
      this.state = { running: false, applicationId };
      throw err;
    }
    let steps = 0;
    const answers: ScreeningAnswer[] = [...(application.screeningQA || [])];
    try {
      this.emit('started', `Opening ${job.title} @ ${job.company} on Hirist`, applicationId);
      const page = await this.jobs.openJob(job);
      await sleep(2500);
      if (!(await this.browser.isLoggedIn(page))) return await this.fail(application, 'Not logged in to Hirist in the AutoApply Chrome; log in there and retry.');
      const info = await this.jobs.readJob(page);
      if (info.closed) {
        job.isClosed = true;
        await this.jobRepo.save(job);
        return await this.fail(application, 'Posting is closed or expired on Hirist.', ApplicationStatus.SKIPPED);
      }
      if (info.applied) {
        job.alreadyApplied = true;
        await this.jobRepo.save(job);
        return await this.fail(application, 'Hirist shows this job as already applied.', ApplicationStatus.SKIPPED);
      }
      // 2026-11-17 rules (hirist-judge.json): a posting that went stale while queued, or one a third-party tool
      // posted, is skipped here too (two days of grace over the judge's limit for the queue).
      {
        let rules: { maxPostedDays?: number; skipThirdParty?: boolean } = {};
        try {
          rules = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'data', 'hirist-judge.json'), 'utf8'));
        } catch {
          rules = {};
        }
        const maxDays = rules.maxPostedDays ?? 5;
        const posted = postedAtFrom(info.postedText) || job.postedAt || null;
        const age = ageDays(posted);
        if (maxDays > 0 && age !== null && age > maxDays + 2) return await this.fail(application, `Posting is ${age} days old on Hirist (limit ${maxDays}); recruiters rarely open late applications.`, ApplicationStatus.SKIPPED);
        if ((rules.skipThirdParty ?? true) && info.thirdParty) return await this.fail(application, 'Posted through a third-party tool; no recruiter reads applications on Hirist.', ApplicationStatus.SKIPPED);
      }
      if (!info.canApply) return await this.fail(application, `No Apply button on the Hirist job page. Buttons: ${(await this.visibleButtons(page)).slice(0, 10).join(' | ')}`);

      // Press Apply: either the application goes straight through, or a questionnaire dialog opens.
      const applyBtn = page.locator('button:visible').filter({ hasText: /^\s*apply( now)?\s*$/i });
      const n = await applyBtn.count();
      const primary = n > 1 ? applyBtn.filter({ has: page.locator('xpath=self::*[contains(@class,"contained")]') }).first() : applyBtn.first();
      const target = (await primary.count()) ? primary : applyBtn.last();
      await target.click({ timeout: 8000 }).catch(async (err) => {
        await sleep(1500);
        if (!/\/job\/\d+\/screening/i.test(page.url())) throw err; // the click did land: Hirist moved to the screening page
      });
      steps++;
      this.emit('apply_clicked', 'Pressed Apply', applicationId);

      const outcome = await this.waitAfterApply(page, 12000);
      if (outcome === 'applied') return await this.succeed(application, answers, steps, true);
      if (outcome === 'screening') return await this.fillScreening(page, application, job, answers, opts, steps, settings);
      if (outcome === 'login') return await this.fail(application, 'Hirist asked to log in; log in to Hirist in the AutoApply Chrome and retry.');
      if (outcome === 'nothing') {
        const again = await this.jobs.readJob(page);
        if (again.applied) return await this.succeed(application, answers, steps, true);
        return await this.fail(application, `Pressed Apply but Hirist showed neither a form nor "Applied". Buttons: ${(await this.visibleButtons(page)).slice(0, 10).join(' | ')}`);
      }

      // Questionnaire: fill step by step (most have one step).
      const dialog = page.locator(DIALOG).last();
      let lastSignature = '';
      let repeats = 0;
      for (let step = 1; step <= 8; step++) {
        if (this.abortRequested) {
          await this.closeDialog(page);
          return await this.stopped(application);
        }
        steps++;
        const controls = await this.discover(dialog);
        const heading = (await dialog.locator('h1, h2, h3, .MuiDialogTitle-root').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        this.emit('form', `Step ${step}: ${heading || 'questions'} (${controls.length} field${controls.length === 1 ? '' : 's'})`, applicationId);
        const lowConfidence: ScreeningAnswer[] = [];
        for (const c of controls) {
          if (this.abortRequested) break;
          if (c.kind === 'file') {
            if (application.resumePath && fs.existsSync(application.resumePath)) {
              await dialog.locator(`[data-hc="${c.mark}"]`).setInputFiles(application.resumePath).catch(() => undefined);
              this.emit('resume', `Attached ${path.basename(application.resumePath)}`, applicationId);
            }
            continue;
          }
          if (c.mui && c.kind === 'select') c.options = await this.muiOptions(page, dialog, c.mark);
          const resolved = await this.answerService.resolve({ label: c.label, type: c.kind, options: c.options, required: c.required, placeholder: c.placeholder, maxLength: c.maxLength, context: 'Hirist application form' }, { job, application });
          if (!resolved.answer && c.kind !== 'checkbox') {
            this.emit('field_skipped', `No answer for "${c.label}"`, applicationId);
            if (c.required) lowConfidence.push({ question: c.label, answer: '', source: 'default', confidence: 0, options: c.options });
            continue;
          }
          const ok = await this.fill(page, dialog, c, resolved.answer);
          const record: ScreeningAnswer = { question: c.label, answer: resolved.answer, source: resolved.source, confidence: resolved.confidence, options: c.options };
          const i = answers.findIndex((a) => a.question === c.label);
          if (i >= 0) answers[i] = record;
          else answers.push(record);
          if (!ok || resolved.confidence < 0.5 || resolved.source === 'default') lowConfidence.push(record);
          this.emit('field_filled', `${c.label} -> ${resolved.answer} (${resolved.source})`, applicationId, { field: record });
        }
        application.screeningQA = answers;
        await this.appRepo.save(application);

        const action = await this.primaryAction(dialog);
        if (!action) return await this.fail(application, `No Submit / Next button on the Hirist form. Buttons: ${(await this.visibleButtons(page)).slice(0, 10).join(' | ')}`);
        const final = /submit|apply|send|done|finish/i.test(action.text);
        if (final) {
          const gate = !opts.autoSubmit || (lowConfidence.length > 0 && !opts.allowLowConfidence);
          if (gate) {
            const shot = await this.screenshot(page, applicationId, application);
            const screenshotUrl = shot ? `/screenshots/${encodeURIComponent(path.basename(shot))}` : '';
            this.state.screenshotUrl = screenshotUrl;
            application.status = ApplicationStatus.AWAITING_CONFIRMATION;
            await this.appRepo.save(application);
            this.state.awaitingConfirmation = true;
            this.emit('awaiting_confirmation', lowConfidence.length ? `Form is complete; ${lowConfidence.length} answer(s) need your confirmation.` : 'Form is complete. Confirm submission on the board.', applicationId, { screenshotUrl });
            this.eventsGateway.server?.emit('apply:confirm_required', {
              applicationId,
              jobId: job.id,
              company: job.company,
              title: job.title,
              screenshotUrl,
              answers,
              resumePdf: application.resumePath ? `/generated/resumes/${encodeURIComponent(path.basename(application.resumePath))}` : '',
              platform: 'hirist',
            });
            const decision = await this.waitForConfirmation(applicationId, settings.apply.confirmationTimeoutSec);
            this.state.awaitingConfirmation = false;
            if (decision !== 'submit') {
              await this.closeDialog(page);
              if (this.abortRequested) return await this.stopped(application);
              if (decision === 'timeout') {
                application.status = ApplicationStatus.ASSESSED;
                application.notes = 'Confirmation timed out; the Hirist form was closed without submitting. Ready to apply again.';
                await this.appRepo.save(application);
                this.eventsGateway.emitApplyStatus({ applicationId, jobId: job.id, status: application.status, company: job.company });
                return this.result(application, false, steps, 'Confirmation timed out');
              }
              return await this.fail(application, 'Cancelled by user at the confirmation step.', ApplicationStatus.SKIPPED);
            }
          }
          this.emit('submitting', `Pressing ${action.text}`, applicationId);
          await action.loc.click({ timeout: 8000 });
          const done = await this.waitSubmitted(page, dialog, 20000);
          if (done) return await this.succeed(application, answers, steps, true);
          const errs = await this.collectErrors(dialog);
          if (errs.length && step < 8) {
            this.emit('fixing_errors', `Validation: ${errs.join(' | ')}`, applicationId);
            continue; // the loop re-reads the form with the errors as hints on the next pass
          }
          const shot = await this.screenshot(page, applicationId, application);
          return await this.fail(application, `Pressed ${action.text} but Hirist did not confirm the application${errs.length ? ` (${errs.join(' | ')})` : ''}.${shot ? ' See the screenshot.' : ''}`);
        }
        // Intermediate step
        this.emit('next', `Pressing ${action.text}`, applicationId);
        await action.loc.click({ timeout: 8000 });
        await sleep(1500);
        const signature = (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400);
        if (signature === lastSignature && ++repeats >= 2) return await this.fail(application, 'The Hirist form did not move on after pressing Next twice.');
        lastSignature = signature;
      }
      return await this.fail(application, 'The Hirist form has more steps than expected (8).');
    } catch (err: any) {
      this.logger.error(`Hirist apply crashed: ${err.message}`);
      return await this.fail(application, `Hirist apply failed: ${String(err.message).split('\n')[0].slice(0, 200)}`);
    } finally {
      this.pendingConfirm = null;
      this.browser.release('hirist-apply');
      this.state = { running: false, applicationId, stage: this.state.stage, screenshotUrl: this.state.screenshotUrl };
    }
  }

  // ------------------------------------------------------------------ outcome helpers (mirror the LinkedIn engine)

  // ------------------------------------------------------------------ recruiter screening page

  private composerCache: { mtime: number; composer: ScreeningComposer } | null = null;

  /** The answer composer, built from the master resume text (re-read when the file changes). */
  private composer(): ScreeningComposer | null {
    const configured = this.settingsService.getRaw().assessment?.masterResumePath || '../resumes/Master_Resume.txt';
    const candidates = [configured, path.resolve(process.cwd(), configured), path.resolve(process.cwd(), '..', configured.replace(/^(\.\.[\\/])+/, '')), path.resolve(process.cwd(), '..', 'resumes', 'Master_Resume.txt')];
    const file = candidates.find((p) => { try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch { return false; } });
    if (!file) return null;
    const mtime = fs.statSync(file).mtimeMs;
    if (!this.composerCache || this.composerCache.mtime !== mtime) this.composerCache = { mtime, composer: new ScreeningComposer(fs.readFileSync(file, 'utf8')) };
    return this.composerCache.composer;
  }

  /** The questions on the current screening page, each container marked data-hq for scoping. */
  private async screeningQuestions(page: Page): Promise<{ mark: string; text: string; required: boolean }[]> {
    return page
      .evaluate((sel: string) => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const out: { mark: string; text: string; required: boolean }[] = [];
        let n = 0;
        for (const c of Array.from(document.querySelectorAll(sel))) {
          if (!vis(c) || !c.querySelector('input, textarea, select, [role="combobox"], [role="radio"], [role="radiogroup"]')) continue;
          if (c.querySelector(sel) && c.querySelector(sel) !== c) continue; // keep the outermost per question
          const mark = `q${++n}`;
          c.setAttribute('data-hq', mark);
          const clone = c.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('textarea, input, select, [role="listbox"], [role="combobox"], [class*="remaining-character"]').forEach((e) => e.remove());
          let text = (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').replace(/\d+\s*characters?\s*left/gi, '').replace(/\(?\s*max(imum)?\s*\d+\s*(chars|characters)\s*\)?/gi, '').trim();
          const required = /(^|\s)\*/.test(text) || !!c.querySelector('[class*="mandatory" i], [class*="required" i], .MuiFormLabel-asterisk') || /mandatory|required/i.test(c.className || '');
          text = text.replace(/\*/g, '').replace(/^\s*\d+[.)]\s*/, '').replace(/\s*\d+\s*\/\s*\d+\s*$/, '').trim();
          out.push({ mark, text, required });
        }
        return out;
      }, SCREENING_QUESTION)
      .catch(() => []);
  }

  /** The page-level Next / Submit button (the screening page has no dialog); Submit-like wins over Next. */
  private async pageAction(page: Page): Promise<{ loc: Locator; text: string } | null> {
    const all = page.locator('button:visible, [role="button"]:visible');
    const n = await all.count().catch(() => 0);
    let next: { loc: Locator; text: string } | null = null;
    for (let i = 0; i < n && i < 60; i++) {
      const loc = all.nth(i);
      const text = ((await loc.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      if (/^(submit( application)?|apply( now)?|send|done|finish)$/i.test(text) && !(await loc.isDisabled().catch(() => false))) return { loc, text };
      if (!next && /^(next|continue|proceed|save (and|&) (next|continue))$/i.test(text) && !(await loc.isDisabled().catch(() => false))) next = { loc, text };
    }
    return next;
  }

  /**
   * Fill Hirist's recruiter screening page(s): every question is answered from the resolver (profile, answer bank,
   * assessment) and, for prose questions, the composer grounded in the master resume; nothing calls a model. Then
   * Next until a Submit appears, the usual confirmation gate, Submit, and the Applied check.
   */
  private async fillScreening(page: Page, application: Application, job: Job, answers: ScreeningAnswer[], opts: { autoSubmit?: boolean; allowLowConfidence?: boolean }, steps: number, settings: ReturnType<SettingsService['getRaw']>): Promise<ApplyResult> {
    const applicationId = application.id;
    const composer = this.composer();
    if (!composer) this.logger.warn('Master resume text not found; screening answers come from the resolver only');
    const root = page.locator(SCREENING_ROOT).first();
    let lastSignature = '';
    let repeats = 0;
    for (let pageNo = 1; pageNo <= 6; pageNo++) {
      if (this.abortRequested) return await this.stopped(application);
      steps++;
      await root.waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined);
      const questions = await this.screeningQuestions(page);
      this.emit('form', `Recruiter questions, page ${pageNo}: ${questions.length} question${questions.length === 1 ? '' : 's'}`, applicationId);
      const lowConfidence: ScreeningAnswer[] = [];
      const external = questions.find((q) => externalFormUrl(q.text));
      if (external) {
        // NxtWave 2026-12-07 asked "please fill this form (Mandatory) - forms.gle/..." and the default picked
        // "Yes - Filled the form". Only the owner can fill an outside form, so the bot stops here.
        await page.goto(job.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
        return await this.fail(application, `The recruiter asks for an outside form first (${externalFormUrl(external.text)}). Fill it yourself, then apply on Hirist by hand.`, ApplicationStatus.SKIPPED);
      }
      for (const q of questions) {
        const scope = page.locator(`[data-hq="${q.mark}"]`);
        const controls = await this.discover(scope);
        for (const c of controls) {
          let label = q.text || c.label;
          // Choice questions render their options inside the question block: strip them from the label.
          for (const o of [...(c.options || [])].sort((a, b) => b.length - a.length)) if (o && o.length < 60) label = label.split(o).join(' ');
          c.label = label.replace(/\s+/g, ' ').trim();
          c.required = q.required || c.required;
          if (c.kind === 'file') {
            if (application.resumePath && fs.existsSync(application.resumePath)) {
              await scope.locator(`[data-hc="${c.mark}"]`).setInputFiles(application.resumePath).catch(() => undefined);
              this.emit('resume', `Attached ${path.basename(application.resumePath)}`, applicationId);
            }
            continue;
          }
          if (c.mui && c.kind === 'select') c.options = await this.muiOptions(page, scope, c.mark);
          const maxLength = c.maxLength && c.maxLength > 20 ? c.maxLength : 500;
          let resolved = await this.answerService.resolve({ label: c.label, type: c.kind, options: c.options, required: c.required, placeholder: c.placeholder, maxLength, context: 'Hirist recruiter screening question' }, { job, application });
          const deliberateBlank = !resolved.answer && resolved.note === SKIP_OPTIONAL; // optional current CTC stays blank (owner rule 2026-11-25)
          if (deliberateBlank) {
            this.emit('field_skipped', `Left blank on purpose: "${c.label}"`, applicationId);
            continue;
          }
          if (composer && resolved.source !== 'user' && (c.kind === 'radio' || c.kind === 'select') && c.options?.length) {
            const picked = composer.pickOption(c.label, c.options);
            if (picked) resolved = { answer: picked.answer, source: 'profile', confidence: picked.confidence, note: picked.note };
          }
          if (composer && resolved.source !== 'user' && (c.kind === 'textarea' || c.kind === 'text')) {
            const composed = composer.compose(c.label, maxLength);
            // Master facts (CTC with its unit, notice, location) outrank remembered answers for text fields.
            if (composed && composed.confidence >= 0.9 && /master facts/.test(composed.note)) resolved = { answer: composed.answer, source: 'profile', confidence: composed.confidence, note: composed.note };
            // Prose questions and anything the resolver only defaulted take the composed, resume-grounded answer.
            const weakFallback = !!composed && composed.confidence < 0.5 && resolved.confidence >= 0.5 && !!resolved.answer;
            if (composed && !weakFallback && (resolved.source === 'default' || composer.isProse(c.label) || composed.confidence >= resolved.confidence)) {
              resolved = { answer: composed.answer, source: 'profile', confidence: composed.confidence, note: composed.note };
            }
          }
          const ok = resolved.answer ? await this.fill(page, scope, c, resolved.answer) : false;
          const record: ScreeningAnswer = { question: c.label, answer: resolved.answer, source: resolved.source, confidence: resolved.confidence, options: c.options };
          const i = answers.findIndex((a) => a.question === c.label);
          if (i >= 0) answers[i] = record;
          else answers.push(record);
          if (!ok || resolved.confidence < 0.5 || resolved.source === 'default') lowConfidence.push(record);
          this.emit('field_filled', `${c.label.slice(0, 90)} -> ${String(resolved.answer).slice(0, 120)} (${resolved.source}${resolved.note ? `, ${resolved.note}` : ''})`, applicationId, { field: record });
        }
      }
      application.screeningQA = answers;
      await this.appRepo.save(application);

      const action = await this.pageAction(page);
      if (!action) {
        const missing = await this.unansweredMandatory(page);
        const buttons = (await this.visibleButtons(page)).slice(0, 10).join(' | ');
        if (missing.length) return await this.fail(application, `Hirist kept Submit disabled; mandatory questions still empty: ${missing.join(' | ')}. Buttons: ${buttons}`);
        return await this.fail(application, `No Next / Submit button on the Hirist screening page. Buttons: ${buttons}`);
      }
      const final = /submit|apply|send|done|finish/i.test(action.text);
      if (final) {
        const gate = !opts.autoSubmit || (lowConfidence.length > 0 && !opts.allowLowConfidence);
        if (gate) {
          const shot = await this.screenshot(page, applicationId, application);
          const screenshotUrl = shot ? `/screenshots/${encodeURIComponent(path.basename(shot))}` : '';
          this.state.screenshotUrl = screenshotUrl;
          application.status = ApplicationStatus.AWAITING_CONFIRMATION;
          await this.appRepo.save(application);
          this.state.awaitingConfirmation = true;
          this.emit('awaiting_confirmation', lowConfidence.length ? `Recruiter questions answered; ${lowConfidence.length} answer(s) need your confirmation.` : 'Recruiter questions answered. Confirm submission on the board.', applicationId, { screenshotUrl });
          this.eventsGateway.server?.emit('apply:confirm_required', {
            applicationId,
            jobId: job.id,
            company: job.company,
            title: job.title,
            screenshotUrl,
            answers,
            resumePdf: application.resumePath ? `/generated/resumes/${encodeURIComponent(path.basename(application.resumePath))}` : '',
            platform: 'hirist',
          });
          const decision = await this.waitForConfirmation(applicationId, settings.apply.confirmationTimeoutSec);
          this.state.awaitingConfirmation = false;
          if (decision !== 'submit') {
            await page.goto(job.url, { waitUntil: 'domcontentloaded' }).catch(() => undefined); // leave the screening page without submitting
            if (this.abortRequested) return await this.stopped(application);
            if (decision === 'timeout') {
              application.status = ApplicationStatus.ASSESSED;
              application.notes = 'Confirmation timed out; the Hirist screening page was left without submitting. Ready to apply again.';
              await this.appRepo.save(application);
              this.eventsGateway.emitApplyStatus({ applicationId, jobId: job.id, status: application.status, company: job.company });
              return this.result(application, false, steps, 'Confirmation timed out');
            }
            return await this.fail(application, 'Cancelled by user at the confirmation step.', ApplicationStatus.SKIPPED);
          }
        }
        this.emit('submitting', `Pressing ${action.text}`, applicationId);
        await action.loc.click({ timeout: 8000 });
        const done = (await this.waitSubmitted(page, root, 45000)) || (await this.pageSaysApplied(page));
        if (done) return await this.succeed(application, answers, steps, true);
        const errs = await this.collectErrors(root);
        if (errs.length && pageNo < 6) {
          this.emit('fixing_errors', `Validation: ${errs.join(' | ')}`, applicationId);
          continue;
        }
        const shot = await this.screenshot(page, applicationId, application);
        if (await this.pageSaysApplied(page)) return await this.succeed(application, answers, steps, true);
        return await this.fail(application, `Pressed ${action.text} on the screening page but Hirist did not confirm the application${errs.length ? ` (${errs.join(' | ')})` : ''}.${shot ? ' See the screenshot.' : ''}`);
      }
      // Intermediate page: Next, then wait for the next set of questions, a Submit, or the Applied state.
      this.emit('next', `Pressing ${action.text}`, applicationId);
      await action.loc.click({ timeout: 8000 });
      await sleep(2000);
      const appliedNow = await this.waitAfterApply(page, 4000);
      if (appliedNow === 'applied') return await this.succeed(application, answers, steps, true);
      const errsNow = await this.collectErrors(root);
      if (errsNow.length) this.emit('fixing_errors', `Validation: ${errsNow.join(' | ')}`, applicationId);
      const signature = ((await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 600)).catch(() => '')) as string) + page.url();
      if (signature === lastSignature && ++repeats >= 2) {
        const shot = await this.screenshot(page, applicationId, application);
        return await this.fail(application, `The Hirist screening page did not move on after pressing ${action.text} twice${errsNow.length ? ` (${errsNow.join(' | ')})` : ''}.${shot ? ' See the screenshot.' : ''}`);
      }
      lastSignature = signature;
    }
    return await this.fail(application, 'The Hirist screening has more pages than expected (6).');
  }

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
    for (const a of answers) if (a.source && a.source !== 'default') this.answerService.remember(a.question, a.answer, a.source, { options: a.options });
    this.emit('completed', `Application submitted to ${app.job?.company} on Hirist.`, app.id);
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status: app.status, company: app.job?.company, jobApplied: true, platform: 'hirist' });
    this.eventsGateway.emitApplicationUpdate({ applicationId: app.id, status: app.status });
    // Owner rule 2026-11-09: take the recent, little-applied "Similar Jobs" from the success page (the tab is still ours).
    try {
      const page = await this.browser.findPage();
      if (page) {
        for (let i = 0; i < 10 && !/\/job\/applied/.test(page.url()); i++) await new Promise((r) => setTimeout(r, 1000));
        if (/\/job\/applied/.test(page.url())) {
          await new Promise((r) => setTimeout(r, 2500));
          const rel = await this.jobs.importRelated(page);
          if (rel.kept.length) this.emit('related', `Similar jobs: ${rel.listed} listed, kept ${rel.kept.length} recent with few applicants (${rel.kept.map((k) => `${k.title.slice(0, 40)}: ${k.applicants}`).join('; ')})`, app.id);
        }
      }
    } catch (err: any) {
      this.emit('related', `Similar jobs not read: ${String(err.message).slice(0, 120)}`, app.id);
    }
    return this.result(app, true, steps);
  }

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
    this.eventsGateway.emitApplyStatus({ applicationId: app.id, jobId: app.job?.id, status, error: reason, company: app.job?.company, jobClosed: !!app.job?.isClosed, jobApplied: !!app.job?.alreadyApplied, platform: 'hirist' });
    this.eventsGateway.emitApplicationUpdate({ applicationId: app.id, status });
    return this.result(app, false, 0, reason);
  }

  private waitForConfirmation(applicationId: string, timeoutSec: number): Promise<'submit' | 'cancel' | 'timeout'> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingConfirm?.applicationId === applicationId) {
          this.pendingConfirm = null;
          resolve('timeout');
        }
      }, (timeoutSec || 900) * 1000);
      this.pendingConfirm = {
        applicationId,
        resolve: (a) => {
          clearTimeout(timer);
          resolve(a);
        },
      };
    });
  }

  // ------------------------------------------------------------------ page helpers

  private async waitAfterApply(page: Page, ms: number): Promise<'applied' | 'dialog' | 'screening' | 'login' | 'nothing'> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      await sleep(700);
      if (/\/login|\/register/i.test(page.url())) return 'login';
      // Recruiter questions: Hirist navigates to /job/<id>/screening, a page with numbered questions and a Next button
      // (observed 2026-10-26; it is not a dialog, so DIALOG never matched it).
      if (/\/job\/\d+\/screening/i.test(page.url()) || (await page.locator(SCREENING_ROOT).first().isVisible().catch(() => false))) return 'screening';
      const dialogOpen = await page.locator(DIALOG).last().isVisible().catch(() => false);
      if (dialogOpen) {
        // A dialog that only confirms the application is not a questionnaire.
        const text = (await page.locator(DIALOG).last().innerText().catch(() => '')).replace(/\s+/g, ' ');
        const fields = await page.locator(`${DIALOG} input:visible, ${DIALOG} textarea:visible, ${DIALOG} select:visible`).count().catch(() => 0);
        if (!fields && /finish this later|download app/i.test(text)) {
          // Hirist's profile-completion nudge (Softobiz 2026-12-07), not a questionnaire: dismiss it and keep waiting.
          const later = page.locator(`${DIALOG} button:has-text("Finish this later")`).last();
          if (await later.count().catch(() => 0)) await later.click({ timeout: 3000 }).catch(() => undefined);
          else await this.closeDialog(page);
          await sleep(800);
          continue;
        }
        if (/applied successfully|application (has been )?(sent|submitted)|successfully applied/i.test(text) && !(await page.locator(`${DIALOG} input, ${DIALOG} textarea, ${DIALOG} select`).count())) {
          await this.closeDialog(page);
          return 'applied';
        }
        return 'dialog';
      }
      const applied = await page
        .evaluate(() => {
          const vis = (e: Element) => e.getClientRects().length > 0;
          const btns = Array.from(document.querySelectorAll('button')).filter(vis).map((b) => (b.textContent || '').trim());
          return btns.some((t) => /^applied$/i.test(t)) || /applied successfully|application (has been )?(sent|submitted)|successfully applied/i.test(document.body.innerText || '');
        })
        .catch(() => false);
      if (applied) return 'applied';
    }
    return 'nothing';
  }

  /** The success page or an "Applied" marker: /job/applied URL, banner text, or an Applied button. */
  private async pageSaysApplied(page: Page): Promise<boolean> {
    if (/\/job\/applied/i.test(page.url())) return true;
    return page
      .evaluate(() => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const btns = Array.from(document.querySelectorAll('button')).filter(vis).map((b) => (b.textContent || '').trim());
        return btns.some((t) => /^applied$/i.test(t)) || /applied successfully|application (has been )?(sent|submitted)|submitted successfully|successfully applied|thank you for applying/i.test(document.body.innerText || '');
      })
      .catch(() => false);
  }

  private async waitSubmitted(page: Page, dialog: Locator, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    let closedPolls = 0;
    while (Date.now() < deadline) {
      await sleep(800);
      const open = await dialog.isVisible().catch(() => false);
      if (await this.pageSaysApplied(page)) {
        if (open) await this.closeDialog(page);
        return true;
      }
      // The form went away without a marker yet: the success page can take a while to render, so keep polling and
      // re-read the job page once (before 2026-12-09 this returned after 1.5 s and missed Creditsafe's success page).
      if (!open && ++closedPolls === 6) {
        const again = await this.jobs.readJob(page).catch(() => null);
        if (again?.applied) return true;
      }
    }
    return false;
  }

  /** Mandatory screening questions with no answer on the page (why Hirist keeps Submit disabled). */
  private unansweredMandatory(page: Page): Promise<string[]> {
    return page
      .evaluate(() => {
        const out: string[] = [];
        for (const c of Array.from(document.querySelectorAll('[class*="-question-container"]'))) {
          if (c.querySelector('[class*="-question-container"]')) continue; // innermost per question
          if (!c.querySelector('.mandatory-question, [class*="mandatory" i]')) continue;
          const filled = Array.from(c.querySelectorAll('textarea, input:not([type="radio"]):not([type="checkbox"])')).some((e) => ((e as HTMLInputElement).value || '').trim()) || !!c.querySelector('input:checked');
          if (filled) continue;
          const t = (c.querySelector('.question-text')?.textContent || c.textContent || '').replace(/\s+/g, ' ').replace(/^\s*\d+[.)]\s*/, '').trim();
          out.push(t.slice(0, 90));
        }
        return out.slice(0, 6);
      })
      .catch(() => [] as string[]);
  }

  private async closeDialog(page: Page): Promise<void> {
    const close = page.locator(`${DIALOG} [aria-label="close" i], ${DIALOG} button:has-text("Cancel"), ${DIALOG} button:has-text("Close")`).first();
    if ((await close.count().catch(() => 0)) > 0) await close.click({ timeout: 3000 }).catch(() => undefined);
    else await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(600);
  }

  /** Visible controls of the questionnaire, each tagged with a data-hc mark for later targeting. */
  private async discover(dialog: Locator): Promise<HiristControl[]> {
    return dialog
      .evaluate((root: Element) => {
        const vis = (e: Element) => e.getClientRects().length > 0;
        const txt = (e: Element | null) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
        const labelFor = (el: Element): string => {
          const aria = el.getAttribute('aria-label') || '';
          if (aria) return aria;
          const by = el.getAttribute('aria-labelledby');
          if (by) {
            const t = by
              .split(/\s+/)
              .map((id) => txt(document.getElementById(id)))
              .filter(Boolean)
              .join(' ');
            if (t) return t;
          }
          if (el.id) {
            const l = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
            if (l && txt(l)) return txt(l);
          }
          const wrap = el.closest('label');
          if (wrap && txt(wrap)) return txt(wrap).replace(txt(el), '').trim();
          const fc = el.closest('.MuiFormControl-root, .MuiFormGroup-root, fieldset, .form-group, [class*="question" i], li');
          if (fc) {
            const l = fc.querySelector('label, legend, .MuiFormLabel-root, .MuiTypography-root, p, h4, h5, h6');
            if (l && txt(l) && txt(l) !== txt(el)) return txt(l);
          }
          let p: Element | null = el.parentElement;
          for (let d = 0; d < 4 && p; d++) {
            const prev = p.previousElementSibling;
            if (prev && txt(prev) && txt(prev).length < 240) return txt(prev);
            p = p.parentElement;
          }
          return el.getAttribute('placeholder') || '';
        };
        const out: any[] = [];
        const groups = new Map<string, any>();
        let idx = 0;
        const els = Array.from(root.querySelectorAll('input, textarea, select, [role="combobox"], [role="radiogroup"]')).filter((e) => vis(e) || (e as HTMLInputElement).type === 'radio' || (e as HTMLInputElement).type === 'checkbox' || (e as HTMLInputElement).type === 'file');
        for (const el of els) {
          const tag = el.tagName.toLowerCase();
          const type = (el.getAttribute('type') || '').toLowerCase();
          if (tag === 'input' && type === 'hidden') continue;
          const mark = `hc-${idx++}`;
          el.setAttribute('data-hc', mark);
          if (tag === 'input' && type === 'radio') {
            const holder = el.closest('[role="radiogroup"], .MuiFormGroup-root, fieldset') || el.parentElement!;
            const name = el.getAttribute('name') || `grp-${holder.getAttribute('data-hc-group') || idx}`;
            const g = groups.get(name) || { kind: 'radio', label: labelFor(holder), options: [] as string[], marks: [] as string[], value: '', required: el.hasAttribute('required') };
            const optLabel = txt(el.closest('label')) || labelFor(el);
            g.options.push(optLabel);
            g.marks.push(mark);
            if ((el as HTMLInputElement).checked) g.value = optLabel;
            groups.set(name, g);
            continue;
          }
          if (tag === 'input' && type === 'checkbox') {
            out.push({ kind: 'checkbox', label: txt(el.closest('label')) || labelFor(el), mark, value: (el as HTMLInputElement).checked ? 'Yes' : 'No', required: el.hasAttribute('required') });
            continue;
          }
          if (tag === 'input' && type === 'file') {
            out.push({ kind: 'file', label: labelFor(el) || 'Resume', mark, value: '' });
            continue;
          }
          if (tag === 'select') {
            const s = el as HTMLSelectElement;
            out.push({ kind: 'select', label: labelFor(el), mark, options: Array.from(s.options).map((o) => o.text.trim()).filter(Boolean), value: s.selectedOptions[0]?.text || '', required: s.required });
            continue;
          }
          if (el.getAttribute('role') === 'radiogroup') continue; // its radios are collected above
          if (el.getAttribute('role') === 'combobox') {
            out.push({ kind: 'select', label: labelFor(el), mark, options: [], value: txt(el), required: el.getAttribute('aria-required') === 'true', mui: true });
            continue;
          }
          const kind = tag === 'textarea' ? 'textarea' : type === 'number' || el.getAttribute('inputmode') === 'numeric' ? 'number' : type === 'date' ? 'date' : 'text';
          out.push({ kind, label: labelFor(el), mark, value: (el as HTMLInputElement).value || '', required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true', placeholder: el.getAttribute('placeholder') || '', maxLength: Number(el.getAttribute('maxlength')) || undefined });
        }
        for (const g of groups.values()) out.push({ ...g, mark: g.marks[0] });
        return out.filter((c) => c.label || c.kind === 'file');
      })
      .catch(() => [] as HiristControl[]);
  }

  private async muiOptions(page: Page, dialog: Locator, mark: string): Promise<string[]> {
    const box = dialog.locator(`[data-hc="${mark}"]`);
    await box.click({ timeout: 4000 }).catch(() => undefined);
    await sleep(500);
    const opts = await page
      .locator('[role="listbox"] [role="option"]')
      .allInnerTexts()
      .catch(() => [] as string[]);
    await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(300);
    return opts.map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  private async fill(page: Page, dialog: Locator, c: HiristControl, answer: string): Promise<boolean> {
    const loc = dialog.locator(`[data-hc="${c.mark}"]`);
    try {
      if (c.kind === 'radio') {
        const i = (c.options || []).findIndex((o) => o.trim().toLowerCase() === answer.trim().toLowerCase());
        const mark = i >= 0 && c.marks ? c.marks[i] : null;
        if (!mark) return false;
        const r = dialog.locator(`[data-hc="${mark}"]`);
        // Hirist's screening radios are hidden inputs with a sibling <label for=id> (2026-12-07), not wrapped in a label.
        const id = await r.getAttribute('id').catch(() => null);
        const tries: (() => Promise<unknown>)[] = [
          () => r.check({ force: true, timeout: 3000 }),
          () => (id ? page.locator(`label[for="${id}"]`).first().click({ timeout: 3000 }) : Promise.resolve()),
          () => r.locator('xpath=ancestor::label[1]').click({ timeout: 2000 }),
          () => r.evaluate((el: HTMLInputElement) => el.click()),
        ];
        for (const t of tries) {
          await t().catch(() => undefined);
          if (await r.isChecked().catch(() => false)) return true;
        }
        return false;
      }
      if (c.kind === 'checkbox') {
        const want = /^(yes|true|y)\b/i.test(answer);
        if (want) await loc.check({ force: true, timeout: 4000 });
        else await loc.uncheck({ force: true, timeout: 4000 });
        return true;
      }
      if (c.kind === 'select' && c.mui) {
        await loc.click({ timeout: 4000 });
        await sleep(400);
        const opt = page.locator('[role="listbox"] [role="option"]').filter({ hasText: new RegExp(`^\\s*${answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }).first();
        if ((await opt.count()) === 0) {
          await page.keyboard.press('Escape').catch(() => undefined);
          return false;
        }
        await opt.click({ timeout: 4000 });
        return true;
      }
      if (c.kind === 'select') {
        await loc.selectOption({ label: answer }, { timeout: 4000 });
        return true;
      }
      await loc.click({ timeout: 4000 }).catch(() => undefined);
      await loc.fill(answer, { timeout: 5000 });
      return true;
    } catch (err: any) {
      this.logger.warn(`Could not fill "${c.label}": ${String(err.message).split('\n')[0]}`);
      return false;
    }
  }

  private async primaryAction(dialog: Locator): Promise<{ loc: Locator; text: string } | null> {
    const btns = dialog.locator('button:visible, input[type="submit"]:visible');
    const n = await btns.count().catch(() => 0);
    let best: { loc: Locator; text: string; rank: number } | null = null;
    for (let i = 0; i < n; i++) {
      const b = btns.nth(i);
      const text = ((await b.innerText().catch(() => '')) || (await b.getAttribute('value').catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      if (!text || !(await b.isEnabled().catch(() => false))) continue;
      const rank = /^(submit|apply|apply now|send|done|finish)$/i.test(text) ? 3 : /^(next|continue|proceed|save and continue)$/i.test(text) ? 2 : /submit|apply/i.test(text) ? 1 : 0;
      if (rank && (!best || rank > best.rank)) best = { loc: b, text, rank };
    }
    return best ? { loc: best.loc, text: best.text } : null;
  }

  private async collectErrors(dialog: Locator): Promise<string[]> {
    return dialog
      .evaluate((root: Element) =>
        Array.from(root.querySelectorAll('.Mui-error, [aria-invalid="true"] ~ *, .MuiFormHelperText-root.Mui-error, [class*="error" i], [role="alert"]'))
          .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim())
          .filter((t) => t && t.length < 160)
          .filter((t, i, a) => a.indexOf(t) === i)
          .slice(0, 6),
      )
      .catch(() => [] as string[]);
  }

  private visibleButtons(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll('button, a[role="button"]'))
          .filter((b) => b.getClientRects().length > 0)
          .map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 50))
          .filter((t) => t.length > 1),
      )
      .catch(() => [] as string[]);
  }

  private async screenshot(page: Page, applicationId: string, inMemory?: Application): Promise<string | null> {
    try {
      const dir = path.join(process.cwd(), '..', 'screenshots');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `review_${applicationId}_${Date.now()}.png`);
      await page.bringToFront().catch(() => undefined);
      await page.screenshot({ path: file, timeout: 8000 });
      const app = await this.appRepo.findOne({ where: { id: applicationId } });
      if (app) {
        app.screenshotPath = file;
        await this.appRepo.save(app);
      }
      if (inMemory) inMemory.screenshotPath = file;
      return file;
    } catch (err: any) {
      this.logger.warn(`Screenshot failed: ${String(err.message).split('\n')[0]}`);
      return null;
    }
  }
}
