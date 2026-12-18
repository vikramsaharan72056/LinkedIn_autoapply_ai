import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AlertService } from './alert.service';

@ApiTags('alerts')
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertService) {}

  @Get('status')
  @ApiOperation({ summary: 'Active owner alerts' })
  status() {
    return this.alerts.status();
  }

  @Post('ack')
  @ApiOperation({ summary: '"I\'m here": stop every repeating alert' })
  ack() {
    return this.alerts.ack();
  }

  @Post('test')
  @ApiOperation({ summary: 'Raise a test alert (spoken + toast) to check the volume and voice' })
  test(@Body() body: { text?: string }) {
    return this.alerts.raise('test', body?.text || 'This is an AutoApply test alert. If you can hear this, the spoken alert works.', { repeat: 1 });
  }
}
