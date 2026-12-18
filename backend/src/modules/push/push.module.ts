import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { PushService } from './push.service';
import { PushController } from './push.controller';

@Module({
  imports: [SettingsModule],
  providers: [PushService],
  controllers: [PushController],
  exports: [PushService],
})
export class PushModule {}
