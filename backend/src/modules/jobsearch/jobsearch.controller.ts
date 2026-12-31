import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JobSearchService, JobSearchCommand } from './jobsearch.service';

@ApiTags('jobsearch')
@Controller('jobsearch')
export class JobSearchController {
  constructor(private readonly svc: JobSearchService) {}

  @Get('status')
  @ApiOperation({ summary: 'Framework workspace, toolchain (Claude Code CLI, Bun, LaTeX, pdftotext), tracker counts, current run' })
  status() {
    return this.svc.status();
  }

  @Get('jobs')
  @ApiOperation({ summary: 'Jobs the framework scraped (job_scraper/seen_jobs.json) with /rank scores, joined with the tracker' })
  jobs() {
    return this.svc.jobs();
  }

  @Get('tracker')
  @ApiOperation({ summary: 'job_search_tracker.csv rows' })
  tracker() {
    return this.svc.tracker();
  }

  @Get('applications')
  @ApiOperation({ summary: 'Application archives (documents/applications/*) with their PDFs and outcome notes' })
  applications() {
    return this.svc.applications();
  }

  @Get('applications/:dir/files/:file')
  @ApiOperation({ summary: 'One archived file (CV / cover letter PDF, posting, outcome)' })
  file(@Param('dir') dir: string, @Param('file') file: string, @Res() res: Response) {
    res.sendFile(this.svc.archiveFile(dir, file));
  }

  @Get('runs')
  @ApiOperation({ summary: 'Recent headless runs, newest first' })
  runs() {
    return this.svc.listRuns();
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'One run with its full event log' })
  run(@Param('id') id: string) {
    return this.svc.getRun(id);
  }

  @Post('run')
  @ApiOperation({ summary: 'Start a framework command headless: scrape | rank | apply <url> | interview <company> | outcome <text> | upskill | html-report | custom {prompt}' })
  start(@Body() body: { command: JobSearchCommand; args?: string; prompt?: string }) {
    const run = this.svc.start(body.command, body.args || '', body.prompt);
    return { id: run.id, command: run.command, args: run.args, status: run.status, startedAt: run.startedAt };
  }

  @Post('stop')
  @ApiOperation({ summary: 'Stop the current run' })
  stop() {
    return this.svc.stop();
  }

  @Post('drain')
  @ApiOperation({ summary: 'Drain lane: scrape -> rank -> draft every qualifying job (framework /apply, nothing submitted); returns at once, poll drain/status' })
  drain(@Body() body: { minScore?: number; maxApply?: number; skipScrape?: boolean; skipRank?: boolean }) {
    return this.svc.startDrain(body || {});
  }

  @Get('drain/status')
  @ApiOperation({ summary: 'Phase, queue, drafted and failed jobs of the drain lane' })
  drainStatus() {
    return this.svc.drainStatus();
  }

  @Post('drain/stop')
  @ApiOperation({ summary: 'Stop the drain lane (and the run in progress)' })
  drainStop() {
    return this.svc.stopDrain();
  }
}
