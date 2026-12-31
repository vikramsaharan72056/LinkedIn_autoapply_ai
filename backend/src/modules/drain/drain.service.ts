import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Job, JobPlatform, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { SettingsService } from '../settings/settings.service';
import { AssessmentService } from '../assessment/assessment.service';
import { AutopilotService } from '../autopilot/autopilot.service';
import { AlertService } from '../alerts/alert.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { HiristJudgeService } from '../hirist-judge/hirist-judge.service';
import { LocalJudgeService } from '../local-judge/local-judge.service';

export type DrainLane = 'linkedin' | 'hirist' | 'jobsearch';
export const DRAIN_LANES: DrainLane[] = ['linkedin', 'hirist', 'jobsearch'];
export const LANE_LABEL: Record<DrainLane, string> = { linkedin: 'LinkedIn', hirist: 'Hirist', jobsearch: 'Job Search' };

/**
 * idle        nothing running
 * running     dropping / queuing / applying right now
 * waiting     nothing the engine can do: the owner's turn (Claude Desktop prompt, resume checks, held reviews)
 * paused      the daily apply cap is reached; resumes after midnight or when the owner raises the cap
 * done        the list is empty: every job ended applied, dropped or failed
 * stopped     stopped by the owner
 * unavailable the lane's engine is not deployed (Job Search drain endpoint missing)
 * error       the last tick threw; the loop keeps retrying
 */
export type LaneState = 'idle' | 'running' | 'waiting' | 'paused' | 'done' | 'stopped' | 'unavailable' | 'error';

export interface LaneCounts {
  /** Unassessed, eligible, not yet queued (the next tick queues them). */
  toAssess: number;
  /** In the Claude Desktop queue. */
  queued: number;
  /** Pass the guard rails, wait for the owner's resume check. */
  toVerify: number;
  /** Verified: autopilot applies on the next cycle. */
  ready: number;
  /** Wizard held at Review for the owner, or blocked by a failing PDF check. */
  held: number;
  failed: number;
  applied: number;
  appliedToday: number;
  /** Dropped by this run. */
  dropped: number;
  /** What the next tick would drop (preview). */
  willDrop: number;
}

export interface LaneStatus {
  lane: DrainLane;
  label: string;
  state: LaneState;
  message: string;
  startedAt?: string;
  finishedAt?: string;
  lastTickAt?: string;
  counts: LaneCounts;
  log: { at: string; message: string }[];
  /** Job Search: the framework's own drain status, mirrored as-is. */
  remote?: Record<string, any> | null;
}

interface Drop {
  job: Job;
  app?: Application | null;
  reason: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emptyCounts = (): LaneCounts => ({ toAssess: 0, queued: 0, toVerify: 0, ready: 0, held: 0, failed: 0, applied: 0, appliedToday: 0, dropped: 0, willDrop: 0 });
const ACTIVE: LaneState[] = ['running', 'waiting', 'paused', 'error'];

/**
 * "Finish everything": drives every job of a board to a terminal state (applied, dropped or failed) and keeps
 * going until the list is empty. Per lane, every tick: drop what can never be applied (closed, already applied,
 * no Easy Apply, posting guard, pre-score below the assess floor, assessed below the apply floor), queue every
 * remaining unassessed job for Claude Desktop, run an autopilot cycle while verified applications are ready,
 * and nudge the owner for the Desktop prompt and the resume checks. Lanes run side by side; the apply engine
 * itself serialises (one LinkedIn view, one Hirist Chrome). Nothing is submitted without the owner's resume
 * verification (unless that is switched off in Settings), and the daily cap is respected: the run pauses at
 * the cap and the owner raises it deliberately. The Job Search lane delegates to the framework's own drain.
 * State is persisted so a backend restart resumes running lanes.
 */
@Injectable()
export class DrainService implements OnModuleInit {
  private readonly logger = new Logger(DrainService.name);
  private readonly statePath = path.resolve(process.cwd(), 'data', 'drain.json');
  private lanes: Record<DrainLane, LaneStatus> = {
    linkedin: this.blank('linkedin'),
    hirist: this.blank('hirist'),
    jobsearch: this.blank('jobsearch'),
  };
  private loops = new Set<DrainLane>();
  private desktopNudgedAt = 0;
  private verifyNudgedAt = 0;
  private heldNudgedAt = 0;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly settingsService: SettingsService,
    private readonly assessment: AssessmentService,
    private readonly autopilot: AutopilotService,
    private readonly alerts: AlertService,
    private readonly eventsGateway: EventsGateway,
    private readonly hiristJudge: HiristJudgeService,
    private readonly localJudge: LocalJudgeService,
  ) {}

  private blank(lane: DrainLane): LaneStatus {
    return { lane, label: LANE_LABEL[lane], state: 'idle', message: '', counts: emptyCounts(), log: [], remote: null };
  }

  onModuleInit() {
    try {
      if (fs.existsSync(this.statePath)) {
        const saved = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as { lanes?: Partial<Record<DrainLane, LaneStatus>> };
        for (const lane of DRAIN_LANES) {
          const s = saved.lanes?.[lane];
          if (s) this.lanes[lane] = { ...this.blank(lane), ...s, counts: { ...emptyCounts(), ...(s.counts || {}) } };
        }
      }
    } catch (err: any) {
      this.logger.warn(`Could not load drain state: ${err.message}`);
    }
    for (const lane of DRAIN_LANES) {
      if (ACTIVE.includes(this.lanes[lane].state)) {
        this.note(lane, 'Resumed after a backend restart');
        this.runLoop(lane);
      }
    }
  }

  private save() {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify({ lanes: this.lanes }, null, 2));
    } catch {
      /* ignore */
    }
  }

  private note(lane: DrainLane, message: string) {
    const l = this.lanes[lane];
    l.log.push({ at: new Date().toISOString(), message });
    if (l.log.length > 40) l.log.splice(0, l.log.length - 40);
    this.logger.log(`[${LANE_LABEL[lane]}] ${message}`);
    this.eventsGateway.server?.emit('hunt:status', { stage: 'finish', status: `${LANE_LABEL[lane]}: ${message}`, timestamp: new Date().toLocaleTimeString() });
    this.eventsGateway.server?.emit('drain:update', { lane, message });
  }

  // ------------------------------------------------------------------ public API

  async status(): Promise<{ lanes: LaneStatus[]; anyRunning: boolean; dailyApplyCap: number; verificationRequired: boolean }> {
    const a = this.settingsService.getRaw().autopilot;
    const lanes: LaneStatus[] = [];
    for (const lane of DRAIN_LANES) {
      const l = this.lanes[lane];
      if (lane !== 'jobsearch' && !ACTIVE.includes(l.state)) {
        // Idle lanes show live counts and what a run would drop, so the owner knows before pressing Start.
        try {
          const plan = await this.plan(lane);
          l.counts = { ...(await this.counts(lane)), dropped: l.counts.dropped, willDrop: plan.drops.length };
        } catch {
          /* keep the last counts */
        }
      }
      lanes.push(l);
    }
    return { lanes, anyRunning: lanes.some((l) => ACTIVE.includes(l.state)), dailyApplyCap: a.dailyApplyCap, verificationRequired: this.settingsService.getRaw().apply?.requireResumeVerification !== false };
  }

  /** What a run would do right now for one lane, without doing it. */
  async preview(lane: DrainLane): Promise<{ lane: DrainLane; counts: LaneCounts; drops: { title: string; company: string; reason: string }[]; queue: number; byReason: Record<string, number> }> {
    if (lane === 'jobsearch') return { lane, counts: this.lanes.jobsearch.counts, drops: [], queue: 0, byReason: {} };
    const plan = await this.plan(lane);
    const byReason: Record<string, number> = {};
    for (const d of plan.drops) byReason[d.reason] = (byReason[d.reason] || 0) + 1;
    const counts = { ...(await this.counts(lane)), dropped: this.lanes[lane].counts.dropped, willDrop: plan.drops.length };
    return { lane, counts, drops: plan.drops.slice(0, 50).map((d) => ({ title: d.job.title, company: d.job.company, reason: d.reason })), queue: plan.queue.length, byReason };
  }

  async start(lanes: DrainLane[] = DRAIN_LANES, opts: { dailyApplyCap?: number } = {}): Promise<{ started: DrainLane[]; alreadyRunning: DrainLane[]; dailyApplyCap: number }> {
    const settings = this.settingsService.getRaw();
    if (opts.dailyApplyCap !== undefined && Number.isFinite(opts.dailyApplyCap) && opts.dailyApplyCap > 0 && opts.dailyApplyCap !== settings.autopilot.dailyApplyCap) {
      // An explicit owner decision from the board or the command bar, persisted like any settings change.
      this.settingsService.updateSettings({ autopilot: { ...settings.autopilot, dailyApplyCap: Math.floor(opts.dailyApplyCap) } } as any);
      this.logger.log(`Daily apply cap set to ${Math.floor(opts.dailyApplyCap)} by the owner for the Finish everything run`);
    }
    const started: DrainLane[] = [];
    const alreadyRunning: DrainLane[] = [];
    for (const lane of lanes.filter((l) => DRAIN_LANES.includes(l))) {
      const l = this.lanes[lane];
      if (ACTIVE.includes(l.state)) {
        alreadyRunning.push(lane);
        continue;
      }
      this.lanes[lane] = { ...this.blank(lane), state: 'running', message: 'Starting', startedAt: new Date().toISOString(), log: l.log.slice(-10) };
      this.note(lane, 'Finish everything started');
      started.push(lane);
      this.runLoop(lane);
    }
    this.save();
    return { started, alreadyRunning, dailyApplyCap: this.settingsService.getRaw().autopilot.dailyApplyCap };
  }

  async stop(lanes: DrainLane[] = DRAIN_LANES): Promise<{ stopped: DrainLane[] }> {
    const stopped: DrainLane[] = [];
    for (const lane of lanes.filter((l) => DRAIN_LANES.includes(l))) {
      const l = this.lanes[lane];
      if (!ACTIVE.includes(l.state)) continue;
      l.state = 'stopped';
      l.message = 'Stopped by you';
      l.finishedAt = new Date().toISOString();
      this.note(lane, 'Stopped by the owner');
      if (lane === 'jobsearch') await this.jobsearchCall('POST', '/jobsearch/drain/stop').catch(() => undefined);
      stopped.push(lane);
    }
    this.save();
    return { stopped };
  }

  // ------------------------------------------------------------------ the loop

  private async runLoop(lane: DrainLane) {
    if (this.loops.has(lane)) return;
    this.loops.add(lane);
    try {
      if (lane === 'jobsearch') await this.jobsearchStart();
      while (ACTIVE.includes(this.lanes[lane].state)) {
        let delayMs = 20_000;
        try {
          delayMs = lane === 'jobsearch' ? await this.tickJobSearch() : await this.tickBoard(lane);
        } catch (err: any) {
          const l = this.lanes[lane];
          l.state = 'error';
          l.message = `Last tick failed: ${String(err?.message || err).slice(0, 160)}; retrying`;
          this.note(lane, l.message);
          delayMs = 30_000;
        }
        this.lanes[lane].lastTickAt = new Date().toISOString();
        this.save();
        // Sleep in short slices so a Stop is honoured quickly.
        const until = Date.now() + delayMs;
        while (Date.now() < until && ACTIVE.includes(this.lanes[lane].state)) await sleep(1000);
      }
    } finally {
      this.loops.delete(lane);
      this.save();
    }
  }

  private platformOf(lane: DrainLane): JobPlatform {
    return lane === 'hirist' ? JobPlatform.HIRIST : JobPlatform.LINKEDIN;
  }

  /** Lanes judged on this laptop (no Claude Desktop): Hirist by its rules judge, LinkedIn by the local judge. */
  private judgeLane(lane: DrainLane): boolean {
    return (lane === 'hirist' && this.hiristJudge.enabled) || (lane === 'linkedin' && this.localJudge.enabled);
  }

  /** One pass for a database-backed lane (LinkedIn, Hirist). Returns the delay before the next pass. */
  private async tickBoard(lane: DrainLane): Promise<number> {
    const l = this.lanes[lane];
    const a = this.settingsService.getRaw().autopilot;
    l.state = 'running';

    // 1. Drop what can never be applied.
    const plan = await this.plan(lane);
    if (plan.drops.length) await this.dropMany(lane, plan.drops);

    // 2. Hirist with the internal judge: decide apply/drop here. Otherwise queue every remaining unassessed job for
    //    Claude Desktop (no per-cycle cap here: the point is to empty the list).
    if (lane === 'linkedin' && this.localJudge.enabled) {
      if (plan.queue.length) await this.assessment.queueForAssessment(plan.queue.map((j) => j.id));
      const r = await this.localJudge.run();
      if (r.judged || r.dropped) this.note(lane, `Judged ${r.judged} on this laptop: ${r.apply} apply, ${r.maybe} maybe, ${r.dropped} dropped`);
    } else if (this.judgeLane(lane)) {
      const r = await this.hiristJudge.run().catch((err: any) => {
        if (!/already running/i.test(String(err?.message))) throw err;
        return null;
      });
      if (r && r.judged) this.note(lane, `Judged ${r.judged}: ${r.inScope} in scope (standing resume), ${r.outOfScope} dropped as out of scope`);
    } else if (plan.queue.length) {
      await this.assessment.queueForAssessment(plan.queue.map((j) => j.id));
      this.note(lane, `Queued ${plan.queue.length} job(s) for Claude Desktop`);
    }

    // 3. Where things stand now.
    let c = await this.counts(lane);
    l.counts = { ...c, dropped: l.counts.dropped, willDrop: 0 };

    // 4. The owner's turns.
    const queuedAll = await this.jobRepo.count({ where: { assessmentStatus: AssessmentStatus.PENDING } });
    if (c.queued > 0 && !this.judgeLane(lane)) this.nudgeDesktop(queuedAll);
    if (c.toVerify > 0) this.nudgeVerify(c.toVerify, lane);
    if (c.held > 0) this.nudgeHeld(c.held, lane);

    // 5. Apply while verified applications are ready.
    let delay = 20_000;
    if (c.ready > 0) {
      if (c.appliedToday >= a.dailyApplyCap) {
        l.state = 'paused';
        l.message = `Daily cap reached (${c.appliedToday} of ${a.dailyApplyCap} applied today); ${c.ready} ready. Resumes after midnight, or raise the cap and the run continues.`;
        delay = 5 * 60_000;
      } else if (this.autopilot.isRunning) {
        l.message = `Autopilot cycle in progress; ${c.ready} ready to apply`;
        delay = 15_000;
      } else if (this.autopilot.sessionActive) {
        // 2026-12-28: a drain cycle during a session held the LinkedIn view for Easy Apply, so the session's
        // notifications/feed/hiring/search steps all failed "view is busy" (32 new jobs instead of ~150).
        // The session runs the autopilot itself after its scans; wait for it.
        l.message = `A session is running and applies after its scans; ${c.ready} ready`;
        delay = 30_000;
      } else {
        l.message = `Applying: ${c.ready} ready`;
        try {
          const summary = await this.autopilot.runCycle();
          this.note(lane, `Autopilot cycle: ${summary}`);
        } catch (err: any) {
          if (!/already running/i.test(String(err?.message))) throw err;
        }
        c = await this.counts(lane);
        l.counts = { ...c, dropped: l.counts.dropped, willDrop: 0 };
        delay = c.ready > 0 ? 5_000 : 20_000;
      }
    }

    // 6. Finished, or waiting for the owner?
    const nothingLeft = c.toAssess === 0 && c.queued === 0 && c.ready === 0 && c.toVerify === 0 && c.held === 0 && plan.drops.length === 0 && plan.queue.length === 0;
    if (nothingLeft) {
      // Keep watching instead of stopping (2026-11-23: the LinkedIn lane stopped at "done" while sessions kept
      // bringing in new jobs, so nothing judged or applied them until someone restarted it).
      const wasEmpty = /^List empty/.test(l.message || '');
      l.state = 'waiting';
      l.message = `List empty: ${c.applied} applied in total, ${l.counts.dropped} dropped by this run${c.failed ? `, ${c.failed} failed (see Applications)` : ''}. Watching for new jobs.`;
      if (!wasEmpty) {
        l.finishedAt = new Date().toISOString();
        this.note(lane, l.message);
        this.alerts.raise('info', `${LANE_LABEL[lane]}: every job is finished for now. ${l.message}`, { repeat: 1 });
      }
      return 3 * 60_000;
    }
    if (l.state !== 'paused' && c.ready === 0) {
      const parts: string[] = [];
      if (c.queued) parts.push(`${c.queued} in the Claude Desktop queue`);
      if (c.toVerify) parts.push(`${c.toVerify} waiting for your resume check`);
      if (c.held) parts.push(`${c.held} held for your review`);
      if (c.toAssess) parts.push(`${c.toAssess} to queue`);
      l.state = 'waiting';
      l.message = parts.length ? `Your turn: ${parts.join(', ')}.` : 'Waiting for the engine';
      delay = 30_000;
    }
    return delay;
  }

  // ------------------------------------------------------------------ planning and counting

  private eligible(j: Job, minPre: number): string | null {
    if (j.isClosed) return 'closed';
    if (j.alreadyApplied) return 'already applied on the site';
    const hasDetails = (j.jdText || '').length > 50;
    if (!hasDetails) return 'stub'; // no details captured yet: neither droppable nor assessable
    if (!j.isEasyApply) return 'no Easy Apply (external application)';
    // Owner rule 2026-12-28: a job the owner shared himself is never judged (only the facts above can stop it).
    if (j.ownerShared) return null;
    if ((j as any).guardRisk === 'high') return 'posting guard: high risk';
    if ((j.preScore ?? 0) < minPre) return `pre-score ${j.preScore ?? 0} below the assess floor ${minPre}`;
    return null;
  }

  /** What the next tick would drop and queue for one lane. */
  private async plan(lane: DrainLane): Promise<{ drops: Drop[]; queue: Job[] }> {
    const a = this.settingsService.getRaw().autopilot;
    const platform = this.platformOf(lane);
    const drops: Drop[] = [];
    const queue: Job[] = [];
    // The judged Hirist lane ignores the pre-score floor: the rules decide in or out of scope.
    const minPre = this.judgeLane(lane) ? -1 : a.minPreScoreToAssess;
    const open = await this.jobRepo.find({ where: { platform, assessmentStatus: In([AssessmentStatus.NONE, AssessmentStatus.PENDING]) } });
    for (const j of open) {
      const reason = this.eligible(j, minPre);
      if (reason === 'stub') continue;
      if (reason) drops.push({ job: j, reason });
      else if (j.assessmentStatus === AssessmentStatus.NONE) queue.push(j);
    }
    // Assessed, but below the apply floor (or closed since): they would sit forever otherwise.
    const assessed = await this.appRepo.createQueryBuilder('app').innerJoinAndSelect('app.job', 'job').where('job.platform = :p', { p: platform }).andWhere('app.status = :s', { s: ApplicationStatus.ASSESSED }).getMany();
    for (const app of assessed) {
      const j = app.job;
      if (!j || j.assessmentStatus !== AssessmentStatus.DONE) continue;
      let reason: string | null = null;
      if (j.isClosed) reason = 'closed';
      else if (j.alreadyApplied) reason = 'already applied on the site';
      else if (!j.isEasyApply) reason = 'no Easy Apply (external application)';
      else if (!j.ownerShared && (j.assessmentScore ?? 0) < a.minScoreToApply) reason = `assessed ${j.assessmentScore ?? 0}, below the apply floor ${a.minScoreToApply}`;
      else if (!j.ownerShared && a.requireVerdictApply && j.assessmentVerdict !== 'apply') reason = `verdict "${j.assessmentVerdict}"`;
      if (reason) drops.push({ job: j, app, reason });
    }
    return { drops, queue };
  }

  private async counts(lane: DrainLane): Promise<LaneCounts> {
    const s = this.settingsService.getRaw();
    const a = s.autopilot;
    const verificationRequired = s.apply?.requireResumeVerification !== false;
    const platform = this.platformOf(lane);
    const c = emptyCounts();
    const open = await this.jobRepo.find({ where: { platform, assessmentStatus: In([AssessmentStatus.NONE, AssessmentStatus.PENDING]) } });
    const judged = this.judgeLane(lane);
    for (const j of open) {
      // On the judged Hirist lane a job still marked pending is simply waiting for the next judge pass.
      if (j.assessmentStatus === AssessmentStatus.PENDING && !judged) c.queued++;
      else if (this.eligible(j, judged ? -1 : a.minPreScoreToAssess) === null) c.toAssess++;
    }
    const apps = await this.appRepo.createQueryBuilder('app').innerJoinAndSelect('app.job', 'job').where('job.platform = :p', { p: platform }).getMany();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    for (const app of apps) {
      const j = app.job;
      switch (app.status) {
        case ApplicationStatus.APPLIED:
          c.applied++;
          if (app.appliedAt && new Date(app.appliedAt) >= startOfToday) c.appliedToday++;
          break;
        case ApplicationStatus.FAILED:
          c.failed++;
          break;
        case ApplicationStatus.AWAITING_CONFIRMATION:
          c.held++;
          break;
        case ApplicationStatus.ASSESSED: {
          if (!j || j.assessmentStatus !== AssessmentStatus.DONE || !j.isEasyApply || j.alreadyApplied || j.isClosed || !app.resumePath) break;
          const passes = (j.assessmentScore ?? 0) >= a.minScoreToApply && (!a.requireVerdictApply || j.assessmentVerdict === 'apply');
          if (!passes) break; // dropped on the next tick
          if (app.resumeCheck && (app.resumeCheck as any).ok === false) {
            c.held++; // the PDF check failed: the owner rebuilds or drops it
            break;
          }
          if (verificationRequired && !app.resumeVerifiedAt) c.toVerify++;
          else c.ready++;
          break;
        }
        default:
          break;
      }
    }
    return c;
  }

  private async dropMany(lane: DrainLane, drops: Drop[]) {
    const stamp = new Date().toLocaleString();
    const byReason: Record<string, number> = {};
    for (const d of drops) {
      const note = `Dropped by Finish everything: ${d.reason} (${stamp})`;
      d.job.assessmentStatus = AssessmentStatus.SKIPPED;
      d.job.filterReason = note;
      (d.job as any).assessPriority = 0;
      await this.jobRepo.save(d.job);
      const app = d.app ?? (await this.appRepo.findOne({ where: { jobId: d.job.id } }));
      if (app && app.status !== ApplicationStatus.APPLIED && app.status !== ApplicationStatus.APPLYING && app.status !== ApplicationStatus.AWAITING_CONFIRMATION) {
        app.status = ApplicationStatus.SKIPPED;
        app.notes = note;
        await this.appRepo.save(app);
      }
      byReason[d.reason] = (byReason[d.reason] || 0) + 1;
    }
    this.lanes[lane].counts.dropped += drops.length;
    this.note(lane, `Dropped ${drops.length}: ${Object.entries(byReason).map(([r, n]) => `${n} ${r}`).join('; ')}`);
    this.eventsGateway.server?.emit('jobs:scanned', { jobs: [] });
  }

  // ------------------------------------------------------------------ owner nudges (rate-limited)

  private nudgeDesktop(queued: number) {
    if (Date.now() - this.desktopNudgedAt < 10 * 60_000) return;
    this.desktopNudgedAt = Date.now();
    // Local-only (owner 2026-10-31, confirmed 2026-11-23): no Claude Desktop step; the local judge takes queued jobs.
    this.logger.log(`${queued} job(s) queued for assessment; the local judge takes them on its next pass`);
  }

  private nudgeVerify(n: number, lane: DrainLane) {
    if (Date.now() - this.verifyNudgedAt < 15 * 60_000) return;
    this.verifyNudgedAt = Date.now();
    this.alerts.raise('info', `${n} tailored resume${n === 1 ? '' : 's'} on the ${LANE_LABEL[lane]} board wait for your check: open "Resume to verify" in the Autopilot card, read the PDF, press "Verified, apply now".`, { repeat: 1 });
  }

  private nudgeHeld(n: number, lane: DrainLane) {
    if (Date.now() - this.heldNudgedAt < 15 * 60_000) return;
    this.heldNudgedAt = Date.now();
    this.alerts.raise('info', `${n} ${LANE_LABEL[lane]} application${n === 1 ? ' is' : 's are'} held for your review (Review step or a failing PDF check).`, { repeat: 1 });
  }

  // ------------------------------------------------------------------ Job Search lane (the framework's own drain)

  private jobsearchBase(): string {
    return `http://127.0.0.1:${process.env.PORT || 3000}`;
  }

  private async jobsearchCall(method: 'GET' | 'POST', route: string, body?: unknown): Promise<{ status: number; data: any }> {
    const res = await fetch(`${this.jobsearchBase()}${route}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  private async jobsearchStart() {
    const l = this.lanes.jobsearch;
    const a = this.settingsService.getRaw().autopilot;
    try {
      const r = await this.jobsearchCall('POST', '/jobsearch/drain', { minScore: a.minScoreToApply });
      if (r.status === 404) {
        l.state = 'unavailable';
        l.message = 'The Job Search drain endpoint is not deployed yet (that module is being extended); start this lane again later.';
        this.note('jobsearch', l.message);
        return;
      }
      if (r.status >= 400) {
        const msg = typeof r.data === 'object' && r.data?.message ? r.data.message : String(r.data).slice(0, 160);
        if (/already|running/i.test(msg)) this.note('jobsearch', `Framework drain already running: ${msg}`);
        else throw new Error(msg);
      } else this.note('jobsearch', 'Framework drain started (scrape, rank, draft an application per qualifying job)');
    } catch (err: any) {
      l.state = 'error';
      l.message = `Could not start the Job Search drain: ${String(err?.message || err).slice(0, 160)}; retrying`;
      this.note('jobsearch', l.message);
    }
  }

  private async tickJobSearch(): Promise<number> {
    const l = this.lanes.jobsearch;
    if (l.state === 'error') {
      await this.jobsearchStart();
      if (l.state !== 'error') l.state = 'running';
      return 30_000;
    }
    const r = await this.jobsearchCall('GET', '/jobsearch/drain/status');
    if (r.status === 404) {
      l.state = 'unavailable';
      l.message = 'The Job Search drain endpoint is not deployed yet; start this lane again later.';
      return 0;
    }
    if (r.status >= 400) throw new Error(typeof r.data === 'object' && r.data?.message ? r.data.message : `HTTP ${r.status}`);
    const d = (r.data || {}) as Record<string, any>;
    l.remote = d;
    const done = Array.isArray(d.done) ? d.done.length : Number(d.done ?? d.drafted ?? 0) || 0;
    const failed = Array.isArray(d.failed) ? d.failed.length : Number(d.failed ?? 0) || 0;
    const queue = Array.isArray(d.queue) ? d.queue.length : Number(d.queue ?? d.remaining ?? 0) || 0;
    l.counts = { ...emptyCounts(), applied: done, failed, queued: queue, ready: d.running ? 1 : 0 };
    if (d.running) {
      l.state = 'running';
      l.message = `Framework: ${d.phase || 'working'}${d.current ? ` (${typeof d.current === 'string' ? d.current : d.current.company || d.current.url || ''})` : ''}; ${done} drafted, ${queue} to go`;
      return 20_000;
    }
    if (!l.startedAt || !d.startedAt || new Date(d.startedAt) < new Date(l.startedAt)) {
      // The framework has no run of ours yet (the start call was refused or is still being set up): keep polling.
      l.state = 'running';
      l.message = d.note ? `Framework: ${String(d.note).slice(0, 160)}` : 'Waiting for the framework drain to start';
      return 20_000;
    }
    l.state = d.phase === 'failed' ? 'error' : 'done';
    l.finishedAt = new Date().toISOString();
    l.message = `Framework drain ${d.phase === 'failed' ? 'failed' : d.phase === 'stopped' ? 'stopped' : 'finished'}: ${done} application${done === 1 ? '' : 's'} drafted${failed ? `, ${failed} failed` : ''}${d.note ? ` (${String(d.note).slice(0, 140)})` : ''}. Drafts are submitted by you on each portal with the PDFs (the framework never submits).`;
    if (d.phase === 'failed') {
      l.state = 'stopped'; // terminal: the owner restarts the lane after fixing the note
      this.note('jobsearch', l.message);
      return 0;
    }
    this.note('jobsearch', l.message);
    this.alerts.raise('info', `Job Search: ${l.message}`, { repeat: 1 });
    return 0;
  }
}
