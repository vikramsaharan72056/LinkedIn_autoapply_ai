import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { LocalJudgeService, LocalJudgeSettings } from './local-judge.service';

@ApiTags('local-judge')
@Controller('local-judge')
export class LocalJudgeController {
  constructor(private readonly judge: LocalJudgeService) {}

  @Get('status')
  @ApiOperation({ summary: 'Local LinkedIn judge: settings, queue, last run, local model status' })
  status() {
    return this.judge.status();
  }

  @Post('run')
  @ApiOperation({ summary: 'Judge the waiting LinkedIn jobs on this laptop (all=1 empties the queue)' })
  run(@Query('all') all?: string) {
    return all === '1' ? this.judge.runAll() : this.judge.run();
  }

  @Get('explain/:id')
  @ApiOperation({ summary: 'Coverage report for one job: required/preferred tools matched and missing, alternatives, domain, score parts' })
  explain(@Param('id') id: string) {
    return this.judge.explain(id);
  }

  @Post('backfill-coverage')
  @ApiOperation({ summary: 'Add the coverage report to jobs already judged locally (verdicts unchanged)' })
  backfill() {
    return this.judge.backfillCoverage();
  }

  @Get('summaries')
  @ApiOperation({ summary: 'Headline + summary versions with their fact check and how many judged jobs would pick each' })
  summaries() {
    return this.judge.variantsReport();
  }

  @Post('summaries/:id')
  @ApiOperation({ summary: 'Edit a headline + summary version (clears approval) or approve it (needs a clean fact check)' })
  async saveSummary(@Param('id') id: string, @Body() body: { headline?: string; summary?: string; approved?: boolean }) {
    try {
      return await this.judge.saveVariant(id, body || {});
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
  }

  @Post('settings')
  @ApiOperation({ summary: 'Update the local judge settings' })
  update(@Body() body: Partial<LocalJudgeSettings>) {
    return this.judge.update(body || {});
  }
}
