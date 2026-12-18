import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AssessmentService } from './assessment.service';

/**
 * Batch surface for Claude Desktop (used by the MCP tools get_assessment_batch / submit_assessments): the
 * shared context (master resume, variants, profile, answer bank, instructions + schema) once, plus the next
 * N queued jobs; and one call that stores several assessments, each succeeding or failing on its own.
 * Per-job routes stay in AssessmentController; this only composes them.
 */
@ApiTags('assessment')
@Controller('assessment')
export class AssessmentBatchController {
  constructor(private readonly assessmentService: AssessmentService) {}

  @Get('batch-context')
  @ApiOperation({ summary: 'Shared assessment context once plus the next N queued jobs ("Assess first" ones first, then by pre-score); limit (default 10, max 20), search, jdChars (default 6000)' })
  async batchContext(@Query('limit') limit?: string, @Query('search') search?: string, @Query('jdChars') jdChars?: string) {
    const n = Math.max(1, Math.min(20, parseInt(limit || '10', 10) || 10));
    const cap = Math.max(1000, parseInt(jdChars || '6000', 10) || 6000);
    const all = await this.assessmentService.listPending({ search });
    const picked = all.slice(0, n);
    let shared: Record<string, any> | null = null;
    const jobs: Record<string, any>[] = [];
    for (const job of picked) {
      const ctx = await this.assessmentService.buildContext(job.id);
      if (!shared) shared = { masterResume: ctx.masterResume, variants: ctx.variants, profile: ctx.profile, answerBank: ctx.answerBank, instructions: ctx.instructions };
      const jd = ctx.job.jdText || '';
      jobs.push({
        ...ctx.job,
        jdText: jd.length > cap ? `${jd.slice(0, cap)}\n[... description truncated at ${cap} characters; call get_job for the rest]` : jd,
        assessFirst: (job.assessPriority || 0) > 0,
      });
    }
    return { total: all.length, returned: jobs.length, remaining: Math.max(0, all.length - jobs.length), shared, jobs };
  }

  @Post('submit-batch')
  @ApiOperation({ summary: 'Store several Claude Desktop assessments in one call: { items: [{ jobId, assessment }] }; each item is validated and stored on its own' })
  async submitBatch(@Body() body: { items: { jobId: string; assessment: unknown }[] }) {
    const items = Array.isArray(body?.items) ? body.items : [];
    const results: Record<string, any>[] = [];
    for (const it of items) {
      try {
        const { job, application } = await this.assessmentService.submitAssessment(it.jobId, it.assessment, 'claude-desktop');
        results.push({
          jobId: it.jobId,
          ok: true,
          title: job.title,
          company: job.company,
          score: job.assessmentScore,
          verdict: job.assessmentVerdict,
          applicationId: application.id,
          resumePdf: this.assessmentService.publicResumeUrl(application),
        });
      } catch (err: any) {
        results.push({ jobId: it.jobId, ok: false, error: String(err?.message || err).slice(0, 400) });
      }
    }
    const remaining = (await this.assessmentService.listPending({ limit: 5000 })).length;
    return { stored: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, remaining, results };
  }
}
