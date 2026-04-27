import { Controller, Post, Body, Param, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { JobProcessingService } from './job-processing.service';

@ApiTags('job-processing')
@Controller('jobs')
export class JobProcessingController {
  constructor(private readonly jobProcessingService: JobProcessingService) {}

  @Post('process')
  @ApiOperation({ summary: 'Process a job URL: scrape → filter → AI generate → create application' })
  processJob(@Body('url') url: string) {
    return this.jobProcessingService.processJobUrl(url);
  }

  @Post('applications/:id/approve')
  @ApiOperation({ summary: 'Approve and submit application' })
  approveApplication(@Param('id') id: string) {
    return this.jobProcessingService.approveAndSubmit(id);
  }
}
