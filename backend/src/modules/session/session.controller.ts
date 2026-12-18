import { Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionService } from './session.service';

@ApiTags('session')
@Controller('session')
export class SessionController {
  constructor(private readonly session: SessionService) {}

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
