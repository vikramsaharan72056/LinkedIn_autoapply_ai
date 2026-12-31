import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThanOrEqual } from 'typeorm';
import { Interval } from '@nestjs/schedule';
import { spawn } from 'child_process';
import * as path from 'path';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { SettingsService } from '../settings/settings.service';
import { AssessmentService } from '../assessment/assessment.service';
import { EasyApplyService, LINKEDIN_BLOCKED } from '../easy-apply/easy-apply.service';
import { BrowserService } from '../browser/browser.service';
import { AiService } from '../ai/ai.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { LinkedInHiringService } from '../linkedin/linkedin-hiring.service';
import { LinkedInNotificationsService } from '../linkedin/linkedin-notifications.service';
import { HiristJudgeService } from '../hirist-judge/hirist-judge.service';
import { LocalJudgeService } from '../local-judge/local-judge.service';
import { PastApplication, repeatProblem } from './repeat-guard';
import { levelProblem } from './level-guard';

export interface AutopilotStatus {
  enabled: boolean;
  running: boolean;
  stopRequested?: boolean;
  lastCycleAt?: string;
  lastSummary?: string;
  nextCycleInSec?: number;
  appliedToday: number;
  dailyApplyCap: number;
  assessMode: 'claude-api' | 'claude-desktop';
  apiConfigured: boolean;
  queuedForDesktop: number;
  readyToApply: number;
  heldForReview: number;
  /** Pass the guard rails but the owner has not verified the tailored resume yet (owner rule). */
  awaitingResumeVerification: number;
  /** The same applications, so the boards can take the owner straight to each one. */
  awaitingVerification: { applicationId: string; jobId: string; title: string; company: string; score: number | null; assessedAt?: string }[];
  watchdog: { consecutiveFailures: number; lastRestartAt?: string };
  recent: { at: string; message: string; level: 'info' | 'warn' | 'error' }[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 1 for a job known to have at most 100 applications (fewer ranks higher), else 0. */
const fewApplicants = (job: { applicantsText?: string | null }): number => {
  const m = (job.applicantsText || '').match(/^(\d+) applications/);
  const n = m ? parseInt(m[1], 10) : NaN;
  return n <= 100 ? 1 + (100 - n) / 1000 : 0;
};

/**
 * Unattended cycle: assess new jobs -> apply to the ones that pass the guard
 * rails -> keep the LinkedIn app healthy. Everything it does is also visible
 * in the UI, and anything it is unsure about is left for the human.
 */
@Injectable()
export class AutopilotService {
  private readonly logger = new Logger(AutopilotService.name);
  private running = false;

  /** True while a cycle runs (the Finish everything run waits for it instead of starting another). */
  get isRunning(): boolean {
    return this.running;
  }
  private stopRequested = false;
  /** Set by the session scheduler: with sessions enabled, the own 10-minute cycle only runs inside a session. */
  sessionMode = false;
  sessionActive = false;
  private lastCycleAt: Date | null = null;
  private lastSummary = '';
  private watchdogFailures = 0;
  private lastRestartAt: Date | null = null;
  private recent: AutopilotStatus['recent'] = [];

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly settingsService: SettingsService,
    private readonly assessmentService: AssessmentService,
    private readonly easyApply: EasyApplyService,
    private readonly browserService: BrowserService,
    private readonly aiService: AiService,
    private readonly eventsGateway: EventsGateway,
    private readonly hiring: LinkedInHiringService,
    private readonly notifications: LinkedInNotificationsService,
    private readonly hiristJudge: HiristJudgeService,
    private readonly localJudge: LocalJudgeService,
  ) {}

  private log(level: 'info' | 'warn' | 'error', message: string) {
    this.recent.unshift({ at: new Date().toISOString(), message, level });
    this.recent = this.recent.slice(0, 40);
    if (level === 'error') this.logger.error(message);
    else if (level === 'warn') this.logger.warn(message);
    else this.logger.log(message);
    this.eventsGateway.server?.emit('autopilot:event', { level, message, at: new Date().toISOString() });
    this.eventsGateway.server?.emit('hunt:status', { stage: `autopilot_${level}`, status: message, timestamp: new Date().toLocaleTimeString() });
  }

  private startOfToday(): Date {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  async appliedToday(): Promise<number> {
    return this.appRepo.count({ where: { status: ApplicationStatus.APPLIED, appliedAt: MoreThanOrEqual(this.startOfToday()) } });
  }

  async status(): Promise<AutopilotStatus> {
    const s = this.settingsService.getRaw();
    const a = s.autopilot;
    const [appliedToday, queued, ready, held, awaitingApps] = await Promise.all([
      this.appliedToday(),
      this.jobRepo.count({ where: { assessmentStatus: AssessmentStatus.PENDING } }),
      this.readyToApply(a.minScoreToApply, a.requireVerdictApply).then((r) => r.length),
      this.appRepo.count({ where: { status: ApplicationStatus.AWAITING_CONFIRMATION } }),
      this.awaitingResumeVerification(a.minScoreToApply, a.requireVerdictApply),
    ]);
    const awaitingVerification = awaitingApps.map((x) => ({
      applicationId: x.id,
      jobId: x.job.id,
      title: x.job.title,
      company: x.job.company,
      score: x.job.assessmentScore ?? null,
      assessedAt: x.updatedAt ? new Date(x.updatedAt).toISOString() : undefined,
    }));
    const next = this.lastCycleAt ? Math.max(0, Math.round((this.lastCycleAt.getTime() + a.cycleMinutes * 60000 - Date.now()) / 1000)) : 0;
    return {
      enabled: a.enabled,
      running: this.running,
      stopRequested: this.stopRequested,
      lastCycleAt: this.lastCycleAt?.toISOString(),
      lastSummary: this.lastSummary,
      nextCycleInSec: a.enabled ? next : undefined,
      appliedToday,
      dailyApplyCap: a.dailyApplyCap,
      assessMode: 'claude-desktop',
      apiConfigured: this.aiService.isConfigured(),
      queuedForDesktop: queued,
      readyToApply: ready,
      heldForReview: held,
      awaitingResumeVerification: awaitingVerification.length,
      awaitingVerification,
      watchdog: { consecutiveFailures: this.watchdogFailures, lastRestartAt: this.lastRestartAt?.toISOString() },
      recent: this.recent,
    };
  }

  // ------------------------------------------------------------- scheduler

  @Interval(60_000)
  async tick(): Promise<void> {
    const a = this.settingsService.getRaw().autopilot;
    if (!a.enabled || this.running) return;
    if (this.sessionMode && !this.sessionActive) return;
    // A running session drives the cycles itself (its 'autopilot' step and applying phase); a timer cycle at the
    // same time took the LinkedIn view, failed the search step and left the session waiting (2026-11-10).
    if (this.sessionActive) return;
    const due = !this.lastCycleAt || Date.now() - this.lastCycleAt.getTime() >= a.cycleMinutes * 60000;
    if (!due) return;
    try {
      await this.runCycle();
    } catch (err: any) {
      this.log('error', `Cycle failed: ${err.message}`);
    }
  }

  // ------------------------------------------------------------- the cycle

  /** Stop the current cycle (and the Easy Apply run inside it). With disable=true, also switch Autopilot off. */
  stop(disable = false): { stopped: boolean; enabled: boolean } {
    const wasRunning = this.running;
    if (wasRunning) {
      this.stopRequested = true;
      this.easyApply.abort('Autopilot stopped by user');
      this.log('warn', 'Stop requested; finishing the current step and halting.');
    }
    if (disable) this.setEnabled(false);
    return { stopped: wasRunning, enabled: this.settingsService.getRaw().autopilot.enabled };
  }

  setEnabled(enabled: boolean): boolean {
    this.settingsService.updateSettings({ autopilot: { ...this.settingsService.getRaw().autopilot, enabled } } as any);
    this.log('info', enabled ? 'Autopilot switched on.' : 'Autopilot switched off.');
    return enabled;
  }

  async runCycle(): Promise<string> {
    if (this.running) throw new Error('Autopilot cycle already running');
    this.running = true;
    this.stopRequested = false;
    const s = this.settingsService.getRaw();
    const a = s.autopilot;
    const parts: string[] = [];
    try {
      // 0. Health: can we reach the LinkedIn app?
      const healthy = await this.watchdog(a.restartLinkedInAppWhenWedged);
      if (!healthy) {
        this.lastSummary = 'LinkedIn app unreachable; cycle skipped';
        this.log('warn', this.lastSummary);
        return this.lastSummary;
      }
      // 0.1 Signed out or on a security check (/checkpoint, 8-9 Dec 2026): touching LinkedIn again only makes it
      // stricter, so skip every LinkedIn step and tell the owner (the alert repeats at most every 30 minutes).
      // Hirist steps still run: the Hirist lane shares this cycle (11 Dec 2026 it was skipped along with LinkedIn).
      const blockedUrl = await this.linkedInBlockedUrl();
      let linkedInBlocked = blockedUrl !== null;
      if (linkedInBlocked) {
        this.easyApply.reportLinkedInBlocked(blockedUrl!);
        this.log('warn', 'LinkedIn shows a sign-in page or security check; LinkedIn steps skipped until you clear it');
        parts.push('LinkedIn waits for your sign-in / security check');
      }

      // 0.5 Hiring contacts: My Network > "People who are hiring for your role", every N hours.
      const everyH = a.scanHiringContactsEveryHours ?? 0;
      const dueHiring = everyH > 0 && (!this.hiring.lastRunAt || Date.now() - this.hiring.lastRunAt.getTime() >= everyH * 3600_000);
      if (!linkedInBlocked && dueHiring && !this.hiring.isRunning && !this.easyApply.getState().running) {
        try {
          const r = await this.hiring.scan({ maxProfiles: 20, maxJobs: 20 });
          parts.push(`hiring contacts: ${r.saved} new`);
          this.log('info', `Hiring contacts scan: ${r.profilesVisited} profiles, ${r.saved} new job(s)`);
        } catch (err: any) {
          this.log('warn', `Hiring contacts scan failed: ${String(err.message).slice(0, 140)}`);
        }
      }

      // 0.6 LinkedIn notifications (Windows toasts + the app's Notifications page) every N hours.
      if (!linkedInBlocked && (a.scanNotifications ?? true) && !this.notifications.isRunning && !this.easyApply.getState().running) {
        const everyH = a.scanNotificationsPageEveryHours ?? 2;
        const last = this.notifications.status().lastPageScanAt;
        const due = everyH > 0 && (!last || Date.now() - new Date(last).getTime() >= everyH * 3600_000);
        if (due) try {
          const r = await this.notifications.scan({ usePage: true, maxJobs: 30 });
          if (r.saved) parts.push(`notifications: ${r.saved} new`);
          if (r.jobIdsFound) this.log('info', `Notifications scan: ${r.jobIdsFound} job id(s), ${r.saved} new job(s)`);
        } catch (err: any) {
          this.log('warn', `Notifications scan failed: ${String(err.message).slice(0, 140)}`);
        }
      }

      // 0.8 Hirist: the internal judge (owner rule: no Claude Desktop, one standing resume) decides apply or drop.
      if (this.hiristJudge.enabled) {
        try {
          const r = await this.hiristJudge.run();
          if (r.judged) {
            parts.push(`hirist judged ${r.judged} (${r.inScope} in scope)`);
            this.log('info', `Hirist judge: ${r.judged} job(s) judged, ${r.inScope} in scope, ${r.outOfScope} dropped as out of scope`);
          }
        } catch (err: any) {
          this.log('warn', `Hirist judge failed: ${String(err.message).slice(0, 140)}`);
        }
      }

      // 1. Assess (LinkedIn always; Hirist only when its internal judge is off)
      if (a.assess) {
        const candidates = await this.jobRepo
          .createQueryBuilder('job')
          .where('job.platform IN (:...ps)', { ps: this.hiristJudge.enabled ? [JobPlatform.LINKEDIN] : [JobPlatform.LINKEDIN, JobPlatform.HIRIST] })
          .andWhere('job.isEasyApply = true')
          .andWhere('job.alreadyApplied = false')
          .andWhere('job.isClosed = false')
          .andWhere("(coalesce(job.guardRisk, 'none') <> 'high' OR job.ownerShared = true)")
          .andWhere("job.assessmentStatus = 'none'")
          .andWhere("length(coalesce(job.jdText, '')) > 50")
          .andWhere('(job.preScore >= :min OR job.ownerShared = true)', { min: a.minPreScoreToAssess })
          .orderBy('job.preScore', 'DESC')
          .take(a.maxAssessPerCycle)
          .getMany();
        if (candidates.length) {
          // Never the Anthropic API. The local judge (default) decides on this laptop; otherwise Claude Desktop (MCP).
          await this.assessmentService.queueForAssessment(candidates.map((j) => j.id));
          if (!this.localJudge.enabled) {
            parts.push(`queued ${candidates.length} for Claude Desktop`);
            this.log('info', `Queued ${candidates.length} job(s) for Claude Desktop`);
          }
        }
        if (this.localJudge.enabled) {
          const r = await this.localJudge.run().catch((err: any) => {
            this.log('warn', `Local judge failed: ${String(err.message).slice(0, 140)}`);
            return null;
          });
          if (r && (r.judged || r.dropped)) {
            parts.push(`judged ${r.judged} locally (${r.apply} apply)`);
            this.log('info', `Local judge: ${r.judged} judged, ${r.apply} apply, ${r.maybe} maybe, ${r.dropped} dropped`);
          }
        }
      }

      // 2. Apply
      if (a.apply) {
        // Transient failures (timeouts, navigation races, busy view) get one automatic retry.
        const failed = await this.appRepo.find({ where: { status: ApplicationStatus.FAILED }, relations: ['job'] });
        for (const f of failed) {
          const note = f.notes || '';
          if (/\[autopilot-retried\]/.test(note)) continue;
          if (!/timeout|exceeded|interrupted by another navigation|ERR_ABORTED|busy|did not load|not reachable/i.test(note)) continue;
          f.status = ApplicationStatus.ASSESSED;
          f.notes = `[autopilot-retried] ${note.split('\n')[0].slice(0, 200)}`;
          await this.appRepo.save(f);
          this.log('info', `Retrying after transient failure: ${f.job.company} (${note.split('\n')[0].slice(0, 80)})`);
        }
        let applied = 0;
        let attempts = 0;
        const cap = a.dailyApplyCap;
        // Owner 2026-12-29 (CodeRound AI x15): no repost of a role already applied to, at most N per company in 30 days.
        const history = await this.applicationHistory();
        const perCompany = this.settingsService.getRaw().apply?.maxApplicationsPerCompany ?? 2;
        for (const app of await this.readyToApply(a.minScoreToApply, a.requireVerdictApply)) {
          const repeat = repeatProblem(app.job, history, { maxPerCompany: perCompany, days: 30, skipReposts: this.settingsService.getRaw().apply?.skipReposts === true });
          if (repeat) {
            app.status = ApplicationStatus.SKIPPED;
            app.notes = `[repeat-guard] ${repeat}`;
            await this.appRepo.save(app);
            this.log('info', `Skipped ${app.job.title} @ ${app.job.company}: ${repeat}`);
            continue;
          }
          // Owner 2026-12-31 (CoinsLive intern role applied to at 4 years of experience): never below his level.
          const level = levelProblem(app.job);
          if (level) {
            app.status = ApplicationStatus.SKIPPED;
            app.notes = `[level-guard] ${level}`;
            await this.appRepo.save(app);
            this.log('info', `Skipped ${app.job.title} @ ${app.job.company}: ${level}`);
            continue;
          }
          if (this.stopRequested) {
            parts.push('stopped by user');
            break;
          }
          if (linkedInBlocked && app.job?.platform !== JobPlatform.HIRIST) continue; // only Hirist while LinkedIn is blocked
          if (attempts >= a.maxApplyPerCycle) break;
          if ((await this.appliedToday()) >= cap) {
            parts.push(`daily cap ${cap} reached`);
            break;
          }
          if (this.easyApply.getState().running) break;
          attempts++;
          this.log('info', `Applying to ${app.job.title} @ ${app.job.company} (score ${app.job.assessmentScore})`);
          try {
            const r = await this.easyApply.apply(app.id, { autoSubmit: true, allowLowConfidence: a.allowLowConfidenceAnswers });
            if (r.success) {
              applied++;
              history.push({ company: app.job.company, title: app.job.title, at: new Date() });
              this.log('info', `Applied: ${app.job.company} (${r.steps} steps, confirmed=${r.confirmed})`);
            } else if (r.status === ApplicationStatus.AWAITING_CONFIRMATION) {
              this.log('warn', `Held for your review: ${app.job.company}`);
            } else if (r.error === LINKEDIN_BLOCKED) {
              this.log('warn', `Stopped LinkedIn applying: ${r.error}`);
              parts.push('LinkedIn needs you (sign-in / security check)');
              linkedInBlocked = true; // the rest of the LinkedIn queue waits; Hirist jobs go on
            } else {
              this.log('warn', `Not applied: ${app.job.company}: ${r.error}`);
            }
          } catch (err: any) {
            this.log('error', `Apply crashed for ${app.job.company}: ${String(err.message).slice(0, 160)}`);
          }
          await sleep(4000 + Math.random() * 6000);
        }
        parts.push(`applied ${applied}`);
        const waiting = await this.awaitingResumeVerification(a.minScoreToApply, a.requireVerdictApply);
        if (waiting.length) {
          parts.push(`${waiting.length} waiting for your resume verification`);
          this.log('warn', `${waiting.length} application(s) pass the guard rails but wait for your resume check: ${waiting.slice(0, 4).map((w) => w.job.company).join(', ')}${waiting.length > 4 ? ', ...' : ''}`);
        }
      }

      this.lastSummary = parts.join(', ') || 'nothing to do';
      this.log('info', `Cycle done: ${this.lastSummary}`);
      return this.lastSummary;
    } finally {
      this.running = false;
      this.lastCycleAt = new Date();
    }
  }

  /** Assessed applications that pass the guard rails (resume verified by the owner included), best first. */
  private async readyToApply(minScore: number, requireApply: boolean): Promise<Application[]> {
    return (await this.passingGuardRails(minScore, requireApply)).filter((x) => !this.verificationRequired() || !!x.resumeVerifiedAt);
  }

  /** Would be ready, but the owner has not verified the tailored resume yet (owner rule: no submission before that). */
  async awaitingResumeVerification(minScore: number, requireApply: boolean): Promise<Application[]> {
    if (!this.verificationRequired()) return [];
    return (await this.passingGuardRails(minScore, requireApply)).filter((x) => !x.resumeVerifiedAt);
  }

  private verificationRequired(): boolean {
    return this.settingsService.getRaw().apply?.requireResumeVerification !== false;
  }

  /** Every application that went out or is on its way (applied, being filled, waiting for the owner's confirm). */
  private async applicationHistory(): Promise<PastApplication[]> {
    const rows = await this.appRepo.find({
      where: [{ status: ApplicationStatus.APPLIED }, { status: ApplicationStatus.APPLYING }, { status: ApplicationStatus.AWAITING_CONFIRMATION }],
      relations: ['job'],
    });
    return rows.filter((r) => r.job).map((r) => ({ company: r.job.company, title: r.job.title, at: new Date(r.appliedAt || r.updatedAt || r.createdAt) }));
  }

  private async passingGuardRails(minScore: number, requireApply: boolean): Promise<Application[]> {
    const apps = await this.appRepo.find({ where: { status: ApplicationStatus.ASSESSED }, relations: ['job'] });
    return apps
      .filter((x) => x.job && x.job.isEasyApply && !x.job.alreadyApplied && !x.job.isClosed && !!x.resumePath)
      // A job queued again (pending) or skipped keeps its old application row; that assessment is stale, so it is
      // neither applied nor listed for the resume check until Claude Desktop submits a fresh one.
      .filter((x) => x.job.assessmentStatus === AssessmentStatus.DONE)
      .filter((x) => !(x.resumeCheck && x.resumeCheck.ok === false))
      .filter((x) => (x.job.assessmentScore ?? 0) >= minScore || x.job.ownerShared || (x.job.preScoreReasons || []).some((r) => /^Owner pick/.test(r)))
      .filter((x) => !requireApply || x.job.assessmentVerdict === 'apply')
      // Owner rule 2026-11-09: little-applied jobs first (Hirist pages record "<n> applications"), then by score.
      // Jobs the owner shared himself (2026-12-28) go before everything else.
      .sort((p, q) => Number(!!q.job.ownerShared) - Number(!!p.job.ownerShared) || fewApplicants(q.job) - fewApplicants(p.job) || (q.job.assessmentScore ?? 0) - (p.job.assessmentScore ?? 0));
  }

  // ------------------------------------------------------------- watchdog

  /** The LinkedIn tab's URL when it shows a sign-in page or security check, else null (also null when unknown). */
  private async linkedInBlockedUrl(): Promise<string | null> {
    const st: any = await this.browserService.status().catch(() => null);
    if (!st?.connected) return null;
    // Any tab on a LinkedIn checkpoint counts: the status page pick can land on a job tab that redirects a moment later.
    const wall = (st.tabs || []).map((t: { url: string }) => t.url).find((u: string) => /linkedin\.com\/(checkpoint|login|authwall|uas\/login)/.test(u || ''));
    if (wall) return wall;
    if (st.loggedIn !== false) return null;
    return String(st.linkedinTabUrl || '');
  }

  /** Returns true when the LinkedIn app is reachable; restarts it when wedged (if allowed). */
  private async watchdog(restart: boolean): Promise<boolean> {
    const st = await this.browserService.status();
    if (st.connected) {
      this.watchdogFailures = 0;
      return true;
    }
    this.watchdogFailures++;
    this.log('warn', `LinkedIn browser not reachable (${this.watchdogFailures}x): ${(st.error || '').slice(0, 120)}`);
    // "connectOverCDP: Timeout" while the HTTP endpoint answers = the app's DevTools websocket is
    // wedged (happens after a backend restart). That never heals by itself, so restart at once.
    const wedged = /connectOverCDP: Timeout/i.test(st.error || '');
    if (!restart || (this.watchdogFailures < 2 && !wedged)) return false;
    if (this.lastRestartAt && Date.now() - this.lastRestartAt.getTime() < 10 * 60000) return false; // at most once per 10 min
    this.lastRestartAt = new Date();
    // Owner rule 2026-11-10: LinkedIn runs in the AutoApply Chrome; start that Chrome (a no-op when it is up) instead of the app.
    const useApp = this.browserService.useApp;
    this.log('warn', useApp ? 'Force-restarting the LinkedIn app' : 'Starting the AutoApply Chrome for LinkedIn');
    const linux = process.platform !== 'win32';
    const script = path.resolve(process.cwd(), '..', 'scripts', linux ? 'start-chrome.sh' : useApp ? 'start-linkedin-app.ps1' : 'start-chrome.ps1');
    const args = useApp && !linux ? ['-Force'] : linux ? ['https://www.linkedin.com/jobs/'] : ['-Url', 'https://www.linkedin.com/jobs/'];
    await new Promise<void>((resolve) => {
      const p = linux
        ? spawn('bash', [script, ...args], { stdio: 'ignore', detached: true })
        : spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { stdio: 'ignore', windowsHide: true });
      p.on('exit', () => resolve());
      p.on('error', () => resolve());
      setTimeout(resolve, 90000);
    });
    await sleep(15000);
    const after = await this.browserService.status();
    if (after.connected) {
      this.watchdogFailures = 0;
      this.log('info', 'LinkedIn browser restarted and reachable again');
      return true;
    }
    this.log('error', 'LinkedIn browser still unreachable after restart; needs a human');
    return false;
  }
}
