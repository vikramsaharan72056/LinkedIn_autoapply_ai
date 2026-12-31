import { Injectable, Logger } from '@nestjs/common';
import { levelProblem } from '../autopilot/level-guard';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { EventsGateway } from '../../gateways/events.gateway';
import { AssessmentService } from '../assessment/assessment.service';
import { MasterResumeService } from '../assessment/master-resume.service';
import { parseMasterResume } from '../assessment/master-resume-json';
import { TailoredResume } from '../assessment/assessment.types';
import { HiristJudgeService } from '../hirist-judge/hirist-judge.service';
import { AiService } from '../ai/ai.service';
import { SettingsService } from '../settings/settings.service';
import { retarget } from './retarget';
import { fitScore, FitScore } from './fit-score';
import { abroadProblem } from './remote-abroad';
import { analyseJob, buildProfile, JdCoverage, MasterProfile, relevance } from './jd-analysis';
import { checkVariant, DEFAULT_VARIANTS, pickVariant, SummaryVariant } from './summary-variants';

export interface LocalJudgeSettings {
  /** Judge LinkedIn jobs on this laptop instead of Claude Desktop (owner rule 2026-10-31). */
  enabled: boolean;
  /** Drop a job whose stated minimum experience is this many years or more (0 = off). */
  maxMinExperience: number;
  /** Rule-built resumes are the master's own bullets reordered, so they count as verified (owner choice 2026-10-31). */
  autoVerifyResume: boolean;
  /** Ask the local model for the ~100-word HR message (falls back to the outreach template when it is down). */
  hrMessageFromModel: boolean;
  /** Jobs judged per run, so a drain tick stays short. */
  batchSize: number;
  /** Rule score needed for verdict "apply" (fit-score.ts scale); below it the job is "maybe" and the drain drops it. */
  minScoreToApply: number;
}

const DEFAULTS: LocalJudgeSettings = { enabled: true, maxMinExperience: 5, autoVerifyResume: true, hrMessageFromModel: true, batchSize: 15, minScoreToApply: 70 };

export interface LocalJudgeResult {
  judged: number;
  apply: number;
  maybe: number;
  dropped: number;
  deferred: number;
  examples: { title: string; company: string; verdict: string; score: number; why: string }[];
  at: string;
}

/**
 * The LinkedIn judge that replaces Claude Desktop (owner rule 2026-10-31: everything runs on this laptop).
 * Rules decide (the Hirist judge's scope families, excluded stacks and experience floor), the resume is the
 * master's own content re-ordered for the job's keywords (nothing written, nothing invented), and the result
 * goes through the same submitAssessment path as a Claude assessment, so every downstream gate still applies.
 */
@Injectable()
export class LocalJudgeService {
  private readonly logger = new Logger(LocalJudgeService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'local-judge.json');
  private settings: LocalJudgeSettings | null = null;
  private running = false;
  lastRun: LocalJudgeResult | null = null;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly eventsGateway: EventsGateway,
    private readonly assessment: AssessmentService,
    private readonly master: MasterResumeService,
    private readonly rules: HiristJudgeService,
    private readonly ai: AiService,
    private readonly settingsService: SettingsService,
  ) {}

  get(): LocalJudgeSettings {
    if (this.settings) return this.settings;
    let saved: Partial<LocalJudgeSettings> = {};
    try {
      if (fs.existsSync(this.storePath)) saved = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
    } catch {
      saved = {};
    }
    this.settings = { ...DEFAULTS, ...saved };
    return this.settings;
  }

  get enabled(): boolean {
    return this.get().enabled;
  }

  update(partial: Partial<LocalJudgeSettings>): LocalJudgeSettings {
    const cur = this.get();
    const next: LocalJudgeSettings = {
      enabled: partial.enabled !== undefined ? !!partial.enabled : cur.enabled,
      maxMinExperience: Number.isFinite(partial.maxMinExperience) ? Math.max(0, Math.round(partial.maxMinExperience!)) : cur.maxMinExperience,
      autoVerifyResume: partial.autoVerifyResume !== undefined ? !!partial.autoVerifyResume : cur.autoVerifyResume,
      hrMessageFromModel: partial.hrMessageFromModel !== undefined ? !!partial.hrMessageFromModel : cur.hrMessageFromModel,
      batchSize: Number.isFinite(partial.batchSize) ? Math.max(1, Math.min(100, Math.round(partial.batchSize!))) : cur.batchSize,
      minScoreToApply: Number.isFinite(partial.minScoreToApply) ? Math.max(0, Math.min(95, Math.round(partial.minScoreToApply!))) : cur.minScoreToApply,
    };
    this.settings = next;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(this.storePath, JSON.stringify(next, null, 2));
    } catch (err: any) {
      this.logger.warn(`Could not save the local judge settings: ${err.message}`);
    }
    return next;
  }

  async status(): Promise<Record<string, any>> {
    const waiting = await this.jobRepo.count({ where: { platform: JobPlatform.LINKEDIN, assessmentStatus: AssessmentStatus.PENDING } });
    const judged = await this.jobRepo.count({ where: { platform: JobPlatform.LINKEDIN, assessedBy: 'local-rules' } });
    return { ...this.get(), waiting, judged, running: this.running, lastRun: this.lastRun, model: await this.ai.localStatus() };
  }

  /** "5+ years", "minimum 5 years", "at least 5 years", "5-8 years": the smallest number of years the posting asks for. */
  minExperience(job: Job): number | null {
    const range = this.rules.minExperience(job);
    if (range !== null) return range;
    const text = `${job.title || ''}\n${job.jdText || ''}`;
    const pats = [
      /(\d{1,2})\s*\+\s*(?:yrs?|years?)/i,
      /(?:minimum|min\.?|at least|atleast)\s*(?:of\s*)?(\d{1,2})\s*(?:yrs?|years?)/i,
      /(\d{1,2})\s*(?:or more|and above)\s*(?:yrs?|years?)/i,
    ];
    let best: number | null = null;
    for (const re of pats) {
      const m = text.match(re);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > 0 && n < 30 && (best === null || n < best)) best = n;
      }
    }
    return best;
  }

  private readonly variantsPath = path.resolve(process.cwd(), 'data', 'summary-variants.json');

  /** The headline + summary versions (data/summary-variants.json; the drafts until the owner edits one). */
  variants(): SummaryVariant[] {
    try {
      if (fs.existsSync(this.variantsPath)) return JSON.parse(fs.readFileSync(this.variantsPath, 'utf8'));
    } catch (err: any) {
      this.logger.warn(`Could not read the summary versions: ${err.message}`);
    }
    return DEFAULT_VARIANTS.map((v) => ({ ...v }));
  }

  /** The versions with the fact check for each and which jobs already judged would pick it. */
  async variantsReport(): Promise<{ variants: (SummaryVariant & { problems: string[]; wouldPick: number })[]; masterHeadline: string; masterSummary: string }> {
    const { text } = await this.master.getMasterResumeText();
    const profile = buildProfile(parseMasterResume(text), text);
    const list = this.variants();
    const jobs = await this.jobRepo.find({ where: { platform: JobPlatform.LINKEDIN, assessedBy: 'local-rules', assessmentVerdict: 'apply' } });
    const all = list.map((v) => ({ ...v, approved: true }));
    const counts: Record<string, number> = {};
    for (const job of jobs) {
      const pick = pickVariant(all, analyseJob(profile, job.title, job.jdText || ''));
      if (pick) counts[pick.variant.id] = (counts[pick.variant.id] || 0) + 1;
    }
    return {
      variants: list.map((v) => ({ ...v, problems: checkVariant(v, profile, text), wouldPick: counts[v.id] || 0 })),
      masterHeadline: profile.resume.headline,
      masterSummary: profile.resume.summary,
    };
  }

  /**
   * Save one version: an edit clears its approval; approving needs a clean fact check (only the master's tools and
   * numbers, a length that keeps two pages).
   */
  async saveVariant(id: string, patch: { headline?: string; summary?: string; approved?: boolean }): Promise<SummaryVariant> {
    const list = this.variants();
    const v = list.find((x) => x.id === id);
    if (!v) throw new Error(`No summary version "${id}"`);
    const edited = (patch.headline !== undefined && patch.headline.trim() !== v.headline) || (patch.summary !== undefined && patch.summary.trim() !== v.summary);
    if (patch.headline !== undefined) v.headline = patch.headline.trim();
    if (patch.summary !== undefined) v.summary = patch.summary.trim();
    if (edited) {
      v.approved = false;
      delete v.approvedAt;
    }
    if (patch.approved === true) {
      const { text } = await this.master.getMasterResumeText();
      const problems = checkVariant(v, buildProfile(parseMasterResume(text), text), text);
      if (problems.length) throw new Error(`Not approved: ${problems.join('; ')}`);
      v.approved = true;
      v.approvedAt = new Date().toISOString();
    } else if (patch.approved === false) {
      v.approved = false;
      delete v.approvedAt;
    }
    fs.mkdirSync(path.dirname(this.variantsPath), { recursive: true });
    fs.writeFileSync(this.variantsPath, JSON.stringify(list, null, 2));
    return v;
  }

  /** What the board shows for a job: the coverage report plus how the score was made up. */
  private report(cov: JdCoverage, fit: FitScore) {
    return { ...cov, score: fit.score, parts: fit.parts, missingSoft: fit.missingSoft, missingHard: fit.missingHard, central: fit.central };
  }

  /** The coverage report for one job without judging it (GET /local-judge/explain/:id). */
  async explain(jobId: string): Promise<Record<string, any>> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId);
    const job = isUuid ? await this.jobRepo.findOne({ where: { id: jobId } }) : null;
    if (!job) throw new Error('Job not found');
    const profile = await this.profile();
    const cov = analyseJob(profile, job.title, job.jdText || '');
    const pick = pickVariant(this.variants(), cov);
    return { title: job.title, company: job.company, ...this.report(cov, fitScore(cov, job.title, this.minExperience(job), job.jdText)), summaryVersion: pick ? pick.variant.label : 'Master' };
  }

  private async profile(): Promise<MasterProfile> {
    const { text } = await this.master.getMasterResumeText();
    return buildProfile(parseMasterResume(text), text);
  }

  /**
   * Add the coverage report to jobs the local judge already decided (verdicts and scores unchanged), so the board
   * can show it for applications sent before it existed.
   */
  async backfillCoverage(): Promise<{ updated: number }> {
    const profile = await this.profile();
    const jobs = await this.jobRepo.find({ where: { platform: JobPlatform.LINKEDIN, assessedBy: 'local-rules' } });
    let updated = 0;
    for (const job of jobs) {
      if (!job.assessment || (job.jdText || '').length <= 50 || job.assessment.coverage) continue;
      const cov = analyseJob(profile, job.title, job.jdText);
      job.assessment = { ...job.assessment, coverage: { ...this.report(cov, fitScore(cov, job.title, this.minExperience(job), job.jdText)), backfilled: true } };
      await this.jobRepo.save(job);
      updated++;
    }
    return { updated };
  }

  private async drop(job: Job, summary: string, result: LocalJudgeResult, coverage?: Record<string, any>) {
    job.assessmentStatus = AssessmentStatus.SKIPPED;
    job.assessmentScore = 0;
    job.assessmentVerdict = 'skip';
    job.assessedBy = 'local-rules';
    job.assessedAt = new Date();
    job.assessment = { score: 0, verdict: 'skip', summary, reasons: [summary], matchedSkills: [], gaps: [], source: 'local-rules', ...(coverage ? { coverage } : {}) };
    job.filterReason = `${summary} (${new Date().toLocaleString()})`;
    job.assessPriority = 0;
    await this.jobRepo.save(job);
    const app = await this.appRepo.findOne({ where: { jobId: job.id } });
    if (app && ![ApplicationStatus.APPLIED, ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION].includes(app.status)) {
      app.status = ApplicationStatus.SKIPPED;
      app.notes = job.filterReason;
      await this.appRepo.save(app);
    }
    result.dropped++;
    if (result.examples.length < 12) result.examples.push({ title: job.title, company: job.company, verdict: 'skip', score: 0, why: summary });
  }

  private async hrMessage(job: Job, resume: TailoredResume, matched: string[]): Promise<string> {
    if (!this.get().hrMessageFromModel || !this.ai.isLocal()) return '';
    const p = this.settingsService.getProfile();
    const roles = resume.experience.slice(0, 2).map((e) => `${e.role} (${e.duration}): ${e.bullets.slice(0, 2).join(' ')}`).join('\n');
    const prompt = `Write a LinkedIn message of about 90 words from the candidate to the recruiter, sent right after applying.
Facts you may use (use nothing else, invent nothing):
- Role applied for: ${job.title} at ${job.company}
- Skills the job asks for that the candidate has: ${matched.slice(0, 6).join(', ')}
- Recent work:
${roles}
- Notice period: ${p.noticePeriodDays ? `${p.noticePeriodDays} days` : 'short'}
Rules: start with "Hi," (no name), first person, plain words, no links, no em dashes, no flattery, do not name former employers or clients, end with one polite line inviting a conversation, then "Thanks," and the name ${p.fullName}. Never write placeholders in square brackets.
Return JSON {"message": "..."}`;
    try {
      const out = await this.ai.completeJson<{ message?: string }>(prompt, { maxTokens: 400, temperature: 0.4 });
      const msg = String(out?.message || '')
        .replace(/^(hi|hello|dear)\s*\[[^\]]*\],?/i, 'Hi,')
        .replace(/\[(candidate|your)[^\]]*name\]/gi, p.fullName)
        .trim();
      // Anything still in square brackets is a placeholder the model invented: use the outreach template instead.
      return msg.length > 60 && !/\[[^\]]+\]/.test(msg) ? msg : '';
    } catch (err: any) {
      this.logger.warn(`Local model HR message failed for ${job.company}: ${err.message}`);
      return '';
    }
  }

  /** Judge the LinkedIn jobs waiting in the (former Claude Desktop) queue: apply / maybe with a master-built resume, or drop. */
  async run(opts: { limit?: number } = {}): Promise<LocalJudgeResult> {
    const result: LocalJudgeResult = { judged: 0, apply: 0, maybe: 0, dropped: 0, deferred: 0, examples: [], at: new Date().toISOString() };
    if (this.running) return result;
    this.running = true;
    try {
      const s = this.get();
      const jobs = await this.jobRepo.find({
        where: { platform: JobPlatform.LINKEDIN, assessmentStatus: AssessmentStatus.PENDING },
        order: { assessPriority: 'DESC', preScore: 'DESC' },
        take: opts.limit ?? s.batchSize,
      });
      if (!jobs.length) return result;
      const profile = await this.profile();
      const masterResume = profile.resume;
      const minScore = s.minScoreToApply;
      const variants = this.variants();
      for (const job of jobs) {
        if (job.isClosed || job.alreadyApplied) {
          await this.drop(job, job.isClosed ? 'Closed posting' : 'Already applied on LinkedIn', result);
          continue;
        }
        if ((job.jdText || '').length <= 50) {
          // No description captured yet: nothing to judge; leave it out of the queue until a scan fills it in.
          job.assessmentStatus = AssessmentStatus.NONE;
          job.filterReason = 'Awaiting details before the local judge decides';
          await this.jobRepo.save(job);
          result.deferred++;
          continue;
        }
        result.judged++;
        // Owner rule 2026-12-28: a job the owner shared himself is never judged; it skips every gate below.
        const shared = !!job.ownerShared;
        if (!shared && (job as any).guardRisk === 'high') {
          await this.drop(job, 'Dropped: the posting guard rated this description high risk', result);
          continue;
        }
        const abroad = shared ? null : abroadProblem(job);
        if (abroad) {
          await this.drop(job, `Dropped: ${abroad}`, result);
          continue;
        }
        const minExp = this.minExperience(job);
        if (!shared && s.maxMinExperience > 0 && minExp !== null && minExp >= s.maxMinExperience) {
          await this.drop(job, `Dropped: asks ${minExp}+ years of experience`, result);
          continue;
        }
        // Owner 2026-12-31: no internships / trainee / graduate / entry-level roles (4 years of experience).
        const level = levelProblem(job);
        if (level) {
          await this.drop(job, `Dropped: ${level}`, result);
          continue;
        }
        const excl = shared ? null : this.rules.excludedHit(job);
        if (excl) {
          await this.drop(job, `Dropped: excluded stack (${excl.where === 'title' ? 'title names' : 'top skills list'} ${excl.stacks.join(', ')})`, result);
          continue;
        }
        const v = this.rules.judge(job.title, job.jdText);
        if (!shared && !v.inScope) {
          await this.drop(job, v.summary.replace(/for Hirist/g, 'for LinkedIn'), result);
          continue;
        }
        const cov = analyseJob(profile, job.title, job.jdText);
        const fit = fitScore(cov, job.title, minExp, job.jdText);
        const coverage = this.report(cov, fit);
        const resume = retarget(masterResume, `${job.title}\n${job.jdText}`, (t) => relevance(t, cov, profile));
        // Top of the resume: the approved headline + summary version that fits the job; else the master's own.
        const pick = pickVariant(variants, cov);
        if (pick) {
          resume.headline = pick.variant.headline;
          resume.summary = pick.variant.summary;
        }
        (coverage as Record<string, any>).summaryVersion = pick ? pick.variant.label : 'Master';
        const skillHits = cov.matched.map((m) => m.term);
        const why = [`${cov.mustMatched} of ${cov.mustTotal} required tools covered`, ...fit.parts];
        // Hands-off rule: below the apply line the job is dropped, never left waiting for the owner.
        // Jobs the owner picked by hand (preScoreReasons "Owner pick ...") are applied whatever the rule score.
        const ownerPick = shared || (job.preScoreReasons || []).some((r) => /^Owner pick/.test(r));
        if (fit.score < minScore && !ownerPick) {
          await this.drop(job, `Dropped: rule score ${fit.score} below the apply line ${minScore} (${why.join('; ')})`, result, coverage);
          continue;
        }
        const verdict = 'apply';
        const summary = shared
          ? `Shared by you (screenshot): applied without judging. Resume = the master's own content, re-ordered so the job's required tools and domain lead.`
          : `Judged on this laptop by the rules (${v.families.join(' + ')}): ${cov.mustMatched} of ${cov.mustTotal} required tools covered${cov.domainMatch.length ? `, same domain (${cov.domainMatch.join(', ')})` : ''}. Resume = the master's own content, re-ordered so the job's required tools and domain lead.`;
        const hrMessage = await this.hrMessage(job, resume, skillHits);
        try {
          const { application } = await this.assessment.submitAssessment(
            job.id,
            {
              score: fit.score,
              verdict,
              summary,
              reasons: [...why, ...(minExp !== null ? [`asks ${minExp}+ years`] : [])],
              matchedSkills: skillHits,
              gaps: [...fit.missingHard.map((t) => `${t} (not in your experience)`), ...fit.missingSoft],
              redFlags: fit.central.map((t) => `The posting is built on ${t}, which you have not used`),
              coverage,
              resumeVariant: pick ? `Master (re-ordered), ${pick.variant.label} summary` : 'Master (re-ordered)',
              resume,
              hrMessage,
              screeningAnswers: [],
            },
            'local-rules',
          );
          if (s.autoVerifyResume && application.resumePath && application.resumeCheck?.ok !== false) {
            application.resumeVerifiedAt = new Date();
            application.notes = `${application.notes ? `${application.notes}\n` : ''}Resume built from the master's own bullets; verified automatically (owner choice 2026-10-31).`;
            await this.appRepo.save(application);
          }
          result.apply++;
          if (result.examples.length < 12) result.examples.push({ title: job.title, company: job.company, verdict, score: fit.score, why: why.join('; ') });
        } catch (err: any) {
          this.logger.warn(`Local judge could not store ${job.title} @ ${job.company}: ${err.message}`);
          job.assessmentStatus = AssessmentStatus.NONE;
          job.filterReason = `Local judge failed: ${String(err.message).slice(0, 200)}`;
          await this.jobRepo.save(job);
        }
      }
      this.lastRun = result;
      const msg = `Local judge: ${result.judged} judged, ${result.apply} apply, ${result.dropped} dropped${result.deferred ? `, ${result.deferred} waiting for details` : ''}`;
      this.logger.log(msg);
      this.eventsGateway.server?.emit('hunt:status', { stage: 'local_judge', status: msg, timestamp: new Date().toLocaleTimeString() });
      this.eventsGateway.server?.emit('jobs:scanned', { jobs: [] });
      return result;
    } finally {
      this.running = false;
    }
  }

  /**
   * Owner rule 2026-12-28: one tailored resume for one job the owner shared (feed posts that ask for resumes by email),
   * built exactly like every other job's (master re-ordered for the post, approved summary variant, PDF check), with
   * no judging. Returns the application with its resumePath.
   */
  async tailorShared(jobId: string): Promise<Application> {
    const job = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!job) throw new Error('No such job');
    const profile = await this.profile();
    const cov = analyseJob(profile, job.title, job.jdText);
    const minExp = this.minExperience(job);
    const fit = fitScore(cov, job.title, minExp, job.jdText);
    const coverage = this.report(cov, fit);
    const resume = retarget(profile.resume, `${job.title}\n${job.jdText}`, (t) => relevance(t, cov, profile));
    const pick = pickVariant(this.variants(), cov);
    if (pick) {
      resume.headline = pick.variant.headline;
      resume.summary = pick.variant.summary;
    }
    (coverage as Record<string, any>).summaryVersion = pick ? pick.variant.label : 'Master';
    const skillHits = cov.matched.map((m) => m.term);
    const why = [`${cov.mustMatched} of ${cov.mustTotal} required tools covered`, ...fit.parts];
    const { application } = await this.assessment.submitAssessment(
      job.id,
      {
        // Shared by the owner: never judged, so the score is kept at the apply line or above.
        score: Math.max(fit.score, this.get().minScoreToApply),
        verdict: 'apply',
        summary: 'Shared by you (feed post asking for resumes by email): not judged. Resume = the master\'s own content, re-ordered so the post\'s tools lead.',
        reasons: why,
        matchedSkills: skillHits,
        gaps: [],
        redFlags: [],
        coverage,
        resumeVariant: pick ? `Master (re-ordered), ${pick.variant.label} summary` : 'Master (re-ordered)',
        resume,
        hrMessage: '',
        screeningAnswers: [],
      },
      'local-rules',
    );
    if (this.get().autoVerifyResume && application.resumePath && application.resumeCheck?.ok !== false) {
      application.resumeVerifiedAt = new Date();
      await this.appRepo.save(application);
    }
    return application;
  }

  /** Re-judge every job still waiting, in batches, until the queue is empty. */
  async runAll(): Promise<LocalJudgeResult> {
    const total: LocalJudgeResult = { judged: 0, apply: 0, maybe: 0, dropped: 0, deferred: 0, examples: [], at: new Date().toISOString() };
    for (let i = 0; i < 50; i++) {
      const r = await this.run();
      if (!r.judged && !r.deferred && !r.dropped) break;
      for (const k of ['judged', 'apply', 'maybe', 'dropped', 'deferred'] as const) total[k] += r[k];
      total.examples.push(...r.examples.slice(0, Math.max(0, 20 - total.examples.length)));
    }
    this.lastRun = total;
    return total;
  }
}
