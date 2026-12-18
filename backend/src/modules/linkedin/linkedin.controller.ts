import { Controller, Get, Post, Body, Query, Param, NotFoundException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LinkedInJobsService } from './linkedin-jobs.service';
import { LinkedInHiringService } from './linkedin-hiring.service';
import { LinkedInNotificationsService } from './linkedin-notifications.service';
import { LinkedInProfileService, ProfilePlan } from './linkedin-profile.service';
import { LinkedInSavedJobsService } from './linkedin-saved-jobs.service';
import { LinkedInFeedService, FeedLeadStatus } from './linkedin-feed.service';
import { Job } from '../../database/entities/job.entity';

@ApiTags('linkedin')
@Controller('linkedin')
export class LinkedInController {
  constructor(
    private readonly jobsService: LinkedInJobsService,
    private readonly hiringService: LinkedInHiringService,
    private readonly notificationsService: LinkedInNotificationsService,
    private readonly profileService: LinkedInProfileService,
    private readonly savedJobs: LinkedInSavedJobsService,
    private readonly feed: LinkedInFeedService,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
  ) {}

  @Post('profile/debug-edit')
  @ApiOperation({ summary: "Diagnostics for editing the owner's own profile: list edit controls, or open one edit dialog by label and describe its form (closed again without saving)" })
  debugProfileEdit(@Body() body: { url?: string; open?: string }) {
    return this.profileService.debugEdit(body || {});
  }

  @Post('profile/apply')
  @ApiOperation({ summary: "Apply an approved profile plan through the app. dryRun (default true) fills the forms, reports the changes and discards; sections limits what runs (headline, about, positions, add:<company>, position:<match>)" })
  applyProfile(@Body() body: { plan: ProfilePlan; dryRun?: boolean; sections?: string[] }) {
    return this.profileService.applyPlan(body.plan, { dryRun: body.dryRun, sections: body.sections });
  }

  @Post('scan')
  @ApiOperation({ summary: 'Scan the job list open in the LinkedIn tab, save and pre-score each job' })
  scan(@Body() body: { maxJobs?: number; skipApplied?: boolean; onlyEasyApply?: boolean }) {
    return this.jobsService.scanJobList(body || {});
  }

  @Post('scan-hiring-contacts')
  @ApiOperation({ summary: 'My Network > "People who are hiring for your role": visit each profile, follow its Hiring banner and import the jobs' })
  scanHiring(@Body() body: { maxProfiles?: number; maxJobs?: number; wait?: boolean; recheckDays?: number; force?: boolean }) {
    if (body?.wait) return this.hiringService.scan(body || {});
    if (this.hiringService.isRunning) return { started: false, running: true };
    // Long-running (one profile + one job page per contact): run in the background, progress via socket + status.
    this.hiringService.scan(body || {}).catch(() => undefined);
    return { started: true, running: true };
  }

  @Get('hiring-status')
  @ApiOperation({ summary: 'Progress of the hiring-contacts scan' })
  hiringStatus() {
    return { running: this.hiringService.isRunning, progress: this.hiringService.progress, lastRunAt: this.hiringService.lastRunAt, lastSummary: this.hiringService.lastSummary, history: this.hiringService.historySummary() };
  }

  @Post('scan-saved')
  @ApiOperation({ summary: "The owner's LinkedIn Saved jobs (Job tracker: Saved + In Progress): import them (pre-scored) and queue the eligible ones for assessment" })
  scanSaved(@Body() body: { maxJobs?: number; maxPages?: number; wait?: boolean; queue?: boolean; includeInProgress?: boolean; inProgressTypes?: ('draft' | 'clicked')[] }) {
    if (body?.wait) return this.savedJobs.scan(body || {});
    if (this.savedJobs.isRunning) return { started: false, running: true };
    this.savedJobs.scan(body || {}).catch(() => undefined);
    return { started: true, running: true };
  }

  @Get('saved-status')
  @ApiOperation({ summary: 'Progress and last result of the saved-jobs scan' })
  savedStatus() {
    return this.savedJobs.status();
  }

  @Get('debug-saved')
  @ApiOperation({ summary: 'Diagnostics: which saved-jobs URL the app accepts, the chip states and the first Saved page (imports nothing); inProgress=1 also switches to In Progress (type=draft|clicked), shot=<path> saves a screenshot' })
  debugSaved(@Query('inProgress') inProgress?: string, @Query('type') type?: string, @Query('shot') shot?: string) {
    return this.savedJobs.debug({ inProgress: inProgress === '1', type: type === 'clicked' ? 'clicked' : 'draft', shot: shot || undefined });
  }

  @Post('scan-feed')
  @ApiOperation({ summary: "The owner's home feed: read the posts, import the LinkedIn jobs that hiring posts link to and record the other hiring posts as leads (nothing sent or applied)" })
  scanFeed(@Body() body: { maxPosts?: number; scrolls?: number; wait?: boolean; importJobs?: boolean; requireRoleMatch?: boolean }) {
    if (body?.wait) return this.feed.scan(body || {});
    if (this.feed.isRunning) return { started: false, running: true };
    this.feed.scan(body || {}).catch(() => undefined);
    return { started: true, running: true };
  }

  @Get('feed-status')
  @ApiOperation({ summary: 'Progress and last result of the feed scan, plus lead counts' })
  feedStatus() {
    return this.feed.status();
  }

  @Get('feed-leads')
  @ApiOperation({ summary: 'Hiring posts recorded from the feed (status=new|imported|contacted|dismissed)' })
  feedLeads(@Query('status') status?: string) {
    return this.feed.listLeads((status as FeedLeadStatus) || undefined);
  }

  @Post('feed-leads/:id/status')
  @ApiOperation({ summary: 'Mark a feed lead: { status: "new" | "imported" | "contacted" | "dismissed", note? }' })
  setFeedLead(@Param('id') id: string, @Body() body: { status: FeedLeadStatus; note?: string }) {
    return this.feed.setLeadStatus(id, body.status, body.note);
  }

  @Post('feed-leads/:id/open')
  @ApiOperation({ summary: "Open the lead's post (or its author) in the LinkedIn app" })
  openFeedLead(@Param('id') id: string) {
    return this.feed.openLead(id);
  }

  @Get('debug-search')
  @ApiOperation({ summary: 'Diagnostics: open a job search URL and report how the results list is built (imports nothing)' })
  debugSearch(@Query('url') url: string) {
    return this.jobsService.debugSearch(url);
  }

  @Get('debug-feed')
  @ApiOperation({ summary: 'Diagnostics: what the feed reader sees for the first posts (imports nothing); scrolls=, shot=<png path>' })
  debugFeed(@Query('scrolls') scrolls?: string, @Query('shot') shot?: string) {
    return this.feed.debug({ scrolls: scrolls ? parseInt(scrolls, 10) : undefined, shot: shot || undefined });
  }

  @Post('scan-notifications')
  @ApiOperation({ summary: "LinkedIn notifications (Windows toasts + the app's Notifications page): import the jobs they point to" })
  scanNotifications(@Body() body: { usePage?: boolean; maxJobs?: number; wait?: boolean }) {
    if (body?.wait) return this.notificationsService.scan(body || {});
    if (this.notificationsService.isRunning) return { started: false, running: true };
    this.notificationsService.scan(body || {}).catch(() => undefined);
    return { started: true, running: true };
  }

  @Get('notifications-status')
  @ApiOperation({ summary: 'Progress and history of the notifications scan' })
  notificationsStatus() {
    return this.notificationsService.status();
  }

  @Post('page-text')
  @ApiOperation({ summary: 'Diagnostics: visible text and links of a LinkedIn page opened in the app' })
  pageText(@Body() body: { url: string; scrolls?: number; maxChars?: number }) {
    return this.hiringService.pageText(body.url, { scrolls: body.scrolls, maxChars: body.maxChars });
  }

  @Post('debug-hiring-profile')
  @ApiOperation({ summary: 'Diagnostics for the Hiring banner on one profile' })
  debugHiring(@Body() body: { url: string }) {
    return this.hiringService.debugProfile(body.url);
  }

  @Post('capture-active')
  @ApiOperation({ summary: 'Save the job currently open in the LinkedIn details pane' })
  captureActive() {
    return this.jobsService.captureActiveJob();
  }

  @Get('active')
  @ApiOperation({ summary: 'Read (without saving) the job currently open in the LinkedIn tab' })
  active() {
    return this.jobsService.extractActiveJob();
  }

  @Get('jobs')
  @ApiOperation({ summary: 'List scanned LinkedIn jobs, newest first' })
  list(@Query('limit') limit?: string, @Query('includeApplied') includeApplied?: string, @Query('platform') platform?: string) {
    return this.jobsService.listScanned({
      limit: limit ? parseInt(limit, 10) : undefined,
      includeApplied: includeApplied === 'true',
      platform: platform === 'hirist' || platform === 'all' ? platform : 'linkedin',
    });
  }

  @Get('external-jobs')
  @ApiOperation({ summary: 'LinkedIn jobs that apply on the employer\'s site (not Easy Apply): open ones, best pre-score first, with direct links' })
  async externalJobs(@Query('days') days?: string, @Query('q') q?: string, @Query('show') show?: string) {
    const qb = this.jobRepo
      .createQueryBuilder('job')
      .where("job.platform = 'linkedin'")
      .andWhere('job.isEasyApply = false')
      .andWhere("length(coalesce(job.jdText, '')) > 50")
      .andWhere('job.scrapedAt > :since', { since: new Date(Date.now() - (parseInt(days || '', 10) || 14) * 86400000) });
    if (show === 'applied') qb.andWhere('job.alreadyApplied = true');
    else if (show === 'hidden') qb.andWhere('job.isClosed = true').andWhere("job.filterReason like 'Hidden by you%'");
    else qb.andWhere('job.alreadyApplied = false').andWhere('job.isClosed = false');
    if (q) qb.andWhere('(job.title ILIKE :q OR job.company ILIKE :q OR job.location ILIKE :q)', { q: `%${q}%` });
    const rows = await qb.orderBy('job.preScore', 'DESC', 'NULLS LAST').addOrderBy('job.scrapedAt', 'DESC').take(300).getMany();
    return rows.map((j) => ({
      id: j.id,
      title: j.title,
      company: j.company,
      location: j.location,
      isRemote: j.isRemote,
      postedText: j.postedText,
      applicantsText: j.applicantsText,
      salaryRaw: j.salaryRaw,
      preScore: j.preScore,
      preScoreReasons: j.preScoreReasons,
      source: j.source,
      scrapedAt: j.scrapedAt,
      linkedinUrl: j.url,
      employerUrl: j.applyUrl && !/linkedin\.com/i.test(j.applyUrl) ? j.applyUrl : null,
    }));
  }

  @Post('external-jobs/:id/mark')
  @ApiOperation({ summary: 'Mark an employer-site job: applied (you applied on the site), hide, or unhide' })
  async markExternal(@Param('id') id: string, @Body() body: { action: 'applied' | 'hide' | 'unhide' }) {
    const job = await this.jobRepo.findOne({ where: { id } });
    if (!job) throw new NotFoundException('Job not found');
    if (body?.action === 'applied') {
      job.alreadyApplied = true;
      job.filterReason = 'Applied by you on the employer site';
    } else if (body?.action === 'hide') {
      job.isClosed = true;
      job.filterReason = 'Hidden by you (employer-site list)';
    } else if (body?.action === 'unhide') {
      job.isClosed = false;
      job.alreadyApplied = false;
      job.filterReason = null as any;
    }
    return this.jobRepo.save(job);
  }

  @Get('jobs/:id')
  @ApiOperation({ summary: 'One job by id: lets the board open a job that is outside its list page (older than the newest 200, or hidden by the filter), e.g. an assessed one waiting for the resume check' })
  async getJob(@Param('id') id: string) {
    const job = await this.jobRepo.findOne({ where: { id } });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  @Post('jobs/:id/open')
  @ApiOperation({ summary: 'Navigate the LinkedIn tab to this job' })
  async open(@Param('id') id: string) {
    const job = await this.jobRepo.findOne({ where: { id } });
    if (!job) throw new NotFoundException('Job not found');
    const page = await this.jobsService.openJob(job);
    return { url: page.url() };
  }
}
