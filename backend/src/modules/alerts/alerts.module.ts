import { Module } from '@nestjs/common';
import { AlertService } from './alert.service';
import { AlertsController } from './alerts.controller';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { PushModule } from '../push/push.module';

@Module({
  imports: [SettingsModule, GatewaysModule, PushModule],
  providers: [AlertService],
  controllers: [AlertsController],
  exports: [AlertService],
})
export class AlertsModule {}
