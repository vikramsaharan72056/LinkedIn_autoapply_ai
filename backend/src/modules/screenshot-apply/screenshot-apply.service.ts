import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { AssessmentStatus, Job } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { WhatsAppService, SelfShare } from '../whatsapp/whatsapp.service';
import { LinkedInJobsService } from '../linkedin/linkedin-jobs.service';
import { BrowserService } from '../browser/browser.service';
import { AiService } from '../ai/ai.service';
import { AlertService } from '../alerts/alert.service';
import { AssessmentService } from '../assessment/assessment.service';
import { LocalJudgeService } from '../local-judge/local-judge.service';
import { EasyApplyService, LINKEDIN_BLOCKED } from '../easy-apply/easy-apply.service';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { OutreachService } from '../outreach/outreach.service';
import { EXTRACT_SYSTEM, SharedJob, bestMatch, companyMatches, contactEmails, isFeedPost, extractPrompt, fixOcrTitle, heuristicParse, jobSignals, linkedinJobIdFrom, looksLikeJob, platformOf, searchUrl } from './screenshot-parse';

export type ShareStatus =
  | 'reading'
  | 'finding'
  | 'queued'
  | 'applying'
  | 'applied'
  | 'held'
  | 'failed'
  | 'closed'
  | 'already_applied'
  | 'not_easy_apply'
  | 'not_found'
  | 'unsupported'
  | 'feed_post'
  | 'wrong_match'
  | 'ignored'
  | 'error';

export interface ShareRequest {
  id: string;
  messageId: string;
  receivedAt: string;
  updatedAt: string;
  status: ShareStatus;
  message: string;
  imagePath?: string;
  ocrText?: string;
  extracted?: SharedJob;
  jobId?: string;
  linkedinJobId?: string;
  title?: string;
  company?: string;
  /** Where it came from: the WhatsApp self-chat, the phone app's screenshot watcher, or a test from the board. */
  source?: ShareSource;
}

export type ShareSource = 'whatsapp' | 'phone' | 'manual';

/** Final outcomes; each one goes back to the owner as an alert ('ignored' is final but silent). */
const DONE: ShareStatus[] = ['applied', 'held', 'failed', 'closed', 'already_applied', 'not_easy_apply', 'not_found', 'unsupported', 'feed_post', 'wrong_match', 'error'];

/**
 * Owner rule 2026-12-28: the owner WhatsApps a job screenshot (or a LinkedIn job link) to his own chat; the system
 * reads it on this machine (Tesseract OCR + the local model), finds the job on LinkedIn, and applies with NO judging:
 * the job is flagged ownerShared, which every gate (local judge, Autopilot, drain) lets through. Only facts stop it:
 * closed, already applied, not Easy Apply, not found. Every outcome goes back to the owner as an alert.
 */
@Injectable()
export class ScreenshotApplyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScreenshotApplyService.name);
  private readonly dataDir = path.resolve(process.cwd(), 'data');
  private readonly storePath = path.join(this.dataDir, 'screenshot-apply.json');
  private readonly imageDir = path.join(this.dataDir, 'shared-screenshots');
  private requests: ShareRequest[] = [];
  private queue: Promise<void> = Promise.resolve();
  private ocrWorker: any = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private driving = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly whatsapp: WhatsAppService,
    private readonly linkedInJobs: LinkedInJobsService,
    private readonly browser: BrowserService,
    private readonly ai: AiService,
    private readonly alerts: AlertService,
    private readonly assessment: AssessmentService,
    private readonly localJudge: LocalJudgeService,
    private readonly easyApply: EasyApplyService,
    private readonly settings: SettingsService,
    private readonly events: EventsGateway,
    private readonly outreach: OutreachService,
  ) {}

  onModuleInit() {
    try {
      this.requests = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
    } catch {
      this.requests = [];
    }
    this.whatsapp.onSelfShare((s) => this.enqueue(s, 'whatsapp'));
    // Drive each queued share (judge -> apply) every minute until it is applied or stopped, then tell the owner.
    // Shares still open after a restart pick up from where they were.
    this.watchTimer = setInterval(() => this.drive(), 60_000);
  }

  async onModuleDestroy() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    await this.ocrWorker?.terminate().catch(() => undefined);
  }

  list(): ShareRequest[] {
    return [...this.requests].reverse().map(({ ocrText, ...r }) => ({ ...r, ocrText: ocrText?.slice(0, 600) }));
  }

  /**
   * Same path as a WhatsApp share: base64 image and/or text with a link. The phone app's screenshot watcher sends
   * source 'phone' with its own clientId, so a retried upload is never handled twice.
   */
  submit(body: { imageBase64?: string; text?: string; source?: ShareSource; clientId?: string }): ShareRequest {
    const image = body.imageBase64 ? Buffer.from(body.imageBase64.replace(/^data:image\/\w+;base64,/, ''), 'base64') : null;
    const source: ShareSource = body.source === 'phone' ? 'phone' : 'manual';
    const clientId = String(body.clientId || '').replace(/[^\w.:-]/g, '').slice(0, 80);
    const id = clientId ? `${source}-${clientId}` : `${source}-${Date.now().toString(36)}`;
    return this.enqueue({ id, at: Math.floor(Date.now() / 1000), text: body.text || '', image }, source);
  }

  retry(id: string): ShareRequest {
    const r = this.requests.find((x) => x.id === id);
    if (!r) throw new Error('No such share');
    const image = r.imagePath && fs.existsSync(r.imagePath) ? fs.readFileSync(r.imagePath) : null;
    // The screenshot is read again when it exists: a stored LinkedIn id may be a wrong match (IndiaNIC, 2026-12-28).
    const text = image ? '' : r.linkedinJobId ? `https://www.linkedin.com/jobs/view/${r.linkedinJobId}/` : r.ocrText || '';
    return this.enqueue({ id: `${r.messageId}-retry-${Date.now().toString(36)}`, at: Math.floor(Date.now() / 1000), text, image }, r.source || 'manual');
  }

  // ------------------------------------------------------------------ pipeline

  private enqueue(s: SelfShare, source: ShareSource): ShareRequest {
    const known = this.requests.find((r) => r.messageId === s.id);
    if (known) return known;
    const now = new Date().toISOString();
    const req: ShareRequest = { id: `share-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, messageId: s.id, source, receivedAt: now, updatedAt: now, status: 'reading', message: 'Reading the screenshot' };
    if (s.image) {
      fs.mkdirSync(this.imageDir, { recursive: true });
      req.imagePath = path.join(this.imageDir, `${req.id}.jpg`);
      fs.writeFileSync(req.imagePath, s.image);
    }
    this.requests.push(req);
    this.requests = this.requests.slice(-300);
    this.save();
    // One share at a time: they all need the same LinkedIn view.
    this.queue = this.queue.then(() => this.process(req, s)).catch((e) => this.logger.warn(`Share ${req.id}: ${e.message}`));
    return req;
  }

  private async process(req: ShareRequest, s: SelfShare) {
    try {
      // 1. What job is it? A LinkedIn link wins; otherwise read the screenshot.
      let linkedinJobId = linkedinJobIdFrom(s.text);
      let want: SharedJob | null = null;
      if (!linkedinJobId && s.image) {
        const text = await this.ocr(s.image);
        linkedinJobId = linkedinJobIdFrom(text);
        // Owner rule 2026-12-28: first decide whether the picture is a job posting at all. If not, it is discarded:
        // the image and its text are deleted at once and only an "ignored" line (no content) is kept.
        if (!linkedinJobId && jobSignals(text) === 0) return this.discard(req, 0, null);
        want = await this.extract(text);
        if (!looksLikeJob(text, want.isJobPosting ?? null)) return this.discard(req, jobSignals(text), want.isJobPosting ?? null);
        req.ocrText = text;
        req.extracted = want;
        if (want.platform !== 'linkedin' && want.platform !== 'unknown') {
          return this.finish(req, 'unsupported', `The screenshot is from ${want.platform}. Only LinkedIn jobs are applied from screenshots for now. Job: ${want.title || '?'} at ${want.company || '?'}.`);
        }
        // Owner rule 2026-12-28 (IndiaNIC mix-up): a feed post is not a job page. It is never matched against LinkedIn
        // job search (a lookalike job at another company would be applied to); the owner gets the post's contact.
        if (!linkedinJobId && isFeedPost(text)) {
          const mails = contactEmails(text);
          const what = `This is a LinkedIn feed post, not a job page${want.title ? ` ("${want.title}"${want.company ? ` at ${want.company}` : ''})` : ''}, so nothing was searched or applied.`;
          if (!mails.length) return this.finish(req, 'feed_post', `${what} Open the post and use its own apply link or contact.`);
          // Owner request 2026-12-28: the system drafts the application email itself (HR messages builder); it waits
          // on the board for the owner's Send.
          let drafted = '';
          try {
            const rec = await this.outreach.draftPostEmail({ to: mails[0], title: want.title, company: want.company, postText: text }, (jobId) => this.localJudge.tailorShared(jobId));
            const tailored = (rec.email?.attachments || []).some((f) => !/Master_Resume/i.test(f));
            const resumeWord = tailored ? 'a resume tailored to this post' : 'your master resume (the tailored one could not be built)';
            drafted =
              rec.email?.status === 'sent'
                ? ` An application email to ${mails[0]} with ${resumeWord} was sent.`
                : rec.status === 'skipped'
                  ? ` The email to ${mails[0]} was already handled (dismissed or sent by hand), so nothing was sent again.`
                  : ` An application email to ${mails[0]} with ${resumeWord} is drafted on the board (HR messages); ${rec.email?.error ? `sending it automatically failed (${rec.email.error})` : 'this address was emailed or handled before, so it was not sent again automatically'}; press Send there if it should go.`;
          } catch (e: any) {
            drafted = ` It asks for resumes by email: ${mails.join(', ')} (drafting the email failed: ${String(e?.message || e).slice(0, 100)}).`;
          }
          return this.finish(req, 'feed_post', `${what}${drafted}`);
        }
        if (!linkedinJobId && (!want.title || !want.company)) {
          return this.finish(req, 'not_found', `Could not read the job title and company from the screenshot (read: "${want.title || '-'}" at "${want.company || '-'}"). Try a screenshot that shows the top of the job page.`);
        }
      } else if (!linkedinJobId) {
        return this.finish(req, 'not_found', 'The message has no screenshot and no LinkedIn job link.');
      }
      if (want) {
        req.title = want.title;
        req.company = want.company;
      }
      this.update(req, 'finding', want ? `Searching LinkedIn for ${want.title} at ${want.company}` : `Opening LinkedIn job ${linkedinJobId}`);

      // 2. Find and capture it on LinkedIn (holding the view; scans yield to us).
      await this.browser.acquireWithPriority('screenshot-apply', 180_000);
      let job: Job;
      try {
        if (!linkedinJobId && want) {
          const found = await this.findOnLinkedIn(want);
          if (!found) {
            return this.finish(req, 'not_found', `Could not find "${want.title}" at ${want.company}${want.location ? ` (${want.location})` : ''} on LinkedIn search. It may be closed or listed under another title.`);
          }
          linkedinJobId = found;
        }
        job = await this.linkedInJobs.captureById(linkedinJobId!);
      } finally {
        this.browser.release('screenshot-apply');
      }
      req.jobId = job.id;
      req.linkedinJobId = job.linkedinJobId;
      req.title = job.title;
      req.company = job.company;
      const label = `${job.title} at ${job.company}`;
      // Owner rule 2026-12-28: before anything is done with a job found by search, its company must match the
      // screenshot's (distinctive words, not "Infotech"). Otherwise it is another company's job: stop and say so.
      if (want?.company && !companyMatches(want.company, job.company)) {
        return this.finish(req, 'wrong_match', `LinkedIn search returned ${label}, but the screenshot shows ${want.company}. That is a different company, so nothing was applied.`);
      }

      // 3. Facts only (owner rule: no judging). Closed / already applied / not Easy Apply go back to the owner.
      if (job.isClosed) return this.finish(req, 'closed', `${label}: the posting is closed (no longer accepting applications).`);
      const applied = await this.appRepo.findOne({ where: { job: { id: job.id }, status: ApplicationStatus.APPLIED } as any });
      if (job.alreadyApplied || applied) return this.finish(req, 'already_applied', `${label}: you have already applied to this job.`);
      if (!job.isEasyApply) {
        return this.finish(req, 'not_easy_apply', `${label} is not Easy Apply; apply on the company's site: ${job.applyUrl || job.url}`);
      }

      // 4. Mark as shared by the owner and put it at the front: judged at once (always "apply"), then applied.
      job.ownerShared = true;
      job.assessPriority = 1000;
      job.filterReason = null as any;
      job.preScoreReasons = ['Owner pick (shared screenshot)', ...(job.preScoreReasons || []).filter((r) => !/^Owner pick/.test(r))];
      await this.jobRepo.save(job);
      await this.assessment.queueForAssessment([job.id]);
      this.update(req, 'queued', `${label}: found on LinkedIn, building the resume and applying`);
      setTimeout(() => this.drive(), 1000);
    } catch (err: any) {
      this.finish(req, 'error', `Could not handle the shared job: ${String(err?.message || err).slice(0, 200)}`);
    }
  }

  /** Not a job posting: delete the picture and everything read from it; keep a content-free "ignored" line. */
  private discard(req: ShareRequest, signals: number, modelSaysJob: boolean | null) {
    if (req.imagePath) fs.rmSync(req.imagePath, { force: true });
    delete req.imagePath;
    delete req.ocrText;
    delete req.extracted;
    this.finish(req, 'ignored', `Not a job posting (${signals} job sign${signals === 1 ? '' : 's'}${modelSaysJob === false ? ', local model: no' : ''}); the image and its text were deleted.`);
  }

  /**
   * Move every queued share one step on, without waiting for a session: judge it (shared jobs always get "apply"),
   * then apply it directly. The daily cap and the score rules do not apply (owner rule: his picks are never judged);
   * the answer guard rails still do, so a form question with no confident answer holds it for his review.
   */
  private async drive() {
    if (this.driving) return;
    this.driving = true;
    try {
      for (const r of this.requests.filter((x) => (x.status === 'queued' || x.status === 'applying') && x.jobId)) {
        await this.step(r).catch((e) => this.logger.warn(`Share ${r.id}: ${e.message}`));
      }
    } finally {
      this.driving = false;
    }
  }

  private async step(r: ShareRequest) {
    const job = await this.jobRepo.findOne({ where: { id: r.jobId } });
    const label = `${r.title} at ${r.company}`;
    if (!job) return this.finish(r, 'error', `${label}: the job record is gone.`);
    const app = await this.appRepo.findOne({ where: { job: { id: job.id } } as any, order: { updatedAt: 'DESC' } as any });

    if (app?.status === ApplicationStatus.APPLIED || (job.alreadyApplied && app?.status !== ApplicationStatus.SKIPPED)) {
      return this.finish(r, 'applied', `Applied: ${label} (shared by you).`);
    }
    if (Date.now() - new Date(r.receivedAt).getTime() > 6 * 3600_000) {
      return this.finish(r, 'failed', `${label} is still not applied 6 hours after you shared it (${r.message}). Check the Apply page.`);
    }

    // 1. Not judged yet: run the local judge now (shared jobs go first: assessPriority 1000).
    if (job.assessmentStatus === AssessmentStatus.PENDING) {
      await this.localJudge.run({ limit: 5 });
      return;
    }
    if (job.assessmentStatus === AssessmentStatus.NONE) {
      if (/Awaiting details/i.test(job.filterReason || '')) {
        return this.finish(r, 'failed', `${label}: LinkedIn showed no job description, so no resume could be built. Open the job once in the AutoApply Chrome and share it again.`);
      }
      await this.assessment.queueForAssessment([job.id]);
      return;
    }
    if (job.assessmentStatus === AssessmentStatus.SKIPPED) {
      if (job.isClosed) return this.finish(r, 'closed', `${label}: the posting is closed.`);
      if (job.alreadyApplied) return this.finish(r, 'already_applied', `${label}: you have already applied to this job.`);
      return this.finish(r, 'failed', `${label} was dropped: ${job.filterReason || 'unknown reason'}.`);
    }

    // 2. Judged: apply, or report what the apply engine said.
    if (!app) return;
    if (app.status === ApplicationStatus.SKIPPED) {
      if (job.isClosed) return this.finish(r, 'closed', `${label}: the posting is closed (found while applying).`);
      if (job.alreadyApplied) return this.finish(r, 'already_applied', `${label}: LinkedIn shows you already applied.`);
      return this.finish(r, 'failed', `${label} was skipped: ${String(app.notes || '').slice(0, 160)}`);
    }
    if (app.status === ApplicationStatus.FAILED) {
      return this.finish(r, 'failed', `Could not apply to ${label}: ${String(app.notes || 'the apply engine failed').slice(0, 160)}`);
    }
    if (app.status === ApplicationStatus.AWAITING_CONFIRMATION) {
      return this.finish(r, 'held', `${label}: the form asked something without a confident answer, so it waits for you on the Apply page.`);
    }
    if (app.status === ApplicationStatus.APPLYING) return;
    if (app.status !== ApplicationStatus.ASSESSED) return;
    if (app.resumeCheck && app.resumeCheck.ok === false) {
      return this.finish(r, 'failed', `${label}: the tailored resume failed its PDF check (${(app.resumeCheck.problems || []).join('; ')}).`);
    }
    if (this.easyApply.getState().running) {
      if (r.message.indexOf('Waiting for') !== 0) this.update(r, 'queued', `Waiting for the application in progress to finish, then ${label}`);
      return;
    }
    if (!app.resumeVerifiedAt) {
      // Shared jobs are never held for the resume check: the resume is the master's own content, re-ordered.
      app.resumeVerifiedAt = new Date();
      app.notes = `${app.notes ? `${app.notes}\n` : ''}Shared by the owner: resume (master content, re-ordered) accepted without a manual check.`;
      await this.appRepo.save(app);
    }
    this.update(r, 'applying', `Applying to ${label}`);
    const allowLowConfidence = !!this.settings.getRaw().autopilot?.allowLowConfidenceAnswers;
    const res = await this.easyApply.apply(app.id, { autoSubmit: true, allowLowConfidence }).catch((e: any) => ({ success: false, error: String(e?.message || e) }) as any);
    if (res.success) return this.finish(r, 'applied', `Applied: ${label} (shared by you).`);
    if (res.error === LINKEDIN_BLOCKED) {
      // The job is not at fault: it stays queued and goes ahead once the sign-in / security check is cleared.
      return this.update(r, 'queued', `${label}: waiting for you to clear the LinkedIn sign-in or security check`);
    }
    if (/in progress/i.test(res.error || '')) return this.update(r, 'queued', `Waiting for the application in progress to finish, then ${label}`);
    // Anything else: the next step() reads the application status the engine left (failed / skipped / held).
    if (res.status === ApplicationStatus.ASSESSED) {
      return this.finish(r, 'failed', `Could not apply to ${label}: ${String(res.error || 'unknown').slice(0, 160)}`);
    }
  }

  private async findOnLinkedIn(want: SharedJob): Promise<string | null> {
    for (const mode of ['title+company', 'title'] as const) {
      const cards = await this.linkedInJobs.searchCards(searchUrl(want, mode));
      const best = bestMatch(want, cards);
      if (best) {
        if (best.tie.length) this.logger.log(`Share: ${best.tie.length + 1} equal matches for ${want.title} at ${want.company}; taking the first (${best.card.location})`);
        return best.card.linkedinJobId;
      }
    }
    return null;
  }

  private async ocr(image: Buffer): Promise<string> {
    if (!this.ocrWorker) {
      // Local OCR (Tesseract). The English model is fetched once and cached under data/tesseract.
      const { createWorker } = require('tesseract.js');
      const cachePath = path.join(this.dataDir, 'tesseract');
      fs.mkdirSync(cachePath, { recursive: true });
      this.ocrWorker = await createWorker('eng', 1, { cachePath, errorHandler: () => undefined }); // the rejected recognize() is handled below; without a handler tesseract also throws it uncaught
    }
    // A file the OCR cannot decode (not a PNG/JPEG, e.g. WebP or a broken download) reads as no text, so it is discarded as "not a job".
    const { data } = await this.ocrWorker.recognize(image).catch((e: any) => {
      this.logger.warn(`Share OCR: could not read the image (${String(e?.message || e).slice(0, 120)})`);
      return { data: null };
    });
    return String(data?.text || '').trim();
  }

  /** Title / company / location from the OCR text: the local model first, the layout rules as a fallback. */
  private async extract(ocrText: string): Promise<SharedJob> {
    const rules = heuristicParse(ocrText);
    try {
      const out = await this.ai.completeJson<Partial<SharedJob>>(extractPrompt(ocrText), { system: EXTRACT_SYSTEM, maxTokens: 300, temperature: 0 });
      const clean = (v: any) => String(v || '').replace(/\s+/g, ' ').trim();
      // The model may only report what the OCR text contains (never an invented company or title).
      // (Checked against the text with the OCR "Al" -> "AI" slip fixed too, so a model that corrects it still counts.)
      const seen = `${ocrText}\n${fixOcrTitle(ocrText)}`.toLowerCase().replace(/\s+/g, ' ');
      const present = (v: string) => !!v && seen.includes(v.toLowerCase().slice(0, 12));
      const title = present(clean(out.title)) ? fixOcrTitle(clean(out.title)) : rules.title;
      const company = present(clean(out.company)) ? clean(out.company) : rules.company;
      const location = present(clean(out.location)) ? clean(out.location) : rules.location;
      const p = String(out.platform || '').toLowerCase();
      const platform = rules.platform !== 'unknown' ? rules.platform : ((['linkedin', 'hirist', 'naukri', 'indeed', 'wellfound', 'cutshort', 'instahyre'].includes(p) ? p : platformOf(ocrText)) as SharedJob['platform']);
      const isJobPosting = typeof out.isJobPosting === 'boolean' ? out.isJobPosting : /^(true|yes)$/i.test(String(out.isJobPosting ?? '')) ? true : /^(false|no)$/i.test(String(out.isJobPosting ?? '')) ? false : null;
      return { platform, title, company, location, linkedinJobId: rules.linkedinJobId, isJobPosting };
    } catch (e: any) {
      this.logger.warn(`Share extract: local model failed (${e.message}); using the layout rules`);
      return rules;
    }
  }

  // ------------------------------------------------------------------ bookkeeping

  private update(req: ShareRequest, status: ShareStatus, message: string) {
    req.status = status;
    req.message = message;
    req.updatedAt = new Date().toISOString();
    this.logger.log(`Share ${req.id}: ${status}: ${message}`);
    this.events.server?.emit('share:update', req);
    this.save();
  }

  private finish(req: ShareRequest, status: ShareStatus, message: string) {
    this.update(req, status, message);
    if (DONE.includes(status)) this.alerts.raise('info', `Shared job: ${message}`, { repeat: 1 });
  }

  private save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.requests, null, 1));
    fs.renameSync(tmp, this.storePath);
  }
}
