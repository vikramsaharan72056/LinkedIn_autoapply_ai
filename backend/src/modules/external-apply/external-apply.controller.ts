import { BadRequestException, Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ExternalApplyService, ExternalSettings } from './external-apply.service';

@ApiTags('external-apply')
@Controller('external-apply')
export class ExternalApplyController {
  constructor(private readonly ext: ExternalApplyService) {}

  @Get('status')
  @ApiOperation({ summary: 'Applications to employer forms from WhatsApp job posts: settings, counts and every record' })
  status() {
    return this.ext.status();
  }

  @Patch('settings')
  @ApiOperation({ summary: 'enabled, reviewFirst, dailyCap, salaryFallbackUsdYear, noticeDays, gpa, anytime' })
  settings(@Body() body: Partial<ExternalSettings>) {
    return this.ext.updateSettings(body || {});
  }

  @Post('run')
  @ApiOperation({ summary: 'Queue every new in-scope job post and apply now (outside sessions too, for an hour)' })
  run() {
    return this.ext.runNow();
  }

  @Post('queue')
  @ApiOperation({ summary: 'Queue one employer-site job by hand: { leadId, company, title, url }' })
  queue(@Body() body: { leadId?: string; company?: string; title?: string; url?: string }) {
    if (!body?.leadId || !body.url || !/^https:\/\//.test(body.url)) throw new BadRequestException('leadId and an https url are needed');
    return this.ext.queueExternal({ leadId: body.leadId, company: body.company || 'Unknown Company', title: body.title || 'Job', url: body.url });
  }

  @Post(':leadId/answer')
  @ApiOperation({ summary: 'Answer a question the system could not: { label, answer }. Saved to the answer bank' })
  answer(@Param('leadId') leadId: string, @Body() body: { label?: string; answer?: string }) {
    if (!body?.label || body.answer === undefined) throw new BadRequestException('label and answer are required');
    return this.ext.answer(leadId, body.label, String(body.answer));
  }

  @Post(':leadId/approve')
  @ApiOperation({ summary: 'Review step: submit the form with the answers shown' })
  approve(@Param('leadId') leadId: string) {
    return this.ext.approve(leadId);
  }

  @Post(':leadId/retry')
  @ApiOperation({ summary: 'Try this application again' })
  retry(@Param('leadId') leadId: string) {
    return this.ext.retry(leadId);
  }

  @Post(':leadId/skip')
  @ApiOperation({ summary: 'Do not apply to this one' })
  skip(@Param('leadId') leadId: string) {
    return this.ext.skip(leadId);
  }

  @Post(':leadId/applied')
  @ApiOperation({ summary: 'Mark as applied (when it went through without a confirmation page, or applied by hand)' })
  applied(@Param('leadId') leadId: string) {
    return this.ext.markApplied(leadId);
  }
}
