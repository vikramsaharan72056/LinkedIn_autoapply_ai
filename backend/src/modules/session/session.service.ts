import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThanOrEqual } from 'typeorm';
import { Interval } from '@nestjs/schedule';
import { Job, AssessmentStatus } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { AlertService } from '../alerts/alert.service';
import { EmailAlertsService } from '../email-alerts/email-alerts.service';
import { LinkedInNotificationsService } from '../linkedin/linkedin-notifications.service';
import { LinkedInSavedJobsService } from '../linkedin/linkedin-saved-jobs.service';
import { LinkedInFeedService } from '../linkedin/linkedin-feed.service';
import { LinkedInHiringService } from '../linkedin/linkedin-hiring.service';
import { HiristLink } from '../hirist/hirist-link';
import { LinkedInJobsService } from '../linkedin/linkedin-jobs.service';
import { AutopilotService } from '../autopilot/autopilot.service';
import { BrowserService } from '../browser/browser.service';
import { EasyApplyService } from '../easy-apply/easy-apply.service';
import { PostsService } from '../posts/posts.service';
import { ContractsService } from '../contracts/contracts.service';
import { OutreachService } from '../outreach/outreach.service';
import { BriefingService } from './briefing.service';
import * as fs from 'fs';
import * as path from 'path';

export type SessionPhase = 'idle' | 'alerting' | 'briefing' | 'email' | 'notifications' | 'saved' | 'feed' | 'hiring' | 'hirist' | 'connect' | 'connections' | 'search' | 'contracts' | 'autopilot' | 'post' | 'applying' | 'finishing';

export interface SessionSummary {
  startedAt: string;
  endedAt?: string;
  jobsBefore: number;
  jobsAfter: number;
  queuedForDesktop: number;
  appliedBefore: number;
  appliedAfter: number;
  questionsAsked: number;
  errors: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The timing system: every N hours a 30-minute "session" runs the whole pipeline while the owner
 * is told to pay attention (spoken alert): email alerts -> LinkedIn notifications -> the owner's
 * saved jobs (Job tracker) -> hiring contacts -> saved job searches -> Autopilot (queue for Claude Desktop, apply what is assessed),
 * then keeps applying as assessments land until the window closes, and ends with a spoken summary.
 * Between sessions the background pings stay quiet.
 */
@Injectable()
export class SessionService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SessionService.name);
  private active = false;
  private stopRequested = false;
  private phase: SessionPhase = 'idle';
  private startedAt: Date | null = null;
  private endsAt: Date | null = null;
  private lastStartedAt: Date | null = null;
  /** Safe deploys (owner 2026-12-30): steps finished in the running session, saved so a restart resumes instead of starting over. */
  private inProgress: { startedAt: string; trigger: string; done: number[] } | null = null;
  private interrupted: { startedAt: string; trigger: string; done: number[] } | null = null;
  private stepIndex = 0;
  private resumeSkip = new Set<number>();
  private lastSummary: SessionSummary | null = null;
  private current: SessionSummary | null = null;
  private log: { at: string; message: string }[] = [];
  private readonly statePath = path.resolve(process.cwd(), 'data', 'session.json');
  /** Index of the next saved search to scan; searches rotate across sessions under a time budget (2026-12-29). */
  private searchCursor = 0;

  private loadState(): void {
    try {
      if (fs.existsSync(this.statePath)) {
        const st = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
        if (st.lastStartedAt) this.lastStartedAt = new Date(st.lastStartedAt);
        if (st.lastSummary) this.lastSummary = st.lastSummary;
        if (typeof st.searchCursor === 'number') this.searchCursor = st.searchCursor;
        if (st.inProgress?.startedAt && !this.active) this.interrupted = st.inProgress;
      }
    } catch {
      /* ignore */
    }
  }

  private saveState(): void {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify({ lastStartedAt: this.lastStartedAt, lastSummary: this.lastSummary, searchCursor: this.searchCursor, inProgress: this.inProgress }, null, 2));
    } catch {
      /* ignore */
    }
  }

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
    private readonly alerts: AlertService,
    private readonly emailAlerts: EmailAlertsService,
    private readonly notifications: LinkedInNotificationsService,
    private readonly savedJobs: LinkedInSavedJobsService,
    private readonly feed: LinkedInFeedService,
    private readonly hiring: LinkedInHiringService,
    private readonly hirist: HiristLink,
    private readonly linkedInJobs: LinkedInJobsService,
    private readonly autopilot: AutopilotService,
    private readonly browserService: BrowserService,
    private readonly easyApply: EasyApplyService,
    private readonly posts: PostsService,
    private readonly contracts: ContractsService,
    private readonly outreach: OutreachService,
    private readonly briefing: BriefingService,
  ) {}

  /** Owner 2026-12-30: after a restart, brief the owner on employer replies first (unless a session does it). */
  onApplicationBootstrap() {
    // A session cut off by a restart (deploy, crash) continues from the step it reached (owner 2026-12-30).
    this.loadState();
    this.stateLoaded = true;
    const cut = this.interrupted;
    const ceilingH = this.settingsService.getRaw().schedule.maxHours || 6;
    if (cut && Date.now() - new Date(cut.startedAt).getTime() < ceilingH * 3600_000) {
      setTimeout(() => {
        if (!this.active) this.start('resume').catch((e) => this.logger.error(`Session resume failed: ${e.message}`));
      }, 90_000);
    } else if (cut) {
      this.interrupted = null;
      this.inProgress = null;
      this.saveState();
    }
    setTimeout(() => {
      const last = this.briefing.last();
      if (this.active || (last && Date.now() - new Date(last.at).getTime() < 6 * 3600_000)) return;
      this.briefing.run().catch((e) => this.logger.warn(`Start-up briefing failed: ${e.message}`));
    }, 3 * 60_000);
  }

  get isActive(): boolean {
    return this.active;
  }

  status() {
    const s = this.settingsService.getRaw().schedule;
    const nextAt = this.nextStart();
    return {
      enabled: s.enabled,
      everyHours: s.everyHours,
      windowMinutes: s.windowMinutes,
      active: this.active,
      phase: this.phase,
      startedAt: this.startedAt,
      endsAt: this.endsAt,
      nextAt,
      inQuietHours: this.alerts.inQuietHours(),
      lastSummary: this.lastSummary,
      current: this.current,
      log: this.log.slice(-15),
    };
  }

  private nextStart(): Date | null {
    const s = this.settingsService.getRaw().schedule;
    if (!s.enabled) return null;
    if (this.active) return null;
    // Fixed daily start times (owner 2026-12-29) replace the every-N-hours rhythm when set.
    if (s.startTimes?.length) return this.nextFixedStart(s.startTimes);
    if (!this.lastStartedAt) return new Date();
    return new Date(this.lastStartedAt.getTime() + s.everyHours * 3600_000);
  }

  /** The slot that is due now (missed by under 8 hours and not yet started), else the next slot ahead. */
  private nextFixedStart(times: string[], now = new Date()): Date | null {
    const slots: Date[] = [];
    for (const dayOffset of [-1, 0, 1]) {
      for (const t of times) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim());
        if (!m) continue;
        const d = new Date(now);
        d.setDate(d.getDate() + dayOffset);
        d.setHours(Number(m[1]), Number(m[2]), 0, 0);
        slots.push(d);
      }
    }
    if (!slots.length) return null;
    slots.sort((a, b) => a.getTime() - b.getTime());
    const last = this.lastStartedAt?.getTime() ?? 0;
    // const catchUpMs = 4 * 3600_000;
    // 2026-12-30: the stack was down at 08:30 and back at 13:30; the owner wants a missed slot run on return (up to 8 h, the gap to the next slot).
    const catchUpMs = 8 * 3600_000;
    const due = slots.filter((d) => d.getTime() <= now.getTime() && now.getTime() - d.getTime() < catchUpMs && last < d.getTime());
    if (due.length) return due[due.length - 1];
    return slots.find((d) => d.getTime() > now.getTime()) ?? null;
  }

  private note(message: string) {
    this.logger.log(message);
    this.log.push({ at: new Date().toISOString(), message });
    if (this.log.length > 60) this.log.shift();
    this.eventsGateway.server?.emit('hunt:status', { stage: 'session', status: message, timestamp: new Date().toLocaleTimeString() });
    this.eventsGateway.server?.emit('session:update', this.status());
  }

  // ------------------------------------------------------------------ scheduler

  private stateLoaded = false;

  @Interval(60_000)
  async tick(): Promise<void> {
    if (!this.stateLoaded) {
      this.loadState();
      this.stateLoaded = true;
    }
    const s = this.settingsService.getRaw().schedule;
    // Gate the standalone background schedules: with sessions on, they only run inside a session.
    this.autopilot.sessionActive = this.active;
    this.autopilot.sessionMode = s.enabled;
    this.emailAlerts.sessionActive = this.active;
    this.emailAlerts.sessionMode = s.enabled;
    if (!s.enabled || this.active) return;
    const next = this.nextStart();
    if (!next || next.getTime() > Date.now()) return;
    if (this.alerts.inQuietHours()) return; // nobody to pay attention; try again after quiet hours
    this.start('schedule').catch((err) => this.logger.error(`Session failed: ${err.message}`));
  }

  async start(trigger: 'schedule' | 'manual' | 'resume' = 'manual'): Promise<SessionSummary> {
    if (this.active) throw new Error('A session is already running');
    const s = this.settingsService.getRaw().schedule;
    this.active = true;
    this.stopRequested = false;
    this.autopilot.sessionActive = true;
    this.emailAlerts.sessionActive = true;
    const resume = trigger === 'resume' ? this.interrupted : null;
    this.interrupted = null;
    // this.startedAt = new Date();
    // A resumed session keeps its original start (and so its safety ceiling) and skips the steps it already did.
    this.startedAt = resume ? new Date(resume.startedAt) : new Date();
    this.resumeSkip = new Set(resume?.done || []);
    this.stepIndex = 0;
    this.inProgress = { startedAt: this.startedAt.toISOString(), trigger: resume?.trigger || trigger, done: [...this.resumeSkip] };
    this.lastStartedAt = this.startedAt;
    this.saveState();
    // this.endsAt = new Date(this.startedAt.getTime() + s.windowMinutes * 60_000);
    // Owner 2026-12-29: untilDone sessions have no window, only a safety ceiling (maxHours, default 6).
    this.endsAt = new Date(this.startedAt.getTime() + (s.untilDone ? (s.maxHours || 6) * 60 : s.windowMinutes) * 60_000);
    const summary: SessionSummary = {
      startedAt: this.startedAt.toISOString(),
      jobsBefore: await this.jobRepo.count(),
      jobsAfter: 0,
      queuedForDesktop: 0,
      appliedBefore: await this.appliedToday(),
      appliedAfter: 0,
      questionsAsked: 0,
      errors: [],
    };
    this.current = summary;
    const acceptedConnections: string[] = [];
    const questionsBefore = this.easyApply.questionsAsked;
    try {
      this.phase = 'alerting';
      // this.note(`Session started (${trigger}); window ${s.windowMinutes} min`);
      if (resume) {
        this.note(`Session resumed after a restart: ${this.resumeSkip.size} step(s) already done are skipped`);
      } else {
        this.note(`Session started (${trigger}); ${s.untilDone ? `runs until done (ceiling ${s.maxHours || 6} h)` : `window ${s.windowMinutes} min`}`);
        this.alerts.raise(
          'session_start',
          'AutoApply session starting. It runs on its own; I will ask you only if a form question needs your answer.',
          { repeat: 3, intervalSec: 40 },
        );
      }

      // Owner 2026-12-30: first say what employers and recruiters sent (Gmail, LinkedIn messages and invitations), then run.
      await this.step('briefing', async () => {
        const b = await this.briefing.run();
        this.note(`Briefing: ${b.items.length} open item(s), ${b.newCount} new${b.errors.length ? ` (${b.errors.join('; ').slice(0, 160)})` : ''}`);
      });

      await this.step('email', async () => {
        const r = await this.emailAlerts.checkNow();
        this.note(`Email: ${r.newAlerts} new alert(s), ${r.processed} processed`);
      });
      await this.step('notifications', async () => {
        const r = await this.notifications.scan({ usePage: true, maxJobs: 30 });
        this.note(`Notifications: ${r.jobIdsFound} job id(s), ${r.saved} new`);
      });
      await this.step('saved', async () => {
        // The owner's own picks in the LinkedIn app (Job tracker: Saved + In Progress): import and queue them.
        const r = await this.savedJobs.scan({ maxJobs: 25 });
        this.note(`Saved jobs: ${r.found} listed${r.inProgress ? ` (${r.inProgress} in progress)` : ''}, ${r.saved} imported, ${r.queued.length} queued for assessment${r.warnings.length ? `; ${r.warnings[0].slice(0, 100)}` : ''}`);
      });
      await this.step('feed', async () => {
        // Hiring posts in the home feed: import the LinkedIn jobs they link to, keep the rest as leads for the board.
        const r = await this.feed.scan({ maxPosts: 60, scrolls: 12 });
        this.note(`Feed: ${r.postsSeen} post(s), ${r.hiringPosts} about hiring, ${r.saved} job(s) imported, ${r.newLeads} new lead(s)${r.warnings.length ? `; ${r.warnings[0].slice(0, 100)}` : ''}`);
      });
      await this.step('hiring', async () => {
        const r = await this.hiring.scan({ maxProfiles: 25, maxJobs: 25 });
        this.note(`Hiring contacts: ${r.profilesVisited} visited, ${r.saved} new`);
      });
      await this.step('hirist', async () => {
        // Hirist feed (hirist.tech) in the AutoApply Chrome; skipped when that Chrome is not running.
        const h = this.settingsService.getRaw().hirist;
        if (!h?.enabled) return;
        const st = await this.hirist.status();
        if (!st.connected) {
          this.note(`Hirist: skipped (${st.error || 'Chrome not running'})`);
          return;
        }
        const r = await this.hirist.scan({ pages: Math.min(2, h.feedPages || 2), maxDetails: Math.min(25, h.maxDetailsPerScan || 25) });
        this.note(`Hirist: ${r.seen} listed, ${r.saved} new, ${r.detailed} detailed${r.warnings.length ? ` (${r.warnings.length} warning(s))` : ''}`);
        // What recruiters did with earlier Hirist applications (2026-11-17: the board showed only silence before).
        const a = r.applied;
        if (a) {
          this.note(`Hirist applied jobs: ${a.rows} listed, ${a.opened} opened by recruiters${a.changes.length ? `; new: ${a.changes.map((c) => `${c.company} ${c.status}`).join(', ')}` : ''}`);
          for (const c of a.changes.filter((x) => x.kind === 'downloaded' || x.kind === 'shortlisted')) {
            this.alerts.raise(
              'employer_reply',
              `Hirist: ${c.recruiter || 'the recruiter'} ${c.kind === 'shortlisted' ? 'shortlisted you' : 'downloaded your resume'} for ${c.title} at ${c.company}. A Follow Up on Hirist now is worth it.`,
              { repeat: 2, intervalSec: 60 },
            );
          }
        }
      });
      await this.step('connect', async () => {
        // Owner rule 2026-11-09: a listed HR message is useless until the contact is connected, so request it now.
        const c = await this.outreach.connectNew();
        this.note(`HR connect: ${c.sent.length} request(s) sent, ${c.followed.length} followed (no Connect offered), ${c.failed.length} failed${c.capped ? '; daily limit reached, the rest go next session' : ''}${c.sent.length ? ` (${c.sent.join(', ')})` : ''}`);
      });
      await this.step('connections', async () => {
        // Pending HR connection requests: see who accepted (profile visits only, nothing is sent).
        const r = await this.outreach.checkPendingConnections({ maxProfiles: 10, olderThanHours: 12 });
        acceptedConnections.push(...r.accepted);
        this.note(`HR connections: ${r.checked} pending checked, ${r.accepted.length} accepted${r.accepted.length ? ` (${r.accepted.join(', ')})` : ''}`);
        // Replies to sent HR messages: read each conversation (at most once every 6 hours per contact).
        try {
          const rp = await this.outreach.checkReplies({ maxThreads: 10, olderThanHours: 6 });
          this.note(`HR replies: ${rp.checked} conversation(s) read, ${rp.replies.length} new repl${rp.replies.length === 1 ? 'y' : 'ies'}${rp.errors.length ? `, ${rp.errors.length} error(s)` : ''}`);
          for (const reply of rp.replies) {
            const ask = reply.emails.length ? ` They ask for an email to ${reply.emails[0]}; the draft is ready on the board.` : '';
            this.alerts.raise('info', `${reply.contact} from ${reply.company} replied to your message: "${reply.text.slice(0, 160)}".${ask}`, { repeat: 2, intervalSec: 60 });
          }
        } catch (err: any) {
          this.note(`HR replies: ${String(err.message).slice(0, 120)}`);
        }
        // Owner rule 2026-11-10: messages to accepted contacts go out on their own (settings.outreach.autoSend=false stops it).
        if (this.settingsService.getRaw().outreach?.autoSend !== false) {
          const sa = await this.outreach.sendAccepted();
          this.note(`HR messages: ${sa.sent.length} sent automatically${sa.failed.length ? `, ${sa.failed.length} failed (${sa.failed.join('; ')})` : ''}${sa.capped ? '; daily limit reached' : ''}${sa.sent.length ? ` (${sa.sent.join(', ')})` : ''}`);
        }
      });
      await this.step('contracts', async () => {
        // Contracts board (Google Jobs kit, owner 2026-11-10): Himalayas Contractor roles + Hacker News, every few hours.
        const r = await this.contracts.hunt();
        if (r !== 'not due') this.note(`Contracts: ${r}`);
      });
      // 2026-12-29: 19 searches took ~80 min, so 17 ready jobs waited the whole session. Apply what is ready first,
      // then scan for at most searchMinutes (default 15), rotating through the searches across sessions.
      await this.step('autopilot', async () => {
        const st = await this.autopilot.status();
        if (st.running || !st.readyToApply) return;
        const t = await this.autopilot.runCycle();
        this.lastAutopilotRun = Date.now();
        this.note(`Apply first (${st.readyToApply} ready): ${t}`);
      });
      await this.step('search', async () => {
        const urls = (s.searchUrls || []).map((u) => u.trim()).filter(Boolean);
        if (!urls.length) {
          this.note('Search: no saved search URLs configured (Settings > Schedule)');
          return;
        }
        // const budgetMs = (s.searchMinutes || 15) * 60_000;
        // untilDone (owner 2026-12-29): every search is scanned, no time budget.
        const budgetMs = s.untilDone ? Number.POSITIVE_INFINITY : (s.searchMinutes || 15) * 60_000;
        const searchStart = Date.now();
        const start = this.searchCursor % urls.length;
        let scanned = 0;
        for (let k = 0; k < urls.length; k++) {
          if (this.stopRequested) break;
          if (scanned > 0 && Date.now() - searchStart > budgetMs) {
            this.note(`Search: time budget (${s.searchMinutes || 15} min) used after ${scanned} of ${urls.length} searches; the next session continues from there`);
            break;
          }
          const url = urls[(start + k) % urls.length];
          this.searchCursor = (start + k + 1) % urls.length;
          this.saveState();
          scanned++;
          const page = await this.browserService.getOrOpenLinkedInPage(url);
          if (!page.url().startsWith(url.split('?')[0])) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(4000);
          const r = await this.linkedInJobs.scanJobList({ maxJobs: s.maxJobsPerSearch || 25, skipApplied: true, onlyEasyApply: true });
          this.note(`Search scan: ${r.saved} new Easy Apply job(s) from ${url.slice(0, 60)}`);
          // 2026-12-30: with no search budget the 19 searches took ~80 min and nothing was applied for 52 min while
          // 30 jobs were ready. Apply what is ready after every search, then go on to the next one.
          const ap = await this.autopilot.status();
          if (!ap.running && ap.readyToApply > 0 && !this.stopRequested) {
            const t = await this.autopilot.runCycle().catch((e) => `failed: ${String(e.message).slice(0, 100)}`);
            this.lastAutopilotRun = Date.now();
            this.note(`Between searches (${ap.readyToApply} ready): ${t}`);
          }
        }
      });

      await this.step('autopilot', async () => {
        const summaryText = await this.autopilot.runCycle();
        this.note(`Autopilot: ${summaryText}`);
      });

      const queued = (await this.autopilot.status()).queuedForDesktop;
      summary.queuedForDesktop = queued;
      const postsCfg = this.settingsService.getRaw().posts;
      // Owner rule 2026-10-31: today's post is drafted by the local model; the owner only approves it.
      if (postsCfg?.enabled && (!this.posts.today() || this.posts.today()?.status === 'needs_rewrite')) {
        await this.step('post', async () => {
          const r = await this.posts.draftLocal();
          this.note(`Post: ${r.post.status} (human score ${r.post.humanScore} ${r.post.verdict})`);
        });
      }
      // Owner rule 2026-11-10: a clean draft (humanizer PASS, no {{placeholders}}) is published on its own; REVIEW drafts wait for the approve tap
      // (settings.posts.autoPublish=false brings back the approve tap).
      const draft = this.posts.today();
      if (postsCfg?.enabled && postsCfg.autoPublish !== false && draft?.status === 'draft' && draft.verdict === 'PASS' && !draft.unverified?.length) {
        await this.step('post', async () => {
          const p = await this.posts.approve(draft.id);
          this.note(`Post: published automatically ("${p.firstLine.slice(0, 80)}")`);
        });
      }
      const todayPost = this.posts.today();
      const needPost = !!postsCfg?.enabled && (!todayPost || todayPost.status === 'needs_rewrite');
      // Local-only since 2026-10-31 (owner confirmed again 2026-11-23): nothing goes to Claude Desktop. A post the local
      // model could not get past the humanizer waits for the owner on the Posts page; the next session drafts it again.
      if (needPost) {
        const sc = todayPost ? ` (human score ${todayPost.humanScore}, ${todayPost.verdict})` : '';
        this.alerts.raise('post_ready', `Today's LinkedIn post draft needs your review${sc}. Open Posts to edit and approve it, or leave it and the next session writes a new draft.`, { repeat: 1, intervalSec: 60 });
      }
      if (queued > 0) {
        this.note(`${queued} job${queued === 1 ? ' is' : 's are'} still marked for the old Claude Desktop queue; the local judge takes them on its next pass.`);
      }

      // Keep applying as assessments land until the window closes.
      this.phase = 'applying';
      // this.note('Applying phase: Autopilot runs every 3 minutes until the window closes');
      const untilDone = s.untilDone === true;
      this.note(untilDone ? 'Applying phase: runs until every ready and pending job is handled (no time limit)' : 'Applying phase: Autopilot runs every 3 minutes until the window closes');
      let lastSig = '';
      let lastProgressAt = Date.now();
      while (!this.stopRequested && Date.now() < this.endsAt.getTime()) {
        await sleep(15_000);
        if (this.stopRequested) break;
        const st = await this.autopilot.status();
        // if (!st.running && (st.readyToApply > 0 || st.queuedForDesktop !== queued) && Date.now() - this.lastAutopilotRun > 3 * 60_000) {
        const work = untilDone ? st.readyToApply > 0 || st.queuedForDesktop > 0 : st.readyToApply > 0 || st.queuedForDesktop !== queued;
        if (!st.running && work && Date.now() - this.lastAutopilotRun > 3 * 60_000) {
          this.lastAutopilotRun = Date.now();
          try {
            const t = await this.autopilot.runCycle();
            if (t && t !== 'nothing to do') this.note(`Autopilot: ${t}`);
          } catch (err: any) {
            summary.errors.push(`autopilot: ${String(err.message).slice(0, 120)}`);
          }
        }
        if (untilDone) {
          const now = await this.autopilot.status();
          if (!now.running && now.readyToApply === 0 && now.queuedForDesktop === 0) {
            this.note('Everything on the radar is handled: nothing left to apply or assess');
            break;
          }
          const sig = `${now.readyToApply}/${now.queuedForDesktop}/${now.appliedToday}`;
          if (sig !== lastSig) {
            lastSig = sig;
            lastProgressAt = Date.now();
          } else if (!now.running && Date.now() - lastProgressAt > 30 * 60_000) {
            this.note(`No progress for 30 min (${now.readyToApply} ready, ${now.queuedForDesktop} to assess, ${now.appliedToday}/${now.dailyApplyCap} applied today); ending the session`);
            break;
          }
        }
      }
    } finally {
      this.phase = 'finishing';
      summary.jobsAfter = await this.jobRepo.count();
      summary.appliedAfter = await this.appliedToday();
      summary.queuedForDesktop = (await this.autopilot.status()).queuedForDesktop;
      summary.questionsAsked = this.easyApply.questionsAsked - questionsBefore;
      summary.endedAt = new Date().toISOString();
      this.lastSummary = summary;
      this.current = null;
      this.inProgress = null;
      this.saveState();
      const newJobs = summary.jobsAfter - summary.jobsBefore;
      const applied = summary.appliedAfter - summary.appliedBefore;
      const pendingQ = this.easyApply.getState().pendingQuestion ? 1 : 0;
      const hrReady = this.outreach.readyCount();
      const acceptedNote = acceptedConnections.length ? ` ${acceptedConnections.length} HR contact${acceptedConnections.length === 1 ? '' : 's'} accepted your connection request: ${acceptedConnections.join(', ')}.` : '';
      const text = `Session finished. ${newJobs} new job${newJobs === 1 ? '' : 's'} found${summary.queuedForDesktop ? `, ${summary.queuedForDesktop} waiting for assessment` : ''}, ${applied} application${applied === 1 ? '' : 's'} submitted${pendingQ ? ', and one question is still waiting for your answer' : ''}${hrReady ? `. ${hrReady} HR message${hrReady === 1 ? ' waits' : 's wait'} for the contact to accept the connection; ${hrReady === 1 ? 'it goes' : 'they go'} out on their own after that` : ''}.${acceptedNote}`;
      this.note(text);
      this.alerts.clear('session_start');
      this.alerts.clear('desktop_needed');
      this.alerts.raise('session_end', text, { repeat: 1 });
      this.active = false;
      this.autopilot.sessionActive = false;
      this.emailAlerts.sessionActive = false;
      this.phase = 'idle';
      this.endsAt = null;
      this.eventsGateway.server?.emit('session:update', this.status());
    }
    return summary;
  }

  private lastAutopilotRun = 0;

  stop(): { stopped: boolean } {
    if (!this.active) return { stopped: false };
    this.stopRequested = true;
    this.note('Stop requested; finishing the current step');
    return { stopped: true };
  }

  /** What a restart would interrupt right now; the process manager waits while this is busy (safe deploys, 2026-12-30). */
  busy(): { busy: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (this.active) reasons.push(`session (${this.phase})`);
    if (this.easyApply.getState().running) reasons.push('an application is being filled');
    return { busy: reasons.length > 0, reasons };
  }

  private async step(phase: SessionPhase, fn: () => Promise<void>): Promise<void> {
    const idx = this.stepIndex++;
    if (this.resumeSkip.has(idx)) return;
    const markDone = () => {
      if (!this.inProgress) return;
      this.inProgress.done.push(idx);
      this.saveState();
    };
    if (this.stopRequested) return;
    this.phase = phase;
    this.eventsGateway.server?.emit('session:update', this.status());
    const deadline = Date.now() + 6 * 60_000;
    for (;;) {
      try {
        await fn();
        markDone();
        return;
      } catch (err: any) {
        const text = String(err.message);
        // A standalone run of the same service (or a busy LinkedIn view) is still going: wait for it.
        if (/already running|is busy|wait for it|still busy|Try again/i.test(text) && Date.now() < deadline && !this.stopRequested) {
          this.note(`${phase}: waiting for a running task to finish...`);
          await sleep(15_000);
          continue;
        }
        const msg = `${phase}: ${text.slice(0, 140)}`;
        this.current?.errors.push(msg);
        this.note(`Step failed, continuing: ${msg}`);
        markDone();
        return;
      }
    }
  }

  private async appliedToday(): Promise<number> {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.appRepo.count({ where: { status: ApplicationStatus.APPLIED, appliedAt: MoreThanOrEqual(start) } });
  }
}

export { AssessmentStatus };
