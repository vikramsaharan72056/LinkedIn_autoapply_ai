import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { EventsGateway } from './events.gateway';

/**
 * Socket events from another AutoApply process (the Hirist worker) land here and are re-broadcast to the board,
 * which keeps a single socket connection to the core. Loopback only in practice (the API-token middleware guards
 * everything else).
 */
@ApiTags('events')
@Controller('events')
export class EventsRelayController {
  constructor(private readonly gateway: EventsGateway) {}

  @Post('relay')
  @ApiOperation({ summary: 'Re-broadcast a socket event emitted by another AutoApply process (the Hirist worker)' })
  relay(@Body() body: { event?: string; args?: unknown[] }) {
    if (body?.event && typeof body.event === 'string') this.gateway.server?.emit(body.event, ...((body.args as any[]) || []));
    return { ok: true };
  }
}
