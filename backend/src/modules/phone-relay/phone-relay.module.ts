import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { AiModule } from '../ai/ai.module';
import { PhoneRelayService } from './phone-relay.service';
import { PhoneRelayController } from './phone-relay.controller';

/** Owner request 2026-12-28: what waits too long for him on the PC is shown on his phone (the app polls /phone/pending). */
@Module({
  imports: [AlertsModule, EasyApplyModule, AiModule],
  controllers: [PhoneRelayController],
  providers: [PhoneRelayService],
})
export class PhoneRelayModule {}
