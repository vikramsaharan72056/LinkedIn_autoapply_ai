import { Controller, Get, Post, Param, Body, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { EasyApplyService } from './easy-apply.service';

@ApiTags('apply')
@Controller('apply')
export class EasyApplyController {
  constructor(private readonly easyApply: EasyApplyService) {}

  @Get('state')
  @ApiOperation({ summary: 'Current state of the Easy Apply engine' })
  state() {
    return this.easyApply.getState();
  }

  @Get('debug-dialog')
  @ApiOperation({ summary: 'Snapshot of the LinkedIn view and any open Easy Apply dialog (diagnostics)' })
  debugDialog() {
    return this.easyApply.debugDialog();
  }

  @Post(':applicationId/start')
  @ApiOperation({ summary: 'Fill and submit the Easy Apply wizard for this application in your Chrome' })
  start(@Param('applicationId') applicationId: string) {
    return this.easyApply.apply(applicationId);
  }

  @Post('drop/:jobId')
  @ApiOperation({ summary: 'Drop a job: no application (queue/run cancelled), removed from the list (kept under "show skipped")' })
  drop(@Param('jobId') jobId: string, @Body() body: { reason?: string }) {
    return this.easyApply.dropJob(jobId, body?.reason);
  }

  @Post('stop')
  @ApiOperation({ summary: 'Stop the in-flight Easy Apply run (draft discarded, application back to assessed)' })
  stop() {
    return { stopped: this.easyApply.abort() };
  }

  @Post(':applicationId/answer')
  @ApiOperation({ summary: 'Answer the form question the engine is currently asking (empty answer = skip / use default)' })
  answer(@Param('applicationId') applicationId: string, @Body() body: { questionId: string; answer?: string | null }) {
    if (!body?.questionId) throw new BadRequestException('questionId is required');
    return this.easyApply.answerQuestion(applicationId, body.questionId, body.answer ?? null);
  }

  @Post(':applicationId/reset')
  @ApiOperation({ summary: 'Reset a stuck/failed application back to assessed so it can be applied again' })
  reset(@Param('applicationId') applicationId: string) {
    return this.easyApply.reset(applicationId);
  }

  @Post(':applicationId/confirm')
  @ApiOperation({ summary: 'Resolve the Review-step gate: submit or cancel' })
  confirm(@Param('applicationId') applicationId: string, @Body() body: { action: 'submit' | 'cancel' }) {
    if (body?.action !== 'submit' && body?.action !== 'cancel') {
      throw new BadRequestException('action must be "submit" or "cancel"');
    }
    return this.easyApply.confirm(applicationId, body.action);
  }
}
