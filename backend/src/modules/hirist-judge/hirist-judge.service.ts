import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { EventsGateway } from '../../gateways/events.gateway';
import { ageDays, postedAtFrom } from '../hirist/hirist-insights';

export interface HiristJudgeSettings {
  /** Judge Hirist jobs internally; when off, Hirist jobs go to Claude Desktop like LinkedIn ones. */
  enabled: boolean;
  /** The one resume sent with every Hirist application, relative to the repo root (e.g. resumes/Master_Resume.pdf). */
  resumeSource: string;
  /** When the owner confirmed the standing resume (null = applications wait). */
  resumeVerifiedAt: string | null;
  /** In-scope signals. A job is in scope when at least one keyword of either family appears in its title or description. */
  families: { mern: string[]; pythonAi: string[] };
  /** Other-stack markers: a job WITHOUT any in-scope signal whose title carries one of these is dropped even before its description is captured. */
  otherStacks: string[];
  /**
   * Owner rule 2026-10-26: stacks the owner does not apply for. Any of these in the TITLE drops the job even when
   * React/Python also appear ("Java/React.js"), and so does any of them among the first `excludedTopSkills` of the
   * posting's skill list.
   */
  excludedStacks: string[];
  excludedTopSkills: number;
  /** Owner rule 2026-10-26: drop a job whose stated experience range starts at this many years or more (0 = off). */
  maxMinExperience: number;
  /** Score given to in-scope jobs starts here (kept at or above the autopilot apply floor). */
  baseScore: number;
  /**
   * 2026-11-17 review (82 of 89 applications never opened; median posting 12 days old when we applied): only postings
   * at most this many days old are applied to (0 = off). Recruiters act on the early applicants.
   */
  maxPostedDays: number;
  /** Drop postings made "through a third party tool": no recruiter reads applications on Hirist for them. */
  skipThirdParty: boolean;
  /** Our stack must be central: a non-generic family keyword in the title or the top listed skills (not only in the text). */
  requireCoreStack: boolean;
}

export interface JudgeVerdict {
  inScope: boolean;
  score: number;
  families: string[];
  matched: string[];
  titleHit: boolean;
  summary: string;
}

export interface JudgeRunResult {
  judged: number;
  inScope: number;
  outOfScope: number;
  /** Jobs without a description whose title decides nothing yet: taken out of the Claude Desktop queue, judged once the Hirist scan fills in the details. */
  deferred: number;
  skipped: number;
  examples: { title: string; company: string; verdict: 'apply' | 'drop'; why: string }[];
  at: string;
}

const DEFAULTS: HiristJudgeSettings = {
  enabled: true,
  resumeSource: 'resumes/Master_Resume.pdf',
  resumeVerifiedAt: null,
  families: {
    mern: ['mern', 'react', 'reactjs', 'react.js', 'react native', 'next.js', 'nextjs', 'node', 'nodejs', 'node.js', 'express', 'expressjs', 'express.js', 'nestjs', 'nest.js', 'mongodb', 'mongo', 'javascript', 'typescript', 'full stack', 'fullstack', 'full-stack', 'graphql', 'redux'],
    pythonAi: ['python', 'django', 'fastapi', 'flask', 'machine learning', 'ml engineer', 'deep learning', 'artificial intelligence', 'ai', 'genai', 'gen ai', 'generative ai', 'llm', 'llms', 'langchain', 'langgraph', 'rag', 'nlp', 'pytorch', 'tensorflow', 'data scientist', 'data science', 'ai engineer', 'openai', 'agentic', 'ai agents', 'computer vision', 'prompt engineering'],
  },
  otherStacks: ['java', 'spring', 'spring boot', '.net', 'dotnet', 'asp.net', 'c#', 'php', 'laravel', 'ruby', 'rails', 'golang', 'scala', 'kotlin', 'swift', 'android', 'ios', 'flutter', 'angular', 'salesforce', 'servicenow', 'sap', 'abap', 'oracle', 'mainframe', 'cobol', 'embedded', 'c++', 'qa', 'quality analyst', 'test engineer', 'sdet', 'automation tester', 'devops', 'sre', 'network engineer', 'sales', 'marketing', 'hr', 'recruiter', 'talent acquisition', 'business development', 'account manager', 'data entry', 'business analyst', 'product manager', 'project manager', 'scrum master'],
  excludedStacks: ['java', 'java 8', 'java 8+', 'spring', 'spring boot', 'spring mvc', '.net', '.net core', 'dotnet', 'asp.net', 'asp', 'c#', 'angular', 'angularjs', 'angular.js', 'golang', 'go lang', 'php', 'laravel', 'ios', 'swift'],
  excludedTopSkills: 5,
  maxMinExperience: 5,
  baseScore: 60,
  maxPostedDays: 5,
  skipThirdParty: true,
  requireCoreStack: true,
};

export const STANDING_RESUME_NAME = 'Hirist_Standing_Resume.pdf';

/**
 * The internal judge for Hirist (owner rule 2026-10-25): no Claude Desktop assessment and no per-job resume for
 * Hirist jobs. A job is in scope when its title or description carries a MERN or a Python/AI signal; it then gets
 * a rules-based score, an "apply" verdict and the owner's one standing resume (verified once), so autopilot
 * applies to it. A job with neither signal is dropped as out of scope. LinkedIn is untouched by this service.
 */
@Injectable()
export class HiristJudgeService {
  private readonly logger = new Logger(HiristJudgeService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'hirist-judge.json');
  private settings: HiristJudgeSettings | null = null;
  lastRun: JudgeRunResult | null = null;
  private running = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly eventsGateway: EventsGateway,
  ) {}

  // ------------------------------------------------------------------ settings

  get enabled(): boolean {
    return this.get().enabled;
  }

  get(): HiristJudgeSettings {
    if (this.settings) return this.settings;
    let saved: Partial<HiristJudgeSettings> = {};
    try {
      if (fs.existsSync(this.storePath)) saved = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
    } catch {
      saved = {};
    }
    this.settings = {
      ...DEFAULTS,
      ...saved,
      families: { mern: saved.families?.mern?.length ? saved.families.mern : DEFAULTS.families.mern, pythonAi: saved.families?.pythonAi?.length ? saved.families.pythonAi : DEFAULTS.families.pythonAi },
      otherStacks: saved.otherStacks?.length ? saved.otherStacks : DEFAULTS.otherStacks,
      excludedStacks: saved.excludedStacks?.length ? saved.excludedStacks : DEFAULTS.excludedStacks,
      excludedTopSkills: saved.excludedTopSkills ?? DEFAULTS.excludedTopSkills,
      maxMinExperience: saved.maxMinExperience ?? DEFAULTS.maxMinExperience,
      maxPostedDays: saved.maxPostedDays ?? DEFAULTS.maxPostedDays,
      skipThirdParty: saved.skipThirdParty ?? DEFAULTS.skipThirdParty,
      requireCoreStack: saved.requireCoreStack ?? DEFAULTS.requireCoreStack,
    };
    return this.settings;
  }

  update(partial: Partial<HiristJudgeSettings>): HiristJudgeSettings {
    const cur = this.get();
    const clean = (arr: unknown): string[] | undefined => (Array.isArray(arr) ? arr.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : undefined);
    const next: HiristJudgeSettings = {
      ...cur,
      ...(partial.enabled !== undefined ? { enabled: !!partial.enabled } : {}),
      ...(partial.resumeSource ? { resumeSource: String(partial.resumeSource).replace(/\\/g, '/').replace(/^\.\//, '') } : {}),
      ...(partial.baseScore !== undefined && Number.isFinite(partial.baseScore) ? { baseScore: Math.max(0, Math.min(100, Math.round(partial.baseScore))) } : {}),
      families: {
        mern: clean(partial.families?.mern) ?? cur.families.mern,
        pythonAi: clean(partial.families?.pythonAi) ?? cur.families.pythonAi,
      },
      otherStacks: clean(partial.otherStacks) ?? cur.otherStacks,
      excludedStacks: clean(partial.excludedStacks) ?? cur.excludedStacks,
      maxMinExperience: partial.maxMinExperience !== undefined && Number.isFinite(partial.maxMinExperience) ? Math.max(0, Math.round(partial.maxMinExperience)) : cur.maxMinExperience,
      excludedTopSkills: partial.excludedTopSkills !== undefined && Number.isFinite(partial.excludedTopSkills) ? Math.max(0, Math.round(partial.excludedTopSkills)) : cur.excludedTopSkills,
      maxPostedDays: partial.maxPostedDays !== undefined && Number.isFinite(partial.maxPostedDays) ? Math.max(0, Math.round(partial.maxPostedDays)) : cur.maxPostedDays,
      skipThirdParty: partial.skipThirdParty !== undefined ? !!partial.skipThirdParty : cur.skipThirdParty,
      requireCoreStack: partial.requireCoreStack !== undefined ? !!partial.requireCoreStack : cur.requireCoreStack,
    };
    // A different resume file needs a fresh confirmation.
    if (partial.resumeSource && partial.resumeSource !== cur.resumeSource) next.resumeVerifiedAt = null;
    this.settings = next;
    this.save();
    return next;
  }

  private save() {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(this.storePath, JSON.stringify(this.settings, null, 2));
    } catch (err: any) {
      this.logger.warn(`Could not save the Hirist judge settings: ${err.message}`);
    }
  }

  // ------------------------------------------------------------------ the standing resume

  private repoRoot(): string {
    return path.resolve(process.cwd(), '..');
  }

  sourcePath(): string {
    return path.resolve(this.repoRoot(), this.get().resumeSource);
  }

  standingPath(): string {
    return path.resolve(process.cwd(), 'generated', 'resumes', STANDING_RESUME_NAME);
  }

  standingUrl(): string {
    return `/generated/resumes/${STANDING_RESUME_NAME}`;
  }

  /** Copies the owner's chosen resume into generated/resumes so the board serves it and the Hirist engine uploads it. */
  ensureStandingResume(): { ok: boolean; problem?: string } {
    const src = this.sourcePath();
    if (!fs.existsSync(src)) return { ok: false, problem: `${this.get().resumeSource} is missing under the repo root` };
    const dst = this.standingPath();
    try {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (!fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs) fs.copyFileSync(src, dst);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, problem: err.message };
    }
  }

  /** The owner's one-time check of the standing resume. Verified applications unlock at once; withdrawing re-locks them. */
  async verifyResume(verified: boolean): Promise<{ settings: HiristJudgeSettings; applicationsUpdated: number }> {
    const s = this.get();
    let applicationsUpdated = 0;
    if (verified) {
      const r = this.ensureStandingResume();
      if (!r.ok) throw new Error(`Cannot verify the standing resume: ${r.problem}`);
      s.resumeVerifiedAt = new Date().toISOString();
    } else s.resumeVerifiedAt = null;
    this.settings = s;
    this.save();
    const apps = await this.appRepo.createQueryBuilder('app').innerJoinAndSelect('app.job', 'job').where('job.platform = :p', { p: JobPlatform.HIRIST }).andWhere('app.status = :s', { s: ApplicationStatus.ASSESSED }).andWhere('app.resumePath = :rp', { rp: this.standingPath() }).getMany();
    for (const app of apps) {
      const want = verified ? new Date() : null;
      if ((app.resumeVerifiedAt ? 1 : 0) === (want ? 1 : 0)) continue;
      app.resumeVerifiedAt = want;
      await this.appRepo.save(app);
      applicationsUpdated++;
    }
    this.logger.log(`Standing Hirist resume ${verified ? 'verified' : 'verification withdrawn'}; ${applicationsUpdated} application(s) updated`);
    return { settings: s, applicationsUpdated };
  }

  // ------------------------------------------------------------------ judging

  private matches(text: string, keywords: string[]): string[] {
    const out: string[] = [];
    for (const kw of keywords) {
      const k = kw.trim().toLowerCase();
      if (!k) continue;
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const lead = /^[a-z0-9]/.test(k) ? '(?<![a-z0-9])' : '';
      const tail = /[a-z0-9]$/.test(k) ? '(?![a-z0-9])' : '';
      if (new RegExp(`${lead}${esc}${tail}`, 'i').test(text)) out.push(k);
    }
    return out;
  }

  judge(title: string, jdText: string): JudgeVerdict {
    const s = this.get();
    const t = `${title || ''}`.toLowerCase();
    const text = `${title || ''}\n${jdText || ''}`.toLowerCase();
    const mern = this.matches(text, s.families.mern);
    const py = this.matches(text, s.families.pythonAi);
    const families: string[] = [];
    if (mern.length) families.push('MERN');
    if (py.length) families.push('Python/AI');
    const matched = [...mern, ...py];
    if (!matched.length) {
      return { inScope: false, score: 0, families, matched, titleHit: false, summary: 'Out of scope for Hirist: neither a MERN nor a Python/AI signal in the title or description.' };
    }
    // Generic words ("full stack", "javascript", "ai") only count when the title does not name another stack:
    // a "Full Stack Developer - C++/Angular" is not ours, a "Full Stack Developer - Python/React" is.
    const GENERIC = new Set(['full stack', 'fullstack', 'full-stack', 'javascript', 'ai']);
    const strong = matched.filter((k) => !GENERIC.has(k));
    const other = this.otherStackInTitle(title);
    if (!strong.length && other.length) {
      return { inScope: false, score: 0, families: [], matched, titleHit: false, summary: `Out of scope for Hirist: only generic signals (${matched.join(', ')}) while the title names another stack (${other.join(', ')}).` };
    }
    const titleHit = this.matches(t, [...s.families.mern, ...s.families.pythonAi]).length > 0;
    const score = Math.min(95, s.baseScore + Math.min(30, 4 * matched.length) + (titleHit ? 5 : 0));
    return {
      inScope: true,
      score,
      families,
      matched,
      titleHit,
      summary: `In scope for Hirist (${families.join(' + ')}): ${matched.slice(0, 8).join(', ')}${matched.length > 8 ? ', ...' : ''}${titleHit ? '; the title itself matches' : ''}. Judged by the internal rules with the standing resume; no Claude Desktop assessment.`,
    };
  }

  /** Minimum years of the experience range Hirist states ("5 - 8 yrs" -> 5): the saved range, else a range in the title or description. */
  minExperience(job: Pick<Job, 'experienceText' | 'jdText' | 'title'>): number | null {
    for (const src of [job.experienceText, job.title, job.jdText]) {
      const m = String(src || '').match(/(\d{1,2})\s*(?:-|to|\u2013)\s*\d{1,2}\s*(?:yrs?|years?)/i);
      if (m) return parseInt(m[1], 10);
    }
    return null;
  }

  /** Owner's excluded stacks in the title, or among the first N listed skills. Null when the job is clear. */
  excludedHit(job: Pick<Job, 'title' | 'techStack'>): { where: 'title' | 'skills'; stacks: string[] } | null {
    const s = this.get();
    const inTitle = this.matches(`${job.title || ''}`.toLowerCase(), s.excludedStacks);
    if (inTitle.length) return { where: 'title', stacks: inTitle };
    const top = (job.techStack || []).slice(0, s.excludedTopSkills).map((x) => String(x).toLowerCase().trim());
    const inSkills = [...new Set(top.flatMap((sk) => this.matches(sk, s.excludedStacks)))];
    return inSkills.length ? { where: 'skills', stacks: inSkills } : null;
  }

  /** Days since the posting went up: postedAt, else the relative postedText as of the last time the job was saved. */
  postingAge(job: Pick<Job, 'postedAt' | 'postedText' | 'updatedAt'>, now = new Date()): number | null {
    const at = job.postedAt || postedAtFrom(job.postedText || '', job.updatedAt ? new Date(job.updatedAt) : now);
    return ageDays(at, now);
  }

  /** Our non-generic keywords in the title or the first listed skills (the stack the posting is built on). */
  coreStackHit(job: Pick<Job, 'title' | 'techStack'>): string[] {
    const s = this.get();
    const GENERIC = new Set(['full stack', 'fullstack', 'full-stack', 'javascript', 'typescript', 'ai']);
    const fam = [...s.families.mern, ...s.families.pythonAi].filter((k) => !GENERIC.has(k));
    const where = [job.title || '', ...(job.techStack || []).slice(0, Math.max(5, s.excludedTopSkills))].join('\n').toLowerCase();
    return this.matches(where, fam);
  }

  /** A title alone that names another stack (and nothing of ours): out of scope before the description is even captured. */
  otherStackInTitle(title: string): string[] {
    return this.matches(`${title || ''}`.toLowerCase(), this.get().otherStacks);
  }

  private hasDetails(j: Job): boolean {
    return (j.jdText || '').length > 50;
  }

  /**
   * Hirist jobs that need a verdict: unassessed or still queued for Claude Desktop (open, not applied). Jobs without
   * a description are included; the title decides what it can, the rest are deferred until the scan fills them in.
   */
  private async waiting(rejudge = false): Promise<Job[]> {
    const jobs = await this.jobRepo.find({ where: { platform: JobPlatform.HIRIST, assessmentStatus: In([AssessmentStatus.NONE, AssessmentStatus.PENDING]) } });
    const fresh = jobs.filter((j) => !j.isClosed && !j.alreadyApplied && (this.hasDetails(j) || j.assessmentStatus === AssessmentStatus.PENDING || !j.filterReason?.startsWith('Awaiting details')));
    if (!rejudge) return fresh;
    // Re-evaluate earlier internal verdicts whose application has not gone out yet (rules changed).
    const done = await this.jobRepo.find({ where: { platform: JobPlatform.HIRIST, assessmentStatus: AssessmentStatus.DONE, assessedBy: 'internal-rules' } });
    const apps = await this.appRepo.find({ where: { jobId: In(done.map((j) => j.id)) } });
    const sent = new Set(apps.filter((a) => [ApplicationStatus.APPLIED, ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION].includes(a.status)).map((a) => a.jobId));
    return [...fresh, ...done.filter((j) => !sent.has(j.id) && !j.isClosed && !j.alreadyApplied)];
  }

  private async dropJob(job: Job, summary: string, reasons: string[], example: JudgeRunResult['examples'][number], result: JudgeRunResult) {
    job.assessmentStatus = AssessmentStatus.SKIPPED;
    job.assessmentScore = 0;
    job.assessmentVerdict = 'skip';
    job.assessedBy = 'internal-rules';
    job.assessedAt = new Date();
    job.assessment = { score: 0, verdict: 'skip', summary, reasons, matchedSkills: [], gaps: [], source: 'internal-rules' };
    job.filterReason = `${summary} (${new Date().toLocaleString()})`;
    job.assessPriority = 0;
    await this.jobRepo.save(job);
    const app = await this.appRepo.findOne({ where: { jobId: job.id } });
    if (app && ![ApplicationStatus.APPLIED, ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION].includes(app.status)) {
      app.status = ApplicationStatus.SKIPPED;
      app.notes = job.filterReason;
      await this.appRepo.save(app);
    }
    result.outOfScope++;
    if (result.examples.length < 12) result.examples.push(example);
  }

  async status(): Promise<Record<string, any>> {
    const s = this.get();
    const waiting = await this.waiting();
    const awaitingDetails = await this.jobRepo.createQueryBuilder('job').where('job.platform = :p', { p: JobPlatform.HIRIST }).andWhere("job.assessmentStatus = 'none'").andWhere("job.filterReason like 'Awaiting details%'").getCount();
    const [judged, dropped] = await Promise.all([
      this.jobRepo.count({ where: { platform: JobPlatform.HIRIST, assessedBy: 'internal-rules', assessmentStatus: AssessmentStatus.DONE } }),
      this.jobRepo.createQueryBuilder('job').where('job.platform = :p', { p: JobPlatform.HIRIST }).andWhere("job.assessmentStatus = 'skipped'").andWhere("job.filterReason like 'Out of scope for Hirist%'").getCount(),
    ]);
    const unverified = s.resumeVerifiedAt ? 0 : await this.appRepo.createQueryBuilder('app').innerJoin('app.job', 'job').where('job.platform = :p', { p: JobPlatform.HIRIST }).andWhere('app.status = :s', { s: ApplicationStatus.ASSESSED }).andWhere('app.resumeVerifiedAt IS NULL').getCount();
    return {
      ...s,
      standingResumeUrl: this.standingUrl(),
      sourceExists: fs.existsSync(this.sourcePath()),
      waiting: waiting.length,
      awaitingDetails,
      judgedInScope: judged,
      droppedOutOfScope: dropped,
      applicationsWaitingForYourResumeCheck: unverified,
      lastRun: this.lastRun,
      running: this.running,
    };
  }

  /** Judge every waiting Hirist job: in scope => assessed application with the standing resume; out of scope => dropped. */
  async run(opts: { rejudge?: boolean } = {}): Promise<JudgeRunResult> {
    if (this.running) throw new Error('The Hirist judge is already running');
    this.running = true;
    const result: JudgeRunResult = { judged: 0, inScope: 0, outOfScope: 0, deferred: 0, skipped: 0, examples: [], at: new Date().toISOString() };
    try {
      const s = this.get();
      const standing = this.ensureStandingResume();
      if (!standing.ok) this.logger.warn(`Standing resume problem: ${standing.problem}`);
      const jobs = await this.waiting(!!opts.rejudge);
      for (const job of jobs) {
        // Owner rule 2026-12-28: a job the owner shared himself (screenshot) is applied with NO judging: experience,
        // stack, freshness, third-party and scope checks are skipped. Only the posting guard below still applies.
        const shared = !!job.ownerShared;
        // The posting guard (shared with LinkedIn) found instruction-like text: never apply to such a posting.
        if ((job as any).guardRisk === 'high') {
          result.judged++;
          await this.dropJob(job, 'Dropped for Hirist: the posting guard rated this description high risk', ['posting guard: high risk'], { title: job.title, company: job.company, verdict: 'drop', why: 'posting guard: high risk' }, result);
          continue;
        }
        // Owner rule: never apply for an excluded stack named in the title or among the first listed skills.
        // Owner rule: drop a job whose stated experience range starts at 5 years or more.
        const minExp = this.minExperience(job);
        if (!shared && s.maxMinExperience > 0 && minExp !== null && minExp >= s.maxMinExperience) {
          result.judged++;
          const why = `asks ${minExp}+ years (${job.experienceText || 'range in the description'})`;
          await this.dropJob(job, `Dropped for Hirist: ${why}`, [`experience: ${why}`], { title: job.title, company: job.company, verdict: 'drop', why }, result);
          continue;
        }
        const excl = this.excludedHit(job);
        if (excl && !shared) {
          result.judged++;
          const why = excl.where === 'title' ? `title names ${excl.stacks.join(', ')}` : `top skills list ${excl.stacks.join(', ')}`;
          await this.dropJob(job, `Dropped for Hirist: excluded stack (${why})`, [`excluded stack: ${why}`], { title: job.title, company: job.company, verdict: 'drop', why }, result);
          continue;
        }
        // 2026-11-17: late applications to crowded postings were never opened; apply only while the posting is fresh.
        const age = this.postingAge(job);
        if (!shared && s.maxPostedDays > 0 && age !== null && age > s.maxPostedDays) {
          result.judged++;
          const why = `posted ${age} days ago (limit ${s.maxPostedDays})`;
          await this.dropJob(job, `Dropped for Hirist: ${why}`, [`stale: ${why}`], { title: job.title, company: job.company, verdict: 'drop', why }, result);
          continue;
        }
        if (!shared && s.skipThirdParty && job.viaThirdParty) {
          result.judged++;
          const why = 'posted through a third-party tool (no recruiter on Hirist)';
          await this.dropJob(job, `Dropped for Hirist: ${why}`, [why], { title: job.title, company: job.company, verdict: 'drop', why }, result);
          continue;
        }
        const details = this.hasDetails(job);
        const v = this.judge(job.title, details ? job.jdText : '');
        if (!shared && !details && !v.inScope) {
          // No description yet: a title that names another stack is out of scope; anything else waits for the scan.
          const other = this.otherStackInTitle(job.title);
          if (other.length) {
            result.judged++;
            await this.dropJob(job, `Out of scope for Hirist: the title names another stack (${other.join(', ')}) and nothing of ours`, [`title: ${other.join(', ')}`], { title: job.title, company: job.company, verdict: 'drop', why: `title: ${other.join(', ')}` }, result);
          } else {
            if (job.assessmentStatus === AssessmentStatus.PENDING || !job.filterReason?.startsWith('Awaiting details')) {
              job.assessmentStatus = AssessmentStatus.NONE; // out of the Claude Desktop queue; judged once details arrive
              job.assessPriority = 0;
              job.filterReason = 'Awaiting details from the Hirist scan before the internal judge decides';
              await this.jobRepo.save(job);
            }
            result.deferred++;
          }
          continue;
        }
        result.judged++;
        if (!shared && !v.inScope) {
          await this.dropJob(job, v.summary, ['no MERN or Python/AI keyword matched'], { title: job.title, company: job.company, verdict: 'drop', why: 'no MERN / Python-AI signal' }, result);
          continue;
        }
        // Our stack must be what the posting is built on, not a passing mention (Tealium, LIMS and Shopify roles
        // matched on "javascript" alone).
        if (!shared && s.requireCoreStack && !this.coreStackHit(job).length) {
          const why = `our stack is not in the title or top skills (${(job.techStack || []).slice(0, 5).join(', ') || 'no skills listed'})`;
          await this.dropJob(job, `Dropped for Hirist: ${why}`, [why], { title: job.title, company: job.company, verdict: 'drop', why }, result);
          continue;
        }
        const titleOnly = !details;
        if (titleOnly) v.summary = `In scope for Hirist by its title (${v.families.join(' + ')}: ${v.matched.join(', ')}); no description was captured, the standing resume applies.`;
        job.assessment = { score: v.score, verdict: 'apply', summary: v.summary, reasons: [`families: ${v.families.join(', ')}`, `matched: ${v.matched.join(', ')}`, ...(titleOnly ? ['judged from the title only'] : [])], matchedSkills: v.matched, gaps: [], source: 'internal-rules' };
        job.assessmentScore = v.score;
        job.assessmentVerdict = 'apply';
        job.assessmentStatus = AssessmentStatus.DONE;
        job.assessedBy = 'internal-rules';
        job.assessedAt = new Date();
        job.assessPriority = 0;
        await this.jobRepo.save(job);
        let app = await this.appRepo.findOne({ where: { jobId: job.id }, relations: ['job'] });
        if (!app) app = this.appRepo.create({ job, jobId: job.id, status: ApplicationStatus.ASSESSED });
        if (![ApplicationStatus.APPLIED, ApplicationStatus.APPLYING, ApplicationStatus.AWAITING_CONFIRMATION].includes(app.status)) {
          app.status = ApplicationStatus.ASSESSED;
          app.resumePath = this.standingPath();
          app.resumeJson = { standing: true, source: s.resumeSource, note: 'The owner\'s standing resume for Hirist; not tailored per job.' };
          app.coverLetter = '';
          app.screeningQA = [];
          app.resumeVerifiedAt = s.resumeVerifiedAt ? new Date() : null;
          app.resumeCheck = { ok: standing.ok, problems: standing.ok ? [] : [standing.problem], note: 'Standing Hirist resume, verified once by the owner' };
          app.notes = `Judged by the internal Hirist rules: ${v.score} (${v.families.join(' + ')})`;
          await this.appRepo.save(app);
        }
        result.inScope++;
        if (result.examples.length < 12) result.examples.push({ title: job.title, company: job.company, verdict: 'apply', why: `${v.families.join(' + ')}: ${v.matched.slice(0, 4).join(', ')}` });
      }
      this.lastRun = result;
      if (result.judged || result.deferred) {
        const msg = `Hirist judge: ${result.judged} judged, ${result.inScope} in scope (applications ready${s.resumeVerifiedAt ? '' : ', waiting for your one-time resume check'}), ${result.outOfScope} dropped as out of scope${result.deferred ? `, ${result.deferred} waiting for details` : ''}`;
        this.logger.log(msg);
        this.eventsGateway.server?.emit('hunt:status', { stage: 'hirist_judge', status: msg, timestamp: new Date().toLocaleTimeString() });
        this.eventsGateway.server?.emit('jobs:scanned', { jobs: [] });
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
