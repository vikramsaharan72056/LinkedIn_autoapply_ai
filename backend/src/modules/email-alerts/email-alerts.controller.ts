import { Controller, Get, Post, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { EmailAlertsService } from './email-alerts.service';

@ApiTags('email-alerts')
@Controller('email-alerts')
export class EmailAlertsController {
  constructor(private readonly service: EmailAlertsService) {}

  @Get('status')
  @ApiOperation({ summary: 'Mailbox watcher status' })
  status() {
    return this.service.status();
  }

  @Get()
  @ApiOperation({ summary: 'Recent LinkedIn job-alert emails and what was extracted' })
  list(@Query('limit') limit?: string) {
    return this.service.list(limit ? parseInt(limit, 10) : undefined);
  }

  @Post('check')
  @ApiOperation({ summary: 'Check the mailbox now and process new alerts' })
  check() {
    return this.service.checkNow();
  }

  @Post('test')
  @ApiOperation({ summary: 'Test the IMAP credentials' })
  test() {
    return this.service.testConnection();
  }

  @Post('rebuild-stubs')
  @ApiOperation({ summary: 'List the jobs linked in stored alerts that are not in the job list yet' })
  rebuild() {
    return this.service.rebuildStubs();
  }

  @Post(':id/process')
  @ApiOperation({ summary: 'Re-process one alert (open its links in LinkedIn and scan)' })
  process(@Param('id') id: string) {
    return this.service.retry(id);
  }
}
