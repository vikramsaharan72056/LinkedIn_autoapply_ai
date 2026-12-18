import { rejectAnswer } from '../answers/answer-guard';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Interval } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Browser, chromium, Page } from 'playwright';
import { Job, JobPlatform } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { EventsGateway } from '../../gateways/events.gateway';
import { AnswerService, FieldSpec, FieldType } from '../answers/answer.service';
import { AssessmentService } from '../assessment/assessment.service';
import { MasterResumeService } from '../assessment/master-resume.service';
import { parseMasterResume } from '../assessment/master-resume-json';
import { LocalJudgeService } from '../local-judge/local-judge.service';
import { retarget } from '../local-judge/retarget';
import { fitScore } from '../local-judge/fit-score';
import { analyseJob, buildProfile, relevance } from '../local-judge/jd-analysis';
import { SettingsService } from '../settings/settings.service';
import { AlertService } from '../alerts/alert.service';
import { WhatsAppJobsService, WhatsAppLead } from '../whatsapp/whatsapp-jobs.service';
import { Ats, atsFor, employerLink, postingOnBoard } from './ats';
import { captchaShown, discoverOptions, fillField, FormField, readErrors, readFields } from './form-fields';
import { locationForJob } from '../answers/job-location';

export type ExternalStatus =
  | 'queued'
  | 'working'
  | 'review'
  | 'approved'
  | 'needs_you'
  | 'waiting_login'
  | 'applied'
  | 'unconfirmed'
  | 'failed'
  | 'skipped';

export interface ExternalAnswer {
  label: string;
  type: string;
  answer: string;
  source: string;
  confidence: number;
  required: boolean;
  note?: string;
  /** Set when typing/choosing the answer on the page failed. */
  fillError?: string;
  /** A model draft the owner should check (it mentioned things the resume does not show). */
  draft?: string;
}

/** One external application (a WhatsApp job post whose link is an employer's own form). */
export interface ExternalRecord {
  leadId: string;
  company: string;
  title: string;
  url: string;
  finalUrl?: string;
  ats?: string;
  status: ExternalStatus;
  jobId?: string;
  applicationId?: string;
  /** What went (or will go) into the form, for the review step and the record. */
  answers: ExternalAnswer[];
  /** Required questions the system could not answer confidently: the owner answers them on the board. */
  questions: { label: string; type: string; options?: string[]; draft?: string; why?: string }[];
  /** Owner-provided or owner-approved answers, by normalised question. */
  overrides: Record<string, string>;
  approved?: boolean;
  error?: string;
  screenshot?: string;
  trace: string[];
  attempts: number;
  createdAt: string;
  updatedAt: string;
  appliedAt?: string;
}

export interface ExternalSettings {
  enabled: boolean;
  /** Owner choice 2026-10-31: the first N filled forms wait for review, then it runs on its own. */
  reviewFirst: number;
  approvedSoFar: number;
  dailyCap: number;
  /** Used when a post names no salary range (owner choice: otherwise the low end of the posted range). */
  salaryFallbackUsdYear: number;
  noticeDays: number;
  /** Undergraduate GPA / percentage once the owner gives it. */
  gpa: string | null;
  /** Run outside the 3-hourly sessions too. */
  anytime: boolean;
}

const DEFAULTS: ExternalSettings = { enabled: true, reviewFirst: 3, approvedSoFar: 0, dailyCap: 15, salaryFallbackUsdYear: 36000, noticeDays: 0, gpa: null, anytime: false };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (label: string) => label.toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);
/** Owner's total professional experience (Nov 2022 - now), for "Do you have N+ years?" questions. */
const OWNER_YEARS = Math.floor((Date.now() - new Date('2022-11-01').getTime()) / (365.25 * 86400000) * 10) / 10;
const CLOSED = /job not found|page not found|no longer (available|accepting|open|active)|position (has been )?(filled|closed)|this job (has )?(expired|closed)|posting (has been )?(removed|closed)|\b404\b/i;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Applies to jobs posted in the selected WhatsApp groups whose link is an employer's own application form
 * (Ashby, Greenhouse, Lever, Workable, Wellfound, careers pages; aggregator pages are followed to the employer).
 * Runs in its own tab of the AutoApply Chrome. Every field is answered from the owner's decisions, the answer
 * bank, the profile and the local model; anything it cannot answer pauses that job with the question on the
 * board. The first `reviewFirst` filled forms wait for the owner's approval before they are submitted.
 */
@Injectable()
export class ExternalApplyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExternalApplyService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'external-apply.json');
  private readonly shotDir = path.resolve(process.cwd(), '..', 'screenshots', 'external');
  private settings: ExternalSettings = { ...DEFAULTS };
  private records: Record<string, ExternalRecord> = {};
  private browser: Browser | null = null;
  private busy = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly answers: AnswerService,
    private readonly assessment: AssessmentService,
    private readonly master: MasterResumeService,
    private readonly judge: LocalJudgeService,
    private readonly settingsService: SettingsService,
    private readonly alerts: AlertService,
    private readonly leads: WhatsAppJobsService,
    private readonly eventsGateway: EventsGateway,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
      this.settings = { ...DEFAULTS, ...(saved.settings || {}) };
      this.records = saved.records || {};
    } catch {
      /* first run */
    }
    // A restart mid-application: that one starts over.
    for (const r of Object.values(this.records)) if (r.status === 'working') r.status = r.approved ? 'approved' : 'queued';
  }

  async onModuleDestroy() {
    await this.browser?.close().catch(() => undefined); // detaches; Chrome stays open
  }

  // ---------------------------------------------------------------- board API

  status() {
    this.queueFromLeads();
    const list = Object.values(this.records).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const count = (s: ExternalStatus) => list.filter((r) => r.status === s).length;
    return {
      settings: this.settings,
      busy: this.busy,
      appliedToday: this.appliedToday(),
      counts: { queued: count('queued') + count('approved'), review: count('review'), needsYou: count('needs_you') + count('waiting_login'), applied: count('applied'), failed: count('failed') + count('unconfirmed') },
      records: list,
    };
  }

  updateSettings(partial: Partial<ExternalSettings>) {
    this.settings = { ...this.settings, ...partial };
    this.save();
    return this.settings;
  }

  /** Owner answers a question (or corrects an answer shown for review). Saved to the answer bank as well. */
  answer(leadId: string, label: string, value: string) {
    const r = this.rec(leadId);
    r.overrides[key(label)] = value;
    if (/gpa|grade point|percentage|cgpa/i.test(label)) this.settings.gpa = value;
    this.answers.remember(label, value, 'user');
    r.questions = r.questions.filter((q) => key(q.label) !== key(label));
    const a = r.answers.find((x) => key(x.label) === key(label));
    if (a) Object.assign(a, { answer: value, source: 'user', confidence: 1 });
    if (r.status === 'needs_you' && !r.questions.length) r.status = r.approved ? 'approved' : 'queued';
    this.touch(r, `Owner answered "${label.slice(0, 60)}"`);
    return r;
  }

  /** Review step: the owner approves the filled answers; the form is filled again with exactly these and submitted. */
  approve(leadId: string) {
    const r = this.rec(leadId);
    for (const a of r.answers) if (a.answer && !(key(a.label) in r.overrides)) r.overrides[key(a.label)] = a.answer;
    r.approved = true;
    r.status = 'approved';
    this.settings.approvedSoFar++;
    this.touch(r, 'Approved by the owner');
    this.kick();
    return r;
  }

  skip(leadId: string) {
    const r = this.rec(leadId);
    r.status = 'skipped';
    this.touch(r, 'Skipped by the owner');
    return r;
  }

  retry(leadId: string) {
    const r = this.rec(leadId);
    r.status = r.approved ? 'approved' : 'queued';
    r.error = undefined;
    this.touch(r, 'Retry requested');
    this.kick();
    return r;
  }

  markApplied(leadId: string) {
    const r = this.rec(leadId);
    this.touch(r, 'Marked applied by the owner');
    return this.finishApplied(r);
  }

  /** "Apply now": queue everything new and work through it now, session or not. */
  runNow() {
    const queued = this.queueFromLeads();
    this.kick(true);
    return { newlyQueued: queued, ...this.status().counts };
  }

  // ---------------------------------------------------------------- queue

  /** In-scope WhatsApp job posts with an employer link that are not handled yet. */
  queueFromLeads(): number {
    let added = 0;
    for (const lead of this.leads.list({ status: 'all' })) {
      if (this.records[lead.id]) continue;
      if (!lead.inScope || lead.status !== 'new') continue;
      const url = lead.links.find((l) => !/linkedin\.com/i.test(l));
      if (!url || lead.linkedinJobIds.length) continue; // LinkedIn jobs go through the normal pipeline
      const now = new Date().toISOString();
      this.records[lead.id] = { leadId: lead.id, company: lead.company, title: lead.title, url, status: 'queued', answers: [], questions: [], overrides: {}, trace: [], attempts: 0, createdAt: now, updatedAt: now };
      added++;
    }
    if (added) this.save();
    return added;
  }

  /**
   * A lead from another board (Contracts, 2026-11-10) with an employer page: queued like a WhatsApp post. The
   * review-first rule, the guardrails and the daily cap apply the same way. Returns the record (existing or new).
   */
  queueExternal(x: { leadId: string; company: string; title: string; url: string }): ExternalRecord {
    const existing = this.records[x.leadId];
    if (existing) {
      if (['failed', 'skipped', 'unconfirmed'].includes(existing.status)) existing.status = 'queued';
      this.save();
      this.kick(true);
      return existing;
    }
    const now = new Date().toISOString();
    const rec: ExternalRecord = { leadId: x.leadId, company: x.company, title: x.title, url: x.url, status: 'queued', answers: [], questions: [], overrides: {}, trace: [], attempts: 0, createdAt: now, updatedAt: now };
    this.records[x.leadId] = rec;
    this.save();
    this.kick(true);
    return rec;
  }

  @Interval(90_000)
  async tick() {
    if (!this.settings.enabled) return;
    const session = this.sessionActive();
    if (!session && !this.settings.anytime) return;
    this.queueFromLeads();
    await this.drain();
  }

  private kick(force = false) {
    if (force) this.forceUntil = Date.now() + 60 * 60_000;
    setTimeout(() => this.drain().catch((e) => this.logger.warn(`External apply: ${e.message}`)), 500);
  }
  private forceUntil = 0;

  private async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let i = 0; i < 20; i++) {
        if (!this.settings.enabled) break;
        if (!this.sessionActive() && !this.settings.anytime && Date.now() > this.forceUntil) break;
        const next = Object.values(this.records)
          .filter((r) => r.status === 'approved' || r.status === 'queued')
          .sort((a, b) => Number(b.status === 'approved') - Number(a.status === 'approved') || a.createdAt.localeCompare(b.createdAt))[0];
        if (!next) break;
        if (this.appliedToday() >= this.settings.dailyCap && next.status === 'queued') {
          this.logger.log(`External apply: daily cap ${this.settings.dailyCap} reached`);
          break;
        }
        await this.process(next);
      }
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  // ---------------------------------------------------------------- one application

  private async process(r: ExternalRecord) {
    r.status = 'working';
    r.attempts++;
    r.error = undefined;
    this.touch(r, `Attempt ${r.attempts}: opening ${r.url}`);
    const lead = this.leads.list({ status: 'all' }).find((l) => l.id === r.leadId);
    let page: Page | null = null;
    try {
      page = await this.newPage();
      await page.goto(r.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await this.settle(page);
      let ats = atsFor(page.url());
      // Aggregators (Himalayas, We Work Remotely): go on to the employer's form.
      for (let hop = 0; hop < 2 && (ats.kind === 'aggregator' || (ats.kind === 'generic' && hop === 0 && /himalayas|weworkremotely/i.test(page.url()))); hop++) {
        const site = new URL(page.url()).hostname.replace(/^www\./, '');
        const next = await employerLink(page);
        if (!next) throw new Error(`No apply link found on ${site}`);
        if (/\/(signup|sign-up|register|login|log-in|signin|sign-in)\b/i.test(next)) {
          r.status = 'waiting_login';
          r.error = `${site} shows the employer's apply link to members only. Sign up / log in to ${site} once in the AutoApply Chrome; the application continues after that.`;
          this.alerts.raise('question', `${site} needs you to log in once in the AutoApply Chrome so the system can apply to ${r.company}.`, { repeat: 2 });
          this.touch(r, r.error);
          return;
        }
        this.touch(r, `Following the apply link to ${next}`);
        await page.goto(next, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await this.settle(page);
        ats = atsFor(page.url());
      }
      if (ats.kind === 'ashby' && !/ashbyhq\.com\/[^/?]+\/[0-9a-f-]{20,}/i.test(page.url())) {
        const posting = await postingOnBoard(page, r.title);
        if (!posting) throw new Error(`${r.title} is not listed on the company's job board any more`);
        this.touch(r, `Found the posting on the company board: ${posting}`);
        await page.goto(posting, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await this.settle(page);
      }
      r.ats = ats.kind;
      r.finalUrl = page.url();
      if (CLOSED.test((await page.locator('body').innerText().catch(() => '')).slice(0, 3000))) {
        r.status = 'skipped';
        r.error = 'The posting is closed or removed.';
        r.screenshot = await this.shot(page, r);
        this.touch(r, r.error);
        return;
      }
      if (ats.kind === 'linkedin') {
        r.status = 'skipped';
        this.touch(r, 'The employer link is a LinkedIn job: left to the LinkedIn pipeline');
        return;
      }
      const jd = await this.postingText(page, lead);
      if (ats.needsLogin && (await this.loginWall(page))) {
        r.status = 'waiting_login';
        r.error = `Log in to ${ats.board} in the AutoApply Chrome once; the application continues after that.`;
        this.alerts.raise('question', `${ats.board} needs you to log in once in the AutoApply Chrome so the system can apply to ${r.company}.`, { repeat: 2 });
        this.touch(r, r.error);
        return;
      }
      const { job, application } = await this.prepare(r, lead, jd, ats);
      await ats.openForm(page);
      await this.settle(page);
      const fields = (await readFields(page, ats.scope)).filter((f) => f.label || f.type === 'file');
      if (!fields.length) {
        if (CLOSED.test((await page.locator('body').innerText().catch(() => '')).slice(0, 3000))) {
          r.status = 'skipped';
          r.error = 'The posting is closed or removed.';
          this.touch(r, r.error);
          return;
        }
        throw new Error('No application form found on the page');
      }
      await discoverOptions(page, fields);
      this.touch(r, `${fields.length} field(s) on the form (${ats.kind})`);

      // Decide every answer first; stop before typing anything if a required one is unknown.
      const plan: { f: FormField; a: ExternalAnswer }[] = [];
      const questions: ExternalRecord['questions'] = [];
      for (const f of fields) {
        const a = await this.decide(f, r, lead, ats, job, application);
        if (a === null) continue; // leave alone (optional and unknown, or already filled)
        // Guardrail 2026-11-10 (answer-guard.ts): what the answer is must fit what the question asks.
        const bad = a.answer && f.type !== 'file' && a.source !== 'user' ? rejectAnswer({ label: f.label, type: f.type, options: f.options }, a.answer, a.source) : null;
        if (bad) {
          this.logger.warn(`${r.company}: guardrail rejected "${String(a.answer).slice(0, 40)}" for "${f.label.slice(0, 60)}" (${bad})`);
          questions.push({ label: f.label, type: f.type, options: f.options, draft: a.answer, why: `Held back: ${bad}` });
          continue;
        }
        if (a.answer === '' || (a.required && (a.source === 'default' || a.confidence < 0.5))) {
          if (f.required || a.draft) questions.push({ label: f.label, type: f.type, options: f.options, draft: a.draft, why: a.note });
          continue;
        }
        plan.push({ f, a });
      }
      r.answers = plan.map((p) => p.a);
      if (questions.length) {
        r.questions = questions;
        r.status = 'needs_you';
        r.screenshot = await this.shot(page, r);
        this.alerts.raise('question', `${r.company}: ${questions.length} question(s) on the application need your answer. They are on the WhatsApp page.`, { repeat: 2 });
        this.touch(r, `Needs the owner: ${questions.map((q) => q.label.slice(0, 50)).join(' | ')}`);
        return;
      }
      r.questions = [];
      for (const { f, a } of plan) {
        const note = await fillField(page, f, a.answer, { resume: application.resumePath }).catch((e) => `fill failed: ${String(e.message).slice(0, 100)}`);
        a.fillError = note || undefined;
      }
      await sleep(1200);
      const unfilled = plan.filter((p) => p.a.fillError && p.f.required && p.f.type !== 'typeahead');
      if (unfilled.length) {
        r.questions = unfilled.map((p) => ({ label: p.f.label, type: p.f.type, options: p.f.options }));
        r.status = 'needs_you';
        r.screenshot = await this.shot(page, r);
        this.touch(r, `Could not fill: ${unfilled.map((p) => `${p.f.label.slice(0, 40)} (${p.a.fillError})`).join(' | ')}`);
        return;
      }
      // Review gate (owner choice): the first forms wait for approval.
      if (!r.approved && this.settings.approvedSoFar < this.settings.reviewFirst) {
        r.status = 'review';
        r.screenshot = await this.shot(page, r, true);
        this.alerts.raise('question', `The application to ${r.company} is filled and waiting for your review on the WhatsApp page.`, { repeat: 1 });
        this.touch(r, 'Filled; waiting for the owner to review and approve');
        return;
      }
      await this.submit(page, r, ats, application);
    } catch (err: any) {
      r.status = 'failed';
      r.error = String(err.message || err).slice(0, 300);
      if (page) r.screenshot = await this.shot(page, r).catch(() => undefined);
      this.touch(r, `Failed: ${r.error}`);
      this.logger.warn(`External apply ${r.company}: ${r.error}`);
    } finally {
      await page?.close().catch(() => undefined);
      this.save();
      this.emit();
    }
  }

  private async submit(page: Page, r: ExternalRecord, ats: Ats, application: Application) {
    const button = page.locator('button:visible, input[type="submit"]:visible, a[role="button"]:visible').filter({ hasText: ats.submit }).last();
    const fallback = page.locator('button[type="submit"]:visible, input[type="submit"]:visible').last();
    const target = (await button.count()) ? button : fallback;
    if (!(await target.count())) throw new Error('No submit button found');
    await target.scrollIntoViewIfNeeded().catch(() => undefined);
    await target.click();
    this.touch(r, 'Submit clicked');
    // A visible CAPTCHA: the owner solves it in the AutoApply Chrome (up to 5 minutes).
    for (let i = 0; i < 6; i++) {
      await sleep(2500);
      if (await captchaShown(page)) {
        this.alerts.raise('question', `A CAPTCHA appeared on the ${r.company} application in the AutoApply Chrome. Please solve it; the system waits five minutes.`, { repeat: 3 });
        this.touch(r, 'CAPTCHA shown; waiting for the owner');
        for (let w = 0; w < 60 && (await captchaShown(page)); w++) await sleep(5000);
        break;
      }
    }
    for (let i = 0; i < 8; i++) {
      const body = await page.locator('body').innerText().catch(() => '');
      if (ats.success.test(body) || /\/(confirmation|thank|success|submitted)/i.test(page.url())) {
        r.screenshot = await this.shot(page, r);
        this.touch(r, 'The site confirmed the application');
        await this.finishApplied(r, application);
        return;
      }
      await sleep(2000);
    }
    const errors = await readErrors(page);
    r.screenshot = await this.shot(page, r, true);
    if (errors.length) {
      r.status = 'failed';
      r.error = `The form did not go through: ${errors.join(' | ').slice(0, 280)}`;
    } else {
      r.status = 'unconfirmed';
      r.error = 'Submitted, but no confirmation message appeared. Check the screenshot; mark it applied if it went through.';
    }
    this.touch(r, r.error);
  }

  private async finishApplied(r: ExternalRecord, application?: Application) {
    r.status = 'applied';
    r.appliedAt = new Date().toISOString();
    r.questions = [];
    const app = application || (r.applicationId ? await this.appRepo.findOne({ where: { id: r.applicationId } }) : null);
    if (app) {
      app.status = ApplicationStatus.APPLIED;
      app.appliedAt = new Date();
      app.submissionConfirmed = true;
      app.screeningQA = r.answers.map((a) => ({ question: a.label, answer: a.answer, confidence: a.confidence, source: a.source as any }));
      if (r.screenshot) app.screenshotPath = r.screenshot;
      await this.appRepo.save(app);
    }
    try {
      this.leads.setStatus(r.leadId, 'applied');
    } catch {
      /* lead gone */
    }
    this.logger.log(`External apply: applied to ${r.title} @ ${r.company} (${r.ats})`);
    this.save();
    this.emit();
    return r;
  }

  // ---------------------------------------------------------------- answers

  /**
   * The answer for one field: owner overrides, then the owner's standing decisions (salary, source, education,
   * notice), then the shared answer service (answer bank, profile, local model). null = leave the field alone.
   */
  private async decide(f: FormField, r: ExternalRecord, lead: WhatsAppLead | undefined, ats: Ats, job: Job, application: Application): Promise<ExternalAnswer | null> {
    const base = { label: f.label, type: f.type, required: f.required };
    const k = key(f.label);
    if (k in r.overrides) return { ...base, answer: r.overrides[k], source: 'user', confidence: 1 };
    if (f.type === 'file') {
      if (/autofill|parse|import/i.test(f.label)) return null; // Ashby's "autofill from resume" would overwrite the form
      if (/cover/i.test(f.label)) return null;
      if (/resume|\bcv\b|curriculum/i.test(f.label)) return { ...base, answer: path.basename(application.resumePath || ''), source: 'profile', confidence: 1 };
      return f.required ? { ...base, answer: '', source: 'default', confidence: 0 } : null;
    }
    if (f.filled && f.type !== 'checkbox') return null;
    const own = this.standing(f, lead, ats, job);
    if (own !== null) return { ...base, answer: own, source: 'profile', confidence: 0.95 };
    // Optional free-text extras ("Any questions for us?") stay empty.
    if (!f.required && f.type === 'textarea' && /question(s)? (for|you'?d like)|ask (us|any)|opportunity to ask|anything else|additional (info|comments)|cover letter|public repositor/i.test(f.label)) return null;
    const spec: FieldSpec = { label: f.label, type: this.fieldType(f), options: f.options, required: f.required, placeholder: f.placeholder, maxLength: f.maxLength };
    const written = f.type === 'textarea' || (f.type === 'text' && f.label.length > 70 && !f.options?.length);
    const motive = /\bwhy\b|interest|motivat|excite|appeal|attract/i.test(f.label) && !/describe|tell us about|example|project|bug|built|worked on|shipped|codebase/i.test(f.label);
    if (written) {
      // The answer service skips saved answers when given an error hint and goes to the local model with the job.
      // The model gets only the resume facts it may use, each tied to its employer or project (2026-10-31: it moved
      // a project to the wrong employer and claimed 5+ years).
      const facts = this.factsFor(f.label, job, application);
      spec.errorHint = `Write a fresh, specific answer for ${job.company} (2-4 sentences, first person). Use ONLY these facts from the candidate's resume, each with the employer or project it belongs to; never move a fact to another employer, never claim more than ${Math.round(OWNER_YEARS)} years of experience, never say the candidate worked at ${job.company}:\n${facts.map((x) => `- ${x}`).join('\n')}`;
      spec.previousValue = '';
    }
    let res = await this.answers.resolve(spec, { job, application });
    if (/^(on|off|true|false|null|undefined)$/i.test((res.answer || '').trim()) && !f.options?.length) {
      res = await this.answers.resolve({ ...spec, errorHint: 'The previous value was not an answer. Answer the question itself.', previousValue: res.answer }, { job, application });
    }
    if (written && res.answer && res.source !== 'user') {
      // The local model invents experience (2026-10-31: a Safari/polyfill "hardest bug" story). Experience answers
      // may only use what the master resume shows; motivation answers may also use the posting's words.
      const problems = await this.groundingProblems(res.answer, job, motive);
      if (problems.length) {
        const again = await this.answers.resolve(
          {
            ...spec,
            errorHint: `The previous draft was rejected: ${problems.join('; ')}. Use only experience the resume shows and name the real project or employer (for example Veltora Tech, Brainerhub, ASVINFOMEDIA, the RAG pipeline, InterviewAI). The candidate never worked at ${job.company}. If the resume has nothing on this, say so honestly in one sentence and give the closest real example.`,
            previousValue: res.answer,
          },
          { job, application },
        );
        const left = again.answer ? await this.groundingProblems(again.answer, job, motive) : problems;
        if (!left.length) res = again;
        else return { ...base, answer: '', draft: again.answer || res.answer, source: 'local-model', confidence: 0.3, note: `Held back: the draft ${left.join('; ')}. Edit it to what is true.` };
      }
    }
    if (!f.required && (res.source === 'default' || res.confidence < 0.5)) return null;
    return { ...base, answer: res.answer || '', source: res.source, confidence: res.confidence, note: res.note };
  }

  private masterText = '';
  private masterAt = 0;
  private anchors: string[] = [];
  /** Each employer's part of the master (role header to the next header), for attribution checks. */
  private sections: { name: string; keys: string[]; text: string }[] = [];

  /** The resume facts most relevant to a question, each tied to its employer or project (for the model's prompt). */
  private factsFor(question: string, job: Job, application: Application): string[] {
    const r: any = application.resumeJson || {};
    const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').split(' ').filter((w) => w.length >= 4));
    const want = words(`${question} ${question} ${job.title} ${(job.jdText || '').slice(0, 1500)}`);
    const facts: { text: string; source: string; score: number }[] = [];
    for (const e of r.experience || []) {
      for (const b of e.bullets || []) facts.push({ text: `At ${e.company} (${e.role}): ${String(b).replace(/\*\*/g, '')}`, source: e.company, score: 0 });
    }
    for (const pr of r.projects || []) {
      for (const b of pr.bullets || []) facts.push({ text: `Project "${pr.name}" (${pr.context || 'personal'}): ${String(b).replace(/\*\*/g, '')}`, source: pr.name, score: 0 });
    }
    for (const fct of facts) fct.score = Array.from(words(fct.text)).filter((w) => want.has(w)).length;
    const picked: typeof facts = [];
    for (const fct of facts.sort((a, b) => b.score - a.score)) {
      if (picked.length >= 3) break;
      if (picked.filter((x) => x.source === fct.source).length >= 2) continue;
      picked.push(fct);
    }
    return picked.map((x) => x.text);
  }

  /**
   * Why a written answer cannot go out as is: terms the resume does not show, a claim of having worked at the
   * company being applied to, or (for experience questions) no concrete project, employer or metric from the resume.
   */
  private async groundingProblems(answer: string, job: Job, motive: boolean): Promise<string[]> {
    const out: string[] = [];
    const unknown = await this.ungrounded(answer, job, motive);
    if (unknown.length) out.push(`mentions ${unknown.join(', ')}, which the resume does not show`);
    const company = (job.company || '').replace(/\s*\(.*\)\s*/g, '').trim();
    if (company) {
      const c = company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(my time|worked|working|while i was|when i was|i was|i joined)\\s+(at|with|for)\\s+${c}|at\\s+${c},?\\s+(i|we)\\s+(built|fixed|led|found|encountered|worked|shipped|owned|tracked)`, 'i').test(answer)) {
        out.push(`claims you worked at ${company}`);
      }
    }
    const limit = Math.round(OWNER_YEARS);
    for (const m of answer.matchAll(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/gi)) {
      if (parseInt(m[1], 10) > limit) {
        out.push(`claims ${m[0].trim()} of experience (you have about ${limit})`);
        break;
      }
    }
    // A metric next to an employer must come from that employer's own section of the master.
    // "At Blume Health, I ... . This project ... 100+ users": the employer carries over until another is named.
    let at: { name: string; keys: string[]; text: string } | undefined;
    for (const sentence of answer.split(/(?<=[.!?])\s+/)) {
      const low = sentence.toLowerCase();
      at = this.sections.find((sec) => sec.keys.some((k) => low.includes(k))) || at;
      if (!at) continue;
      const sec = at;
      const metrics = low.match(/\b\d[\d,]*\+|\b\d+\s?ms\b|\b\d+%/g) || [];
      const foreign = metrics.filter((m) => this.masterText.includes(m) && !sec.text.includes(m));
      if (foreign.length) out.push(`credits ${foreign.join(', ')} to ${sec.name}, but the resume puts it elsewhere`);
    }
    if (!motive) {
      if (/\bour (site|website|product|team|codebase|app)\b/i.test(answer)) out.push('talks about "our" product as if you work there');
      const low = answer.toLowerCase();
      if (!this.anchors.some((a) => low.includes(a))) out.push('gives no concrete project, employer or number from your resume');
    }
    return out;
  }

  /** Names and technical terms in an answer that neither the master resume (nor, for motivation answers, the job) contains. */
  private async ungrounded(answer: string, job: Job, allowJob: boolean): Promise<string[]> {
    if (Date.now() - this.masterAt > 10 * 60_000) {
      const text = (await this.master.getMasterResumeText()).text || '';
      this.masterText = text.toLowerCase();
      this.masterAt = Date.now();
      // Employers ("Role — Employer | dates"), project names ("Project | context | dates") and real metrics.
      const anchors = new Set<string>(['rag pipeline', 'blume health']);
      for (const line of text.split(/\r?\n/)) {
        if (!line.includes(' | ')) continue;
        const head = line.split(' | ')[0];
        const parts = head.split(/\s+[—-]\s+/);
        for (const part of parts.length > 1 ? parts.slice(1) : parts) {
          const words = part.toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 5 && !/^(senior|engineer|developer|platform|system|personal|private|program|stack|contract|founding|full|project|client|portfolio|bachelor|psychology|university)$/.test(w));
          words.forEach((w) => anchors.add(w));
        }
      }
      for (const m of text.match(/\b\d[\d,]*\+|\b\d+\s?ms\b|\b\d+%/g) || []) anchors.add(m.toLowerCase());
      this.anchors = Array.from(anchors);
      const lines = text.split(/\r?\n/);
      this.sections = [];
      let heading = '';
      lines.forEach((line, i) => {
        if (/^[A-Z][A-Z &]{3,}$/.test(line.trim())) heading = line.trim();
        // Employers only (Professional Experience); project lines share the "Name — description | ..." shape.
        if (!/EXPERIENCE/.test(heading)) return;
        const m = line.match(/^.+?\s[—-]\s(.+?)\s\|/);
        if (!m) return;
        let end = i + 1;
        while (end < lines.length && !lines[end].includes(' | ') && !/^[A-Z][A-Z &]{3,}$/.test(lines[end].trim())) end++;
        const name = m[1].trim();
        const keys = name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 5 && !/^(solutions|private|limited)$/.test(w));
        const raw = lines.slice(i, end).join('\n');
        // Client and product names inside the section ("PhoenixLabs' client Blume Health") identify it too.
        for (const n of raw.match(/\b[A-Z][a-z]+(?: [A-Z][a-z]+)+\b/g) || []) keys.push(n.toLowerCase());
        if (keys.length) this.sections.push({ name, keys, text: raw.toLowerCase() });
      });
      // A name shared by several sections identifies none of them.
      const count = new Map<string, number>();
      this.sections.forEach((sec) => new Set(sec.keys).forEach((k) => count.set(k, (count.get(k) || 0) + 1)));
      this.sections.forEach((sec) => (sec.keys = Array.from(new Set(sec.keys)).filter((k) => count.get(k) === 1 && !/^(full stack|senior full|the |private client)/.test(k))));
    }
    const allowed = `${this.masterText}\n${(job.company || '').toLowerCase()}\n${allowJob ? (job.jdText || '').toLowerCase() : ''}`;
    const COMMON = new Set(['i', 'my', 'the', 'a', 'an', 'at', 'as', 'in', 'on', 'this', 'that', 'it', 'we', 'our', 'when', 'while', 'to', 'for', 'with', 'by', 'and', 'but', 'so', 'not', 'no', 'yes', 'ai', 'api', 'apis', 'llm', 'llms', 'ui', 'ux', 'ci', 'cd', 'sql', 'remote', 'india']);
    const out = new Set<string>();
    for (const sentence of answer.split(/(?<=[.!?])\s+|\n+/)) {
      const words: string[] = sentence.match(/[A-Za-z][A-Za-z0-9+.#/-]*[A-Za-z0-9+#]|[A-Z]/g) || [];
      words.forEach((w, i) => {
        const clean = w.replace(/[.,;:!?)]+$/, '').replace(/['’]s$/, '');
        const lower = clean.toLowerCase();
        const techy = /[A-Z].*[A-Z]|\d|\.(js|ts|py|net)$|[+#]/.test(clean); // CSS3, WebKit, Node.js, C++
        const proper = /^[A-Z]/.test(clean) && i > 0; // capitalised mid-sentence
        if (!(techy || proper) || COMMON.has(lower) || lower.length < 3) return;
        if (!allowed.includes(lower)) out.add(clean);
      });
    }
    return Array.from(out).slice(0, 8);
  }

  /** Decisions the owner made for these forms (2026-10-31), applied before the general answer service. */
  private standing(f: FormField, lead: WhatsAppLead | undefined, ats: Ats, job?: Job): string | null {
    const l = f.label.toLowerCase();
    const p = this.settingsService.getProfile();
    // Owner rule 2026-11-09: the location given depends on the job (job-location.ts).
    const loc = locationForJob(job?.location || lead?.location);
    const opts = f.options || [];
    const pick = (re: RegExp) => opts.find((o) => re.test(o)) || null;
    if (/how did you (hear|learn) (about|of)|where did you (hear|find|see) (about |of )?(this|the|us|our)|how did you find (out about )?(us|this (job|role|position|opportunity))|referral source|source of (application|hire)|^source$/.test(l) && l.length < 140) {
      if (!opts.length) return ats.board;
      return pick(/^other/i) || pick(/job board/i) || pick(/online/i) || pick(/internet/i) || pick(/website/i) || opts[opts.length - 1];
    }
    // "Do you have N+ years ...?": truthful against the owner's years.
    const yrs = l.match(/(?:do you have|have you|minimum of|at least|with)\s*(?:at least\s*)?(\d{1,2})\s*\+?\s*(?:or more\s*)?(?:years?|yrs?)/);
    if (yrs && (f.type === 'yesno' || opts.some((o) => /^yes$/i.test(o)))) return OWNER_YEARS >= parseInt(yrs[1], 10) ? pick(/^yes/i) || 'Yes' : pick(/^no/i) || 'No';
    // The owner uses Claude, Claude Code and Copilot daily (master resume).
    if (/ai tools|use of ai|ai (coding )?assistants|generative ai/.test(l) && opts.length && !/disclosure|acknowledge/.test(l)) {
      return pick(/daily|actively|effective workflows/i) || pick(/regularly/i) || null;
    }
    if (/salary|compensation|pay expectation|expected (ctc|pay|rate)|desired (pay|salary)|rate expectation/.test(l)) return this.salary(l, lead, f.type === 'number');
    if (/gpa|grade point|cgpa|percentage/.test(l)) return this.settings.gpa ?? ''; // '' = ask the owner
    if (/opportunity to ask|ask (us|any)|questions? (for us|you'?d like to ask)|any questions/.test(l)) {
      return f.required ? 'No questions right now. I would be glad to learn more about the team and the roadmap in a conversation.' : null;
    }
    if (/(university|college|school|institution).*(graduat|attend|study|bachelor)|which university|name of (your )?(university|college|school)/.test(l)) return 'Indira Gandhi National Open University (IGNOU)';
    if (/bachelor.*(computer|engineering|technical|stem)|degree in (computer|cs|engineering)/.test(l)) return pick(/^no\b/i) || 'No';
    if (/graduation (year|date)|year of graduation/.test(l)) return '2020';
    if (/field of study|major|discipline/.test(l)) return 'Psychology';
    if (/earliest (month|date|start)|when (can|could|would) you (start|join)|available to (start|join)|start date|joining date/.test(l)) {
      // The profile owns the notice period (owner 2026-11-10: available immediately); the old setting said 15 days.
      const days = this.settingsService.getProfile().noticePeriodDays ?? this.settings.noticeDays;
      const d = new Date(Date.now() + days * 86400000);
      if (f.type === 'date') return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
      return /month/.test(l) ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : (days === 0 ? 'Immediately' : `${days} days notice (${MONTHS[d.getMonth()]} ${d.getFullYear()})`);
    }
    // US-only sponsorship question asked of everyone: the "working outside the US" option is the true one.
    if (/sponsor/.test(l) && pick(/outside (of )?the (united states|us)/i)) return pick(/outside (of )?the (united states|us)/i);
    if (/sponsor|visa/.test(l) && !opts.length && f.type !== 'yesno') return 'No, I do not need visa sponsorship. I am based in India and work remotely.';
    if (/(legally )?authori[sz]ed to work.*(country of residence|india)/.test(l)) return pick(/^yes/i) || 'Yes';
    if (/english/.test(l) && /level|proficien/.test(l)) return pick(/^c1\b/i) || pick(/fluent|professional|advanced|full/i) || 'Fluent (professional working proficiency)';
    if (/^(preferred )?(full )?name$|^your name$/.test(l.trim())) return p.fullName;
    if (/^country( of residence)?$|which country/.test(l.trim())) return 'India';
    if (/(location|city)/.test(l) && /(city|current|reside|based|located|where)/.test(l) && !/relocat|willing/.test(l)) return f.type === 'typeahead' ? loc.city : loc.zone === 'other' ? `${loc.city}, ${loc.state}, India (ready to relocate)` : `${loc.city}, ${loc.state}, India`;
    if (/^location$|start typing/.test(l.trim()) && f.type === 'typeahead') return loc.city;
    if (/linkedin/.test(l)) return p.linkedinUrl;
    if (/github/.test(l)) return p.githubUrl;
    if (/portfolio|personal (website|site)|^website/.test(l)) return p.portfolioUrl;
    if (/^phone|phone number|mobile/.test(l)) return p.phone;
    if (f.type === 'checkbox' && /acknowledge|consent|agree|privacy|terms|certify|confirm/.test(l)) return 'Yes';
    return null;
  }

  /** Owner choice 2026-10-31: the low end of the range the post states (fallback when it states none). */
  private salary(label: string, lead: WhatsAppLead | undefined, numberOnly: boolean): string {
    const text = lead?.text || '';
    const m = text.match(/(USD|EUR|GBP|INR|CAD|AUD|\$|€|£)\s*\$?\s*([\d][\d,.]*)\s*(k)?\s*(?:[-–—]|to)\s*(?:USD|EUR|GBP|\$|€|£)?\s*\$?\s*([\d][\d,.]*)\s*(k)?\s*(?:\/|per)?\s*(year|yr|annum|annual|month|mo)?/i);
    let currency = 'USD';
    let low = this.settings.salaryFallbackUsdYear;
    let perMonth = false;
    if (m) {
      currency = { $: 'USD', '€': 'EUR', '£': 'GBP' }[m[1]] || m[1].toUpperCase();
      low = parseFloat(m[2].replace(/,/g, '')) * (m[3] ? 1000 : 1);
      perMonth = /^mo/i.test(m[6] || '') || (!m[6] && low < 20000);
    }
    const askMonth = /month/.test(label);
    const askYear = /year|annual|annum|per year/.test(label);
    let value = low;
    if (askMonth && !perMonth) value = Math.round(low / 12);
    if ((askYear || !askMonth) && perMonth) value = low * 12;
    const unit = askMonth || (perMonth && !askYear) ? 'per month' : 'per year';
    const asked = label.match(/\b(usd|eur|gbp|inr)\b/i)?.[1]?.toUpperCase();
    if (numberOnly) return String(Math.round(value));
    return `${asked || currency} ${Math.round(value).toLocaleString('en-US')} ${unit}`;
  }

  private fieldType(f: FormField): FieldType {
    if (f.type === 'yesno') return 'radio';
    if (f.type === 'checkbox-group') return 'checkbox';
    if (['email', 'tel', 'url'].includes(f.type)) return 'text';
    return f.type as FieldType;
  }

  // ---------------------------------------------------------------- job + resume

  /** The job row and its application (master resume re-ordered for this job, as the local judge builds it). */
  private async prepare(r: ExternalRecord, lead: WhatsAppLead | undefined, jd: string, ats: Ats): Promise<{ job: Job; application: Application }> {
    let job = r.jobId ? await this.jobRepo.findOne({ where: { id: r.jobId } }) : await this.jobRepo.findOne({ where: { url: r.url } });
    if (!job) {
      job = this.jobRepo.create({
        url: r.url,
        applyUrl: r.finalUrl || r.url,
        platform: ats.kind === 'wellfound' ? JobPlatform.WELLFOUND : JobPlatform.OTHER,
        source: 'whatsapp',
        title: r.title,
        company: r.company || 'Unknown Company',
        location: lead?.location || '',
        jdText: jd,
        isEasyApply: false,
        preScoreReasons: [`Posted in WhatsApp group ${lead?.chatName || ''}; applied on ${ats.board}`],
      });
      job = await this.jobRepo.save(job);
    } else if ((job.jdText || '').length < jd.length) {
      job.jdText = jd;
      job = await this.jobRepo.save(job);
    }
    r.jobId = job.id;
    let application = await this.appRepo.findOne({ where: { jobId: job.id }, relations: ['job'] });
    if (!application?.resumePath || !fs.existsSync(application.resumePath)) {
      const { text } = await this.master.getMasterResumeText();
      const profile = buildProfile(parseMasterResume(text), text);
      const cov = analyseJob(profile, job.title, job.jdText);
      const fit = fitScore(cov, job.title, this.judge.minExperience(job));
      const resume = retarget(profile.resume, `${job.title}\n${job.jdText}`, (t) => relevance(t, cov, profile));
      const res = await this.assessment.submitAssessment(
        job.id,
        {
          score: Math.max(fit.score, 41),
          verdict: 'apply',
          summary: `WhatsApp job post (${lead?.summary || 'in scope'}); ${cov.mustMatched} of ${cov.mustTotal} required tools covered. Resume = the master's own content, re-ordered so the job's tools lead.`,
          reasons: fit.parts,
          matchedSkills: cov.matched.map((m) => m.term),
          gaps: [...fit.missingHard, ...fit.missingSoft],
          redFlags: [],
          coverage: { ...cov, score: fit.score, parts: fit.parts, missingSoft: fit.missingSoft, missingHard: fit.missingHard, central: fit.central },
          resumeVariant: 'Master (re-ordered)',
          resume,
          screeningAnswers: [],
        },
        'local-rules',
      );
      application = res.application;
      this.touch(r, `Resume built (${path.basename(application.resumePath || '')}), rule score ${fit.score}`);
    }
    r.applicationId = application.id;
    if (!application.resumePath) throw new Error('The resume PDF could not be built');
    return { job, application };
  }

  /** The job description: the posting page text (before the form opens) plus the WhatsApp post. */
  private async postingText(page: Page, lead: WhatsAppLead | undefined): Promise<string> {
    const body = await page
      .evaluate(() => {
        const main = document.querySelector('main, [class*="job-description" i], [class*="posting" i], article') || document.body;
        return ((main as HTMLElement).innerText || '').replace(/\n{3,}/g, '\n\n').trim();
      })
      .catch(() => '');
    return `${body.slice(0, 9000)}\n\n--- WhatsApp post ---\n${lead?.text || ''}`.trim();
  }

  // ---------------------------------------------------------------- browser

  private async newPage(): Promise<Page> {
    const cdp = (this.settingsService.getRaw().hirist?.cdpUrl || 'http://127.0.0.1:9222').replace(/\/$/, '');
    if (!this.browser || !this.browser.isConnected()) {
      const up = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
      if (!up) throw new Error(`AutoApply Chrome is not running at ${cdp} (scripts/start-chrome.ps1)`);
      try {
        this.browser = await chromium.connectOverCDP(cdp, { timeout: 20000 });
      } catch {
        // Attaching waits on every tab; one frozen tab (seen 2026-10-31: the Hirist feed) blocks all clients.
        const closed = await this.closeFrozenTabs(cdp);
        if (!closed.length) throw new Error(`Could not attach to the AutoApply Chrome at ${cdp} (no frozen tab found)`);
        this.logger.warn(`Closed frozen tab(s) in the AutoApply Chrome: ${closed.join(', ')}`);
        this.browser = await chromium.connectOverCDP(cdp, { timeout: 20000 });
      }
      this.browser.on('disconnected', () => (this.browser = null));
    }
    const ctx = this.browser.contexts()[0];
    if (!ctx) throw new Error('AutoApply Chrome has no window open');
    return ctx.newPage();
  }

  /** Ping every tab over its own DevTools socket; close the ones that do not answer in 5 s (a Hirist tab is reopened). */
  private async closeFrozenTabs(cdp: string): Promise<string[]> {
    const targets: { id: string; type: string; url: string; webSocketDebuggerUrl?: string }[] = await fetch(`${cdp}/json/list`)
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
      await fetch(`${cdp}/json/close/${t.id}`).catch(() => undefined);
      closed.push(t.url.slice(0, 80));
      if (/hirist\.(tech|com)/.test(t.url)) await fetch(`${cdp}/json/new?https://www.hirist.tech/jobfeed`, { method: 'PUT' }).catch(() => undefined);
    }
    return closed;
  }

  private async settle(page: Page) {
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
    // Cloudflare's "Just a moment..." interstitial clears by itself in a real browser.
    for (let i = 0; i < 10 && /just a moment|checking your browser/i.test(await page.title().catch(() => '')); i++) await sleep(2000);
    await sleep(1500);
  }

  private async loginWall(page: Page): Promise<boolean> {
    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 4000);
    const loggedOut = await page.locator('a:visible, button:visible').filter({ hasText: /^\s*(log ?in|sign ?in)\s*$/i }).count();
    return loggedOut > 0 || /log in to apply|sign in to apply|create an account to apply/i.test(body);
  }

  private async shot(page: Page, r: ExternalRecord, full = false): Promise<string | undefined> {
    try {
      fs.mkdirSync(this.shotDir, { recursive: true });
      const file = path.join(this.shotDir, `${r.leadId.replace(/[^a-z0-9]/gi, '').slice(0, 24)}-${Date.now()}.png`);
      await page.screenshot({ path: file, fullPage: full });
      return file;
    } catch {
      return undefined;
    }
  }

  // ---------------------------------------------------------------- bookkeeping

  private sessionActive(): boolean {
    try {
      // Lazy lookup (no module import): the session service gates background work to the 3-hourly windows.
      const { SessionService } = require('../session/session.service');
      return !!this.moduleRef.get(SessionService, { strict: false })?.isActive;
    } catch {
      return false;
    }
  }

  private appliedToday(): number {
    const today = new Date().toDateString();
    return Object.values(this.records).filter((r) => r.status === 'applied' && r.appliedAt && new Date(r.appliedAt).toDateString() === today).length;
  }

  private rec(leadId: string): ExternalRecord {
    this.queueFromLeads();
    const r = this.records[leadId];
    if (!r) throw new Error('No external application for this job post');
    return r;
  }

  private touch(r: ExternalRecord, line: string) {
    r.updatedAt = new Date().toISOString();
    r.trace = [...r.trace, `${new Date().toLocaleTimeString()} ${line}`].slice(-40);
    this.save();
    this.emit();
  }

  private emit() {
    this.eventsGateway.server?.emit('external-apply:update', { busy: this.busy });
  }

  private save() {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ settings: this.settings, records: this.records }, null, 1));
    fs.renameSync(tmp, this.storePath);
  }
}
