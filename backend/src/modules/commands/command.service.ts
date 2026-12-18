import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Job } from '../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { EventsGateway } from '../../gateways/events.gateway';
import { SessionService } from '../session/session.service';
import { AutopilotService } from '../autopilot/autopilot.service';
import { EasyApplyService } from '../easy-apply/easy-apply.service';
import { LinkedInJobsService } from '../linkedin/linkedin-jobs.service';
import { LinkedInHiringService } from '../linkedin/linkedin-hiring.service';
import { LinkedInNotificationsService } from '../linkedin/linkedin-notifications.service';
import { LinkedInSavedJobsService } from '../linkedin/linkedin-saved-jobs.service';
import { LinkedInFeedService } from '../linkedin/linkedin-feed.service';
import { LinkedInProfileService, ProfilePlan } from '../linkedin/linkedin-profile.service';
import { EmailAlertsService } from '../email-alerts/email-alerts.service';
import { OutreachService, OutreachRecord } from '../outreach/outreach.service';
import { PostsService } from '../posts/posts.service';
import { AlertService } from '../alerts/alert.service';
import { SettingsService } from '../settings/settings.service';
import { AssessmentService } from '../assessment/assessment.service';
import { DrainService, DrainLane, LANE_LABEL } from '../drain/drain.service';
import { ACTIONS, actionById, parseCommand } from './command.parser';
import { ActionSpec, CommandRecord, ParsedCommand } from './command.types';

/**
 * The command system: the owner types what they want ("apply to jobs above 60", "send the HR
 * message to Quik Hire", "scan everything") on the board or in Claude Desktop; a local parser maps
 * it to an action in the catalog and the matching service runs it. Safe actions run at once;
 * outward ones (messages, connection requests, posts, profile edits) are parked as "pending" and
 * run only after the owner confirms them on the board.
 */
@Injectable()
export class CommandService {
  private readonly logger = new Logger(CommandService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'commands.json');
  private records: CommandRecord[] | null = null;
  /** Set by apply.stop; the apply loop checks it between jobs. */
  private stopApplying = false;

  constructor(
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application) private readonly appRepo: Repository<Application>,
    private readonly eventsGateway: EventsGateway,
    private readonly session: SessionService,
    private readonly autopilot: AutopilotService,
    private readonly easyApply: EasyApplyService,
    private readonly jobs: LinkedInJobsService,
    private readonly hiring: LinkedInHiringService,
    private readonly notifications: LinkedInNotificationsService,
    private readonly savedJobs: LinkedInSavedJobsService,
    private readonly feed: LinkedInFeedService,
    private readonly profile: LinkedInProfileService,
    private readonly emailAlerts: EmailAlertsService,
    private readonly outreach: OutreachService,
    private readonly posts: PostsService,
    private readonly alerts: AlertService,
    private readonly settingsService: SettingsService,
    private readonly assessment: AssessmentService,
    private readonly drain: DrainService,
  ) {}

  // ------------------------------------------------------------------ storage

  private load(): CommandRecord[] {
    if (this.records) return this.records;
    try {
      this.records = fs.existsSync(this.storePath) ? (JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as CommandRecord[]) : [];
    } catch {
      this.records = [];
    }
    return this.records;
  }

  private save(): void {
    const all = this.load();
    if (all.length > 300) all.splice(0, all.length - 300);
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(all, null, 2));
    this.eventsGateway.server?.emit('command:update', {});
  }

  list(limit = 20): CommandRecord[] {
    return [...this.load()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  pending(): CommandRecord[] {
    return this.load().filter((r) => r.status === 'pending');
  }

  catalog(): ActionSpec[] {
    return ACTIONS;
  }

  // ------------------------------------------------------------------ interpret + run

  /** Known names so the parser can resolve "apply to GROWLOC" or "message Yogananda". */
  private async context(): Promise<{ companies: string[]; contacts: string[] }> {
    const jobs = await this.jobRepo.createQueryBuilder('job').select(['job.company']).orderBy('job.updatedAt', 'DESC').take(400).getMany();
    const companies = Array.from(new Set(jobs.map((j) => (j.company || '').trim()).filter((c) => c && !/unknown company/i.test(c))));
    const contacts = Array.from(new Set(this.outreach.list().map((r) => r.contact?.name || '').filter(Boolean)));
    return { companies, contacts };
  }

  async interpret(text: string): Promise<ParsedCommand> {
    return parseCommand(text, await this.context());
  }

  /** Interpret and run (or park for confirmation). Returns the command record. */
  async run(text: string, source: CommandRecord['source'] = 'board'): Promise<{ parsed: ParsedCommand; record: CommandRecord | null }> {
    const parsed = await this.interpret(text);
    // Unclear requests (no action, or a target that could not be resolved) are returned for the owner to rephrase.
    if (!parsed.actionId || parsed.confidence < 0.5) return { parsed, record: null };
    const record = await this.runAction(parsed.actionId, parsed.params, { text, source });
    return { parsed, record };
  }

  async runAction(actionId: string, params: Record<string, any>, opts: { text?: string; source?: CommandRecord['source']; confirmed?: boolean } = {}): Promise<CommandRecord> {
    const spec = actionById(actionId);
    if (!spec) throw new NotFoundException(`Unknown action ${actionId}`);
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') clean[k] = v;
    const rec: CommandRecord = {
      id: randomUUID().slice(0, 8),
      text: opts.text || `${spec.title}${Object.keys(clean).length ? ' ' + JSON.stringify(clean) : ''}`,
      actionId,
      params: clean,
      preview: '',
      risk: spec.risk,
      status: 'running',
      source: opts.source || 'api',
      createdAt: new Date().toISOString(),
    };
    try {
      rec.preview = await this.preview(spec, clean);
    } catch (err: any) {
      rec.status = 'failed';
      rec.result = String(err.message).slice(0, 300);
      rec.finishedAt = new Date().toISOString();
      this.load().push(rec);
      this.save();
      return rec;
    }
    if (spec.risk === 'outward' && !opts.confirmed) {
      rec.status = 'pending';
      this.load().push(rec);
      this.save();
      this.eventsGateway.server?.emit('hunt:status', { stage: 'command_pending', status: `Waiting for your confirmation: ${rec.preview.split('\n')[0].slice(0, 100)}`, timestamp: new Date().toLocaleTimeString() });
      return rec;
    }
    this.load().push(rec);
    this.save();
    // Run in the background; the board follows the record.
    this.execute(rec).catch(() => undefined);
    // Quick actions finish within a moment; give them that moment so the caller gets the result inline.
    await new Promise((r) => setTimeout(r, 250));
    return rec;
  }

  async confirm(id: string): Promise<CommandRecord> {
    const rec = this.load().find((r) => r.id === id);
    if (!rec) throw new NotFoundException('No such command');
    if (rec.status !== 'pending') return rec;
    rec.status = 'running';
    this.save();
    this.execute(rec).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 250));
    return rec;
  }

  reject(id: string): CommandRecord {
    const rec = this.load().find((r) => r.id === id);
    if (!rec) throw new NotFoundException('No such command');
    if (rec.status === 'pending') {
      rec.status = 'rejected';
      rec.finishedAt = new Date().toISOString();
      this.save();
    }
    return rec;
  }

  private async execute(rec: CommandRecord): Promise<void> {
    this.logger.log(`Command ${rec.id} (${rec.actionId}) ${rec.params && Object.keys(rec.params).length ? JSON.stringify(rec.params) : ''}`);
    try {
      rec.result = await this.handle(rec.actionId, rec.params);
      rec.status = 'done';
    } catch (err: any) {
      rec.status = 'failed';
      rec.result = String(err?.message || err).slice(0, 400);
      this.logger.warn(`Command ${rec.id} failed: ${rec.result}`);
    } finally {
      rec.finishedAt = new Date().toISOString();
      this.save();
    }
  }

  // ------------------------------------------------------------------ previews (what the owner confirms)

  private async preview(spec: ActionSpec, p: Record<string, any>): Promise<string> {
    switch (spec.id) {
      case 'outreach.send': {
        const rec = this.resolveOutreach(p);
        if (!rec.contact) throw new Error(`No HR contact yet for ${rec.company}; say "find the HR contact for ${rec.company}" first`);
        if (!rec.message) throw new Error(`No message drafted for ${rec.company}`);
        return `Send this message to ${rec.contact.name} (${rec.company}) through the LinkedIn app:\n\n${rec.message}`;
      }
      case 'outreach.connect': {
        const rec = this.resolveOutreach(p);
        if (!rec.contact) throw new Error(`No HR contact yet for ${rec.company}`);
        return `Send a connection request to ${rec.contact.name} (${rec.company}) (without a note).`;
      }
      case 'post.approve': {
        const t = this.posts.today();
        if (!t) throw new Error("No post drafted for today yet (Claude Desktop writes it from the brief)");
        if (t.status === 'published') throw new Error("Today's post is already published");
        return `Publish today's LinkedIn post${(t as any).imagePath || (t as any).image ? ' with its image' : ''}:\n\n${(t as any).text || ''}`;
      }
      case 'profile.apply': {
        const { plan, sections } = this.profilePlan(p.section);
        const lines: string[] = [];
        if (sections.includes('headline') && plan.headline) lines.push(`Headline -> ${plan.headline}`);
        if (sections.includes('about') && plan.about) lines.push(`About -> ${plan.about.slice(0, 200)}...`);
        if (sections.includes('positions')) for (const pos of plan.positions || []) lines.push(`${pos.add ? 'Add' : 'Edit'} ${pos.title || pos.match}${pos.company ? ` at ${pos.company}` : ''}`);
        if (!lines.length) throw new Error('Nothing in the profile plan for that section');
        return `Apply these LinkedIn profile changes (Notify network off):\n${lines.join('\n')}`;
      }
      case 'apply.jobs': {
        const apps = await this.readyApplications(p);
        if (!apps.length) return 'Nothing is ready to apply with those filters.';
        return `Apply to ${apps.length} job(s): ${apps.map((a) => `${a.job.company} (${a.job.assessmentScore})`).join(', ')}`;
      }
      default:
        return spec.description;
    }
  }

  // ------------------------------------------------------------------ handlers

  private async handle(actionId: string, p: Record<string, any>): Promise<string> {
    const s = this.settingsService.getRaw();
    switch (actionId) {
      case 'help':
        return ACTIONS.map((a) => `${a.title}: e.g. "${a.examples[0]}"${a.risk === 'outward' ? ' (asks for confirmation)' : ''}`).join('\n');
      case 'status':
        return this.statusText();
      case 'alerts.ack':
        return `Alerts cleared: ${this.alerts.ack().cleared}`;
      case 'session.start': {
        const st: any = this.session.status();
        if (st.active) return `A session is already running (phase ${st.phase})`;
        const summary: any = await this.session.start('manual');
        return `Session finished: ${summary.jobsAfter - summary.jobsBefore} new job(s), ${summary.appliedAfter - summary.appliedBefore} applied, ${summary.queuedForDesktop} waiting for Claude Desktop${summary.errors?.length ? `; errors: ${summary.errors.join(' | ').slice(0, 200)}` : ''}`;
      }
      case 'session.stop':
        return this.session.stop().stopped ? 'Session stopped' : 'No session was running';
      case 'drain.start': {
        const lanes = p.lanes && p.lanes !== 'all' ? (([] as string[]).concat(p.lanes) as DrainLane[]) : undefined;
        const r = await this.drain.start(lanes, { dailyApplyCap: p.dailyApplyCap });
        const names = (l: DrainLane[]) => l.map((x) => LANE_LABEL[x] || x).join(', ');
        return `${r.started.length ? `Finishing started for ${names(r.started)}` : 'Nothing new started'}${r.alreadyRunning.length ? ` (already running: ${names(r.alreadyRunning)})` : ''}. Daily cap ${r.dailyApplyCap}. It drops what cannot be applied, queues the rest for Claude Desktop, applies what you have verified, and tells you when it needs you; progress is in the Finish everything card.`;
      }
      case 'drain.stop': {
        const lanes = p.lanes && p.lanes !== 'all' ? (([] as string[]).concat(p.lanes) as DrainLane[]) : undefined;
        const r = await this.drain.stop(lanes);
        return r.stopped.length ? `Stopped finishing for ${r.stopped.map((x) => LANE_LABEL[x]).join(', ')}` : 'No Finish everything run was active';
      }
      case 'autopilot.run':
        return `Cycle done: ${await this.autopilot.runCycle()}`;
      case 'autopilot.stop': {
        const r = this.autopilot.stop(!!p.disable);
        return `${r.stopped ? 'Stopping the running cycle' : 'No cycle was running'}; autopilot is ${r.enabled ? 'on' : 'off'}`;
      }
      case 'autopilot.enable':
        return `Autopilot switched ${this.autopilot.setEnabled(!!p.enabled) ? 'on' : 'off'}`;
      case 'scan.jobs': {
        const r: any = await this.retryWhenBusy(() => this.jobs.scanJobList({ maxJobs: p.maxJobs || 25, skipApplied: true, onlyEasyApply: true }));
        return `Job list scanned: ${r.saved} new job(s) saved${r.seen !== undefined ? ` of ${r.seen} seen` : ''}`;
      }
      case 'scan.hiring': {
        // A scan already in progress (session, autopilot, button) is joined, not duplicated.
        if (this.hiring.isRunning) {
          const finished = await this.waitUntil(() => !this.hiring.isRunning, 15 * 60_000);
          return finished ? `A hiring-contacts scan was already running; it finished: ${this.hiring.lastSummary}` : 'A hiring-contacts scan is still running after 15 minutes; check the board';
        }
        const r = await this.retryWhenBusy(() => this.hiring.scan({ maxProfiles: p.maxProfiles || 25, maxJobs: 25 }));
        return `Hiring contacts: ${r.profilesVisited} profile(s) visited, ${r.saved} new job(s)`;
      }
      case 'scan.notifications': {
        if (this.notifications.isRunning) {
          const finished = await this.waitUntil(() => !this.notifications.isRunning, 10 * 60_000);
          return finished ? `A notifications scan was already running; it finished: ${this.notifications.lastSummary}` : 'A notifications scan is still running after 10 minutes; check the board';
        }
        const r = await this.retryWhenBusy(() => this.notifications.scan({ usePage: true, maxJobs: 30 }));
        return `Notifications: ${r.jobIdsFound} job id(s) found, ${r.saved} new`;
      }
      case 'scan.saved': {
        if (this.savedJobs.isRunning) {
          const finished = await this.waitUntil(() => !this.savedJobs.isRunning, 10 * 60_000);
          return finished ? `A saved-jobs scan was already running; it finished: ${this.savedJobs.lastSummary}` : 'A saved-jobs scan is still running after 10 minutes; check the board';
        }
        // While waiting for a busy view another caller may start the scan: join it instead of running a second one.
        const r = await this.retryWhenBusy(async () => {
          if (this.savedJobs.isRunning) {
            await this.waitUntil(() => !this.savedJobs.isRunning, 10 * 60_000);
            return null;
          }
          return this.savedJobs.scan({ maxJobs: p.maxJobs || 25 });
        });
        if (!r) return `A saved-jobs scan was already running; it finished: ${this.savedJobs.lastSummary}`;
        return `Saved jobs: ${this.savedJobs.lastSummary}${r.warnings.length ? `; ${r.warnings[0].slice(0, 160)}` : ''}${r.queued.length ? '. Run the AutoApply prompt in Claude Desktop to assess them.' : ''}`;
      }
      case 'scan.feed': {
        const r = await this.retryWhenBusy(async () => {
          if (this.feed.isRunning) {
            await this.waitUntil(() => !this.feed.isRunning, 10 * 60_000);
            return null;
          }
          return this.feed.scan({ maxPosts: p.maxPosts || 60 });
        });
        if (!r) return `A feed scan was already running; it finished: ${this.feed.lastSummary}`;
        return `Feed: ${this.feed.lastSummary}${r.warnings.length ? `; ${r.warnings[0].slice(0, 160)}` : ''}${r.newLeads ? '. The new leads are on the Apply page under "Feed leads".' : ''}`;
      }
      case 'scan.email': {
        const busy = () => {
          const st: any = this.emailAlerts.status();
          return !!(st.checking || st.processing);
        };
        if (busy()) {
          // The watcher checks on its own schedule (and right after a restart); wait for that run and report it.
          const finished = await this.waitUntil(() => !busy(), 10 * 60_000);
          const st: any = this.emailAlerts.status();
          const last = typeof st.lastResult === 'string' ? st.lastResult : JSON.stringify(st.lastResult || '');
          return finished ? `A mailbox check was already running; it finished: ${last || 'no result recorded'}` : 'The mailbox check is still running after 10 minutes; check Settings > Email alerts';
        }
        const r = await this.emailAlerts.checkNow();
        return `Email: ${r.newAlerts} new alert(s), ${r.processed} processed${r.errors.length ? `; errors: ${r.errors.join(' | ').slice(0, 200)}` : ''}`;
      }
      case 'scan.all': {
        const parts: string[] = [];
        parts.push(await this.handle('scan.email', {}));
        parts.push(await this.handle('scan.notifications', {}));
        parts.push(await this.handle('scan.saved', {}));
        parts.push(await this.handle('scan.feed', {}));
        parts.push(await this.handle('scan.hiring', {}));
        return parts.join('\n');
      }
      case 'jobs.list': {
        const all = await this.jobs.listScanned({ limit: 200, includeApplied: false });
        const score = (j: Job) => j.assessmentScore ?? j.preScore ?? 0;
        const rows = all
          .filter((j) => !p.assessed || j.assessmentStatus === 'done')
          .filter((j) => p.minScore === undefined || score(j) >= p.minScore)
          .sort((a, b) => score(b) - score(a))
          .slice(0, p.limit || 10);
        if (!rows.length) return 'No jobs match.';
        return rows.map((j) => `${score(j)}${j.assessmentStatus === 'done' ? '' : ' (pre)'} · ${j.title} @ ${j.company}${j.assessmentVerdict ? ` · ${j.assessmentVerdict}` : ''}`).join('\n');
      }
      case 'assess.queue': {
        const qb = this.jobRepo
          .createQueryBuilder('job')
          .where('job.isEasyApply = true')
          .andWhere('job.alreadyApplied = false')
          .andWhere('job.isClosed = false')
          .andWhere(p.first ? "job.assessmentStatus in ('none', 'pending')" : "job.assessmentStatus = 'none'")
          .andWhere("length(coalesce(job.jdText, '')) > 50")
          .orderBy('job.preScore', 'DESC')
          .take(p.limit || s.autopilot.maxAssessPerCycle || 10);
        // A named company is wanted whatever its pre-score; otherwise the autopilot floor applies.
        if (p.company) qb.andWhere('lower(job.company) like :co', { co: `%${String(p.company).toLowerCase()}%` });
        else qb.andWhere('job.preScore >= :min', { min: p.minPreScore ?? s.autopilot.minPreScoreToAssess });
        const jobs = await qb.getMany();
        if (!jobs.length) return p.first ? 'Nothing to move: no queued or unassessed jobs match.' : 'Nothing to queue: no unassessed jobs match.';
        await this.assessment.queueForAssessment(jobs.map((j) => j.id), { first: !!p.first });
        return `${p.first ? 'Moved to the top of the Claude Desktop queue' : 'Queued for Claude Desktop'}: ${jobs.map((j) => j.company).join(', ')} (${jobs.length}). In Claude Desktop say: "Assess my pending AutoApply jobs and submit each assessment".`;
      }
      case 'apply.jobs':
        return this.applyJobs(p);
      case 'apply.stop': {
        this.stopApplying = true;
        const aborted = this.easyApply.abort();
        if (p.everything) {
          this.autopilot.stop(false);
          this.session.stop();
        }
        return aborted ? 'Stopped the Easy Apply run' : 'Nothing was being applied; queued command applications will stop';
      }
      case 'settings.threshold': {
        const n = Number(p.minScoreToApply);
        if (!(n >= 0 && n <= 100)) throw new Error('The threshold must be between 0 and 100');
        this.settingsService.updateSettings({ autopilot: { ...s.autopilot, minScoreToApply: n } } as any);
        return `Autopilot now applies at score ${n} or more`;
      }
      case 'outreach.prepare': {
        let targets: string[] = [];
        if (p.company) {
          const jobs = await this.jobRepo.createQueryBuilder('job').where('lower(job.company) like :co', { co: `%${String(p.company).toLowerCase()}%` }).orderBy('job.updatedAt', 'DESC').take(3).getMany();
          if (!jobs.length) throw new Error(`No job found for ${p.company}`);
          targets = [jobs[0].id];
        } else {
          targets = this.outreach
            .list()
            .filter((r) => r.status === 'no_contact')
            .slice(0, p.limit || 5)
            .map((r) => r.jobId);
          if (!targets.length) return 'Every applied job already has a contact or a draft.';
        }
        const out: string[] = [];
        for (const jobId of targets) {
          const r = await this.retryWhenBusy(() => this.outreach.prepare(jobId, { search: true }));
          out.push(`${r.company}: ${r.contact ? `${r.contact.name} (${r.contact.headline.slice(0, 50)})` : 'no HR contact found'}`);
        }
        return out.join('\n') + '\nDrafts wait for your Send on the HR messages page.';
      }
      case 'outreach.check_connections': {
        const r = await this.retryWhenBusy(() => this.outreach.checkPendingConnections({ maxProfiles: 20, olderThanHours: 0 }));
        return r.checked ? `Checked ${r.checked} pending request(s); accepted: ${r.accepted.length ? r.accepted.join(', ') : 'none yet'}` : 'No pending connection requests to check.';
      }
      case 'outreach.send': {
        const rec = this.resolveOutreach(p);
        const r = await this.retryWhenBusy(() => this.outreach.send(rec.jobId));
        if (r.status !== 'sent') throw new Error(r.error || `Not sent (${r.status})`);
        return `${r.kind === 'message' ? 'Message' : 'Connection note'} sent to ${r.contact?.name} (${r.company})`;
      }
      case 'outreach.connect': {
        const rec = this.resolveOutreach(p);
        const r = await this.retryWhenBusy(() => this.outreach.connect(rec.jobId, { withNote: false }));
        const c = r.connection;
        if (c?.status === 'pending') return `Connection request sent to ${r.contact?.name} (${r.company})`;
        if (c?.status === 'accepted') return `Already connected with ${r.contact?.name}`;
        throw new Error(c?.error || `Not sent (${c?.status})`);
      }
      case 'post.status': {
        const t: any = this.posts.today();
        return t ? `Today's post: ${t.status}${t.score !== undefined ? `, score ${t.score}` : ''}${t.publishedAt ? `, published ${new Date(t.publishedAt).toLocaleTimeString()}` : ''}` : "No post drafted for today yet.";
      }
      case 'post.approve': {
        const t = this.posts.today();
        if (!t) throw new Error('No post for today');
        const r: any = await this.posts.approve(t.id);
        return r.status === 'published' ? 'Post published' : `Post status: ${r.status}${r.error ? ` (${r.error})` : ''}`;
      }
      case 'post.skip': {
        const t = this.posts.today();
        if (!t) throw new Error('No post for today');
        return `Post ${this.posts.skip(t.id).status}`;
      }
      case 'profile.apply': {
        const { plan, sections } = this.profilePlan(p.section);
        const r = await this.retryWhenBusy(() => this.profile.applyPlan(plan, { dryRun: false, sections }));
        return r.steps.map((st) => `${st.section}: ${st.status} (${st.detail.slice(0, 120)})`).join('\n');
      }
      default:
        throw new Error(`No handler for ${actionId}`);
    }
  }

  // ------------------------------------------------------------------ helpers

  /** Poll until the condition holds; true when it did, false on timeout. */
  private async waitUntil(cond: () => boolean, maxMs: number, stepMs = 5000): Promise<boolean> {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      if (cond()) return true;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return cond();
  }

  /**
   * Run something that needs the LinkedIn view. When another job holds the view ("LinkedIn view is busy"),
   * wait and retry for up to ten minutes instead of failing at once.
   */
  private async retryWhenBusy<T>(fn: () => Promise<T>, maxMs = 10 * 60_000): Promise<T> {
    const deadline = Date.now() + maxMs;
    let last: any;
    while (Date.now() < deadline) {
      try {
        return await fn();
      } catch (err: any) {
        last = err;
        if (!/busy|already running|another .* is running/i.test(String(err?.message || ''))) throw err;
        await new Promise((r) => setTimeout(r, 20_000));
      }
    }
    throw new Error(`${String(last?.message || last)} (waited ${Math.round(maxMs / 60_000)} minutes)`);
  }

  private resolveOutreach(p: Record<string, any>): OutreachRecord {
    const all = this.outreach.list();
    const co = (p.company || '').toLowerCase();
    const who = (p.contact || '').toLowerCase();
    const hits = all.filter((r) => (co && (r.company || '').toLowerCase().includes(co)) || (who && (r.contact?.name || '').toLowerCase().includes(who)));
    if (!hits.length) throw new Error(`No HR outreach record for ${p.contact || p.company}; say "prepare HR messages" first`);
    // Prefer drafts that still wait for a send.
    return hits.find((r) => r.status === 'draft' && r.contact) || hits[0];
  }

  private profilePlan(section?: string): { plan: ProfilePlan; sections: string[] } {
    const file = path.resolve(process.cwd(), 'data', 'linkedin-profile-plan.json');
    if (!fs.existsSync(file)) throw new Error('No profile plan saved (data/linkedin-profile-plan.json)');
    const plan = JSON.parse(fs.readFileSync(file, 'utf8')) as ProfilePlan;
    const sections = !section || section === 'all' ? ['headline', 'about', 'positions'] : [section];
    return { plan, sections };
  }

  private async readyApplications(p: Record<string, any>): Promise<Application[]> {
    const a = this.settingsService.getRaw().autopilot;
    const minScore = p.minScore ?? a.minScoreToApply;
    const apps = await this.appRepo.find({ where: { status: ApplicationStatus.ASSESSED }, relations: ['job'] });
    return apps
      .filter((x) => x.job && x.job.isEasyApply && !x.job.alreadyApplied && !x.job.isClosed && !!x.resumePath)
      .filter((x) => (x.job.assessmentScore ?? 0) >= minScore)
      .filter((x) => !p.company || (x.job.company || '').toLowerCase().includes(String(p.company).toLowerCase()))
      .sort((x, y) => (y.job.assessmentScore ?? 0) - (x.job.assessmentScore ?? 0))
      .slice(0, p.limit || 5);
  }

  private async applyJobs(p: Record<string, any>): Promise<string> {
    const a = this.settingsService.getRaw().autopilot;
    this.stopApplying = false;
    let apps = await this.readyApplications(p);
    if (!apps.length && p.company) {
      // Named company not assessed yet: queue it so Claude Desktop can assess, then the owner asks again.
      const jobs = await this.jobRepo.createQueryBuilder('job').where('lower(job.company) like :co', { co: `%${String(p.company).toLowerCase()}%` }).andWhere("job.assessmentStatus = 'none'").getMany();
      if (jobs.length) {
        await this.assessment.queueForAssessment(jobs.map((j) => j.id));
        return `${p.company} is not assessed yet; queued ${jobs.length} job(s) for Claude Desktop. Run the assessment there, then say "apply to ${p.company}" again.`;
      }
    }
    if (!apps.length) return 'Nothing is ready to apply with those filters (assessed, Easy Apply, resume built, above the score).';
    const lines: string[] = [];
    let applied = 0;
    for (const app of apps) {
      if (this.stopApplying) {
        lines.push('stopped by you');
        break;
      }
      if ((await this.autopilot.appliedToday()) >= a.dailyApplyCap) {
        lines.push(`daily cap of ${a.dailyApplyCap} reached`);
        break;
      }
      if (this.easyApply.getState().running) {
        lines.push('another application is in progress; stopping here');
        break;
      }
      try {
        const r = await this.easyApply.apply(app.id, { autoSubmit: true, allowLowConfidence: a.allowLowConfidenceAnswers });
        if (r.success) {
          applied++;
          lines.push(`applied: ${app.job.company} (${r.steps} steps)`);
        } else if (r.status === ApplicationStatus.AWAITING_CONFIRMATION) lines.push(`${app.job.company}: held for your review on the board`);
        else lines.push(`${app.job.company}: not applied (${(r.error || r.status || '').toString().slice(0, 100)})`);
      } catch (err: any) {
        lines.push(`${app.job.company}: failed (${String(err.message).slice(0, 100)})`);
      }
    }
    return `Applied to ${applied} of ${apps.length}.\n${lines.join('\n')}`;
  }

  private async statusText(): Promise<string> {
    const st: any = this.session.status();
    const ap: any = await this.autopilot.status();
    const outreachReady = this.outreach.readyCount();
    const conn = this.outreach.connectionCounts();
    const post: any = this.posts.today();
    const apply = this.easyApply.getState();
    const appliedToday = await this.autopilot.appliedToday();
    const ready = await this.readyApplications({ limit: 100 });
    const lines = [
      `Session: ${st.active ? `running (${st.phase})` : `idle, next ${st.nextAt ? new Date(st.nextAt).toLocaleTimeString() : 'not scheduled'}`}`,
      `Autopilot: ${ap.enabled ? 'on' : 'off'}${ap.running ? ', cycle running' : ''}; applied today ${appliedToday}/${this.settingsService.getRaw().autopilot.dailyApplyCap}; ${ready.length} ready to apply above ${this.settingsService.getRaw().autopilot.minScoreToApply}; ${ap.queuedForDesktop ?? 0} waiting for Claude Desktop`,
      `Easy Apply: ${apply.running ? `applying now${(apply as any).company ? ` (${(apply as any).company})` : ''}` : 'idle'}`,
      `HR messages: ${outreachReady} waiting for your Send; connection requests: ${conn.pending} pending, ${conn.accepted} accepted`,
      `Today's post: ${post ? post.status : 'not written yet'}`,
    ];
    return lines.join('\n');
  }
}
