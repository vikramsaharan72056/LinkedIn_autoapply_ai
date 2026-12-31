import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PhoneRelayService } from './phone-relay.service';

@ApiTags('phone')
@Controller('phone')
export class PhoneRelayController {
  constructor(private readonly relay: PhoneRelayService) {}

  @Get('pending')
  @ApiOperation({ summary: 'What has been waiting for the owner too long (form question, active alerts, Claude Code); the phone app polls this every minute' })
  pending(@Query('alertsAfterSec') a?: string, @Query('questionsAfterSec') q?: string, @Query('agentAfterSec') c?: string) {
    const n = (v?: string) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
    return this.relay.pending({ alertsAfterSec: n(a), questionsAfterSec: n(q), agentAfterSec: n(c) });
  }

  @Post('answer')
  @ApiOperation({ summary: 'Owner 2026-12-29: answer a relayed question (or acknowledge an alert) by voice from the phone; returns what the phone reads back' })
  async answer(@Body() body: { id?: string; text?: string }) {
    return this.relay.answer(String(body?.id || ''), String(body?.text || ''));
  }

  @Post('agent')
  @ApiOperation({ summary: 'Claude Code hooks: state "waiting" (with the question) or "active" (the owner answered)' })
  agent(@Body() body: { state?: 'waiting' | 'active'; message?: string }) {
    return this.relay.setAgent(body?.state === 'waiting' ? 'waiting' : 'active', body?.message);
  }
}
