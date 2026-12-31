import { Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionService } from './session.service';
import { BriefingService } from './briefing.service';

@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(
    private readonly session: SessionService,
    private readonly briefing: BriefingService,
  ) {}

  @Get('busy')
  @ApiOperation({ summary: 'Whether a restart would interrupt work now (used by role-runner to hold deploys until idle)' })
  busy() {
    return this.session.busy();
  }

  @Get('briefing')
  @ApiOperation({ summary: 'Last morning briefing: employer replies, LinkedIn messages and invitations with the step for each' })
  lastBriefing() {
    return this.briefing.last();
  }

  @Post('briefing')
  @ApiOperation({ summary: 'Run the briefing now (Gmail + LinkedIn inbox + invitations) and speak it' })
  runBriefing() {
    return this.briefing.run();
  }

  @Get('inbox')
  @ApiOperation({ summary: 'Last inbox report: every email of the last 24 hours (read or unread) and the tasks for the day' })
  lastInbox() {
    return this.briefing.lastDigest();
  }

  @Post('inbox')
  @ApiOperation({ summary: 'Build the inbox report now (?hours=24, ?speak=1 to speak it)' })
  runInbox(@Query('hours') hours?: string, @Query('speak') speak?: string) {
    return this.briefing.inboxDigest(Math.min(168, Math.max(1, Number(hours) || 24)), { speak: speak === '1' || speak === 'true' });
  }

  @Post('inbox/dismiss')
  @ApiOperation({ summary: 'Leave a task out of later inbox reports (?match=part of the sender or subject)' })
  dismissInbox(@Query('match') match: string) {
    return this.briefing.dismiss(match);
  }

  @Get('status')
  @ApiOperation({ summary: 'Scheduled session state: next start, phase, window, last summary' })
  status() {
    return this.session.status();
  }

  @Post('start')
  @ApiOperation({ summary: 'Start a session now (alert + email + notifications + hiring + searches + autopilot)' })
  start() {
    if (this.session.isActive) return { started: false, active: true };
    this.session.start('manual').catch(() => undefined);
    return { started: true, active: true };
  }

  @Post('stop')
  @ApiOperation({ summary: 'End the running session early' })
  stop() {
    return this.session.stop();
  }
}
