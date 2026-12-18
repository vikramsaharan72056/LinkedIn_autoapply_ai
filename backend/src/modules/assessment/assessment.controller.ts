import { Controller, Get, Post, Body, Param, Query, Res, NotFoundException, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { AssessmentService } from './assessment.service';
import { MasterResumeService } from './master-resume.service';
import { AnswerService } from '../answers/answer.service';
import { SettingsService } from '../settings/settings.service';
import { ASSESSMENT_SCHEMA_DOC } from './assessment.types';

/**
 * REST surface used by both the web UI and the Claude Desktop MCP server
 * (backend/mcp-server/server.mjs), which is a thin client of these routes.
 */
@ApiTags('assessment')
@Controller('assessment')
export class AssessmentController {
  constructor(
    private readonly assessmentService: AssessmentService,
    private readonly masterResumeService: MasterResumeService,
    private readonly answerService: AnswerService,
    private readonly settingsService: SettingsService,
  ) {}

  @Post('queue')
  @ApiOperation({ summary: 'Mark jobs as pending so Claude Desktop picks them up; first=true puts them at the top of the queue' })
  queue(@Body() body: { jobIds: string[]; first?: boolean }) {
    return this.assessmentService.queueForAssessment(body.jobIds || [], { first: !!body.first });
  }

  @Post('prioritize')
  @ApiOperation({ summary: '"Assess first": move jobs to the top of the Claude Desktop queue (first=true, queues them if needed) or back to normal order (first=false)' })
  prioritize(@Body() body: { jobIds: string[]; first?: boolean }) {
    return this.assessmentService.prioritize(body.jobIds || [], body.first !== false);
  }

  @Post('skip/:jobId')
  @ApiOperation({ summary: 'Remove a job from the assessment queue' })
  skip(@Param('jobId') jobId: string) {
    return this.assessmentService.skipAssessment(jobId);
  }

  @Get('pending')
  @ApiOperation({ summary: 'Jobs waiting for a Claude assessment, "Assess first" ones first (used by the MCP server); search= matches title/company, limit= caps the list' })
  pending(@Query('search') search?: string, @Query('limit') limit?: string) {
    return this.assessmentService.listPending({ search, limit: limit ? parseInt(limit, 10) : undefined });
  }

  @Get('schema')
  @ApiOperation({ summary: 'JSON shape Claude must return' })
  schema() {
    return { schema: ASSESSMENT_SCHEMA_DOC };
  }

  @Get('master-resume')
  @ApiOperation({ summary: 'Master resume text plus available variants' })
  async masterResume() {
    const master = await this.masterResumeService.getMasterResumeText();
    const variants = await this.masterResumeService.getAllVariantTexts();
    return { ...master, variants: Object.keys(variants), variantTexts: variants };
  }

  @Get('profile')
  @ApiOperation({ summary: 'Candidate profile and answer bank (used by the MCP server)' })
  profile() {
    return { profile: this.settingsService.getProfile(), answerBank: this.answerService.exportBank() };
  }

  @Get('context/:jobId')
  @ApiOperation({ summary: 'Full assessment context for one job (job, resume, profile, instructions)' })
  context(@Param('jobId') jobId: string) {
    return this.assessmentService.buildContext(jobId);
  }

  @Post('submit/:jobId')
  @ApiOperation({ summary: 'Store an assessment produced by Claude Desktop' })
  async submit(@Param('jobId') jobId: string, @Body() body: any) {
    const payload = body?.assessment ?? body;
    const { job, application } = await this.assessmentService.submitAssessment(jobId, payload, 'claude-desktop');
    return {
      ok: true,
      jobId: job.id,
      applicationId: application.id,
      score: job.assessmentScore,
      verdict: job.assessmentVerdict,
      resumePdf: this.assessmentService.publicResumeUrl(application),
    };
  }

  @Post('run-api/:jobId')
  @ApiOperation({ summary: 'Queue the job for Claude Desktop (the Anthropic API is never called for assessments)' })
  async runApi(@Param('jobId') jobId: string) {
    const [job] = await this.assessmentService.queueForAssessment([jobId]);
    return { ok: true, queued: true, jobId: job?.id ?? jobId };
  }

  @Post('requeue-thin')
  @ApiOperation({ summary: 'Re-queue every unsubmitted job whose tailored resume is too thin (one bullet per role etc.) for Claude Desktop to redo' })
  requeueThin() {
    return this.assessmentService.requeueThin();
  }

  @Post('reconcile-queue')
  @ApiOperation({ summary: 'Take already-assessed jobs back out of the Claude Desktop queue (fills project context from the master first)' })
  reconcileQueue() {
    return this.assessmentService.reconcileQueue();
  }

  @Post('quality-rescan')
  @ApiOperation({ summary: 'Posting guard over every stored description and the PDF check over every unsent tailored resume (no status changes)' })
  qualityRescan() {
    return this.assessmentService.qualityRescan();
  }

  @Post('master-pdf')
  @ApiOperation({ summary: 'Re-render resumes/Master_Resume.pdf from Master_Resume.txt with the tailored-resume builder (2-page fit); keeps a dated backup; the Hirist standing resume follows' })
  masterPdf() {
    return this.assessmentService.buildMasterPdf();
  }

  @Post('rebuild-resumes')
  @ApiOperation({ summary: 'Re-render every unsubmitted tailored resume PDF with the current layout (verification is reset); ?applicationId=<id> rebuilds that one only, applied or not' })
  rebuildResumes(@Query('applicationId') applicationId?: string) {
    return this.assessmentService.rebuildResumes(applicationId || undefined);
  }

  @Get('application/:jobId')
  @ApiOperation({ summary: 'Application (materials) created for a job' })
  async applicationForJob(@Param('jobId') jobId: string) {
    const app = await this.assessmentService.getApplicationForJob(jobId);
    if (!app) throw new NotFoundException('No application for this job yet');
    return { ...app, resumePdf: this.assessmentService.publicResumeUrl(app) };
  }

  @Get('resume/:applicationId/download')
  @ApiOperation({ summary: 'Download the tailored resume PDF' })
  async download(@Param('applicationId') applicationId: string, @Res() res: Response) {
    const app = await this.assessmentService['appRepo'].findOne({ where: { id: applicationId } });
    if (!app?.resumePath || !fs.existsSync(app.resumePath)) throw new NotFoundException('Resume PDF not found');
    res.download(app.resumePath, path.basename(app.resumePath));
  }
}
