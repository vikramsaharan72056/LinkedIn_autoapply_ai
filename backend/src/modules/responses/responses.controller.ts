import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponsesService, ResponsesSettings } from './responses.service';

@ApiTags('responses')
@Controller('responses')
export class ResponsesController {
  constructor(private readonly responses: ResponsesService) {}

  @Get('status')
  @ApiOperation({ summary: 'Employer-response tracker: settings, last check, counts by kind, how many need the owner' })
  status() {
    return this.responses.status();
  }

  @Get()
  @ApiOperation({ summary: 'Employer responses, newest first (all=1 also lists "sent" and "received" confirmations)' })
  list(@Query('all') all?: string, @Query('limit') limit?: string) {
    return this.responses.list({ all: all === '1', limit: limit ? parseInt(limit, 10) : undefined });
  }

  @Get('conversations')
  @ApiOperation({ summary: 'Employer emails grouped into conversations, one judged stage each, open ones first' })
  conversations(@Query('all') all?: string, @Query('limit') limit?: string) {
    return this.responses.conversations({ all: all === '1', limit: limit ? parseInt(limit, 10) : undefined });
  }

  @Post('check')
  @ApiOperation({ summary: 'Read the mailbox for responses now (days=N reads N days back; reclassify=1 judges stored emails again)' })
  async check(@Query('days') days?: string, @Query('reclassify') reclassify?: string) {
    try {
      return await this.responses.checkNow({ lookbackDays: days ? parseInt(days, 10) : undefined, reclassify: reclassify === '1' });
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
  }

  @Post(':id/handled')
  @ApiOperation({ summary: 'Mark a response handled (handled=0 to undo; thread=1 = its whole conversation)' })
  handled(@Param('id') id: string, @Query('handled') handled?: string, @Query('thread') thread?: string) {
    return this.responses.markHandled(id, handled !== '0', thread === '1');
  }

  @Post(':id/link')
  @ApiOperation({ summary: 'Link a response to an application (unmatched or wrongly matched emails)' })
  link(@Param('id') id: string, @Body() body: { applicationId: string }) {
    if (!body?.applicationId) throw new BadRequestException('applicationId is required');
    return this.responses.link(id, body.applicationId);
  }

  @Post('settings')
  @ApiOperation({ summary: 'Update the response tracker settings' })
  update(@Body() body: Partial<ResponsesSettings>) {
    return this.responses.update(body || {});
  }
}
