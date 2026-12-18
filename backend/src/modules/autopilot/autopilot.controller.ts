import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { AutopilotService } from './autopilot.service';

@ApiTags('autopilot')
@Controller('autopilot')
export class AutopilotController {
  constructor(private readonly autopilot: AutopilotService) {}

  @Get('status')
  @ApiOperation({ summary: 'Autopilot state, counters and recent events' })
  status() {
    return this.autopilot.status();
  }

  @Post('stop')
  @ApiOperation({ summary: 'Stop the running cycle; body { disable: true } also switches Autopilot off' })
  stop(@Body() body: { disable?: boolean }) {
    return this.autopilot.stop(!!body?.disable);
  }

  @Post('enable')
  @ApiOperation({ summary: 'Switch Autopilot on/off' })
  enable(@Body() body: { enabled: boolean }) {
    return { enabled: this.autopilot.setEnabled(!!body?.enabled) };
  }

  @Post('run')
  @ApiOperation({ summary: 'Run one autopilot cycle now (assess, apply, watchdog)' })
  run() {
    // The cycle can take many minutes; start it and let the UI follow progress via /autopilot/status.
    this.autopilot.runCycle().catch(() => undefined);
    return { ok: true, started: true };
  }
}
