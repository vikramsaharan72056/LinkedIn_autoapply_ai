import { Module } from '@nestjs/common';
import { EventsGateway } from './events.gateway';
import { EventsRelayController } from './events-relay.controller';

@Module({
  providers: [EventsGateway],
  controllers: [EventsRelayController],
  exports: [EventsGateway],
})
export class GatewaysModule {}
