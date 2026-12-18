import { Controller, Post, Body, Param } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { JobProcessingService } from './job-processing.service';

@ApiTags('job-processing')
@Controller('jobs')
export class JobProcessingController {
  constructor(private readonly jobProcessingService: JobProcessingService) {}

  @Post('process')
  @ApiOperation({ summary: 'Process a non-LinkedIn job URL: scrape -> filter -> AI generate -> create application' })
  processJob(
    @Body('url') url: string,
    @Body('preScrapedDetails')
    preScrapedDetails?: {
      title?: string;
      company?: string;
      jdText?: string;
      isRemote?: boolean;
      location?: string;
    },
  ) {
    return this.jobProcessingService.processJobUrl(url, preScrapedDetails);
  }

  @Post('applications/:id/approve')
  @ApiOperation({ summary: 'Queue an assessed application for automated Easy Apply' })
  approveApplication(@Param('id') id: string) {
    return this.jobProcessingService.approveAndSubmit(id);
  }

  @Post('status-update')
  @ApiOperation({ summary: 'External script sends a status update to the UI' })
  statusUpdate(@Body() data: any) {
    return this.jobProcessingService.statusUpdate(data);
  }
}
